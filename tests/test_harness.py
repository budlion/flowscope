"""End-to-end harness fixture. All inputs and account data are synthetic."""
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing, redirect_stdout
from types import SimpleNamespace
from unittest.mock import patch

from test_tool_links import command, event, result, stamp
import fs_harness
import fs_hosted
import fs_reporter
import fs_server
import fs_service
import fs_sync
import fs_usage
import monitor


class HarnessTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for mock in (patch.multiple(monitor, HOME=self.root, CLAUDE_HOME=self.root, RUNTIME='all'),
                     patch.dict(os.environ, dict(FLOWSCOPE_CONFIG_DIR=temp.name, DSH_HOME=temp.name,
                                                 FLOWSCOPE_TRACE_ID='', FLOWSCOPE_PARENT_ID=''))):
            mock.start()
            self.addCleanup(mock.stop)
        self.store = monitor.Store()

    def save(self, path, *records):
        dest = self.root/path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(''.join(json.dumps(item)+'\n' for item in records))

    def chain(self, cmd='claude --session-id child -p hi', *, workdir=None, duplicate=False, end=9):
        req = command(2,'request',cmd)
        if workdir:
            req['payload']['arguments'] = json.dumps(dict(cmd=cmd, workdir=workdir))
        events = [event(0,'session_meta',id='parent',cwd='/allow'),
                  event(1,'task_started',turn_id='a'),req]
        if duplicate:
            events.append(command(2,'second',cmd))
        events.append(result(end,'request','Process exited with code 0\nOutput: PRIVATE_RESULT'))
        self.save('sessions/rollout-sample.jsonl', *events)

        def line(i, kind, body, **kwargs):
            return dict(type=kind, timestamp=stamp(i), cwd='/allow', uuid=str(i),
                        message=dict(content=body, **kwargs))
        self.save('projects/demo/child.jsonl',
                  line(3,'user','PRIVATE_CHILD'),
                  line(4,'assistant',[dict(type='tool_use', name='Bash', id='use',
                                           input=dict(command='agy -p PRIVATE_ARGS'))]),
                  line(5,'user',[dict(type='tool_result',tool_use_id='use',content='PRIVATE_OUTPUT')]),
                  line(6,'assistant','PRIVATE_CONTENT',stop_reason='end_turn'))
        self.store.scan()
        return self.store.detail('parent_a')

    def test_explicit_costs_ignore_totals_and_duplicate_ends(self):
        import fs_ops
        def span(n,key,kind,**fields):
            return dict(time=stamp(n),trace='cost',span=key,event=kind,**fields)
        self.save('harness/cost.jsonl',span(0,'p','start',runtime='codex'),
                  span(1,'s','start',runtime='claude',parent='p'),
                  span(2,'s','end',ownCost=4,currency='USD'),
                  span(3,'s','end',ownCost=8,currency='USD'),
                  span(4,'p','end',ownCost=1,totalCost=5,currency='USD'))
        store=monitor.Store(fs_sync.LocalNames())
        store.scan()
        row,=store.rows
        self.assertEqual(row['ops'],dict(agents={'1':1,'2':4},providers={'1':'codex','2':'claude'},
                          cost=5,currency='USD',partialCost=False))
        packet,_=fs_reporter.snapshot(store,'sample',None,False)
        self.assertNotIn('ops',packet['rows'][0])
        packet['rows'][0]['ops']=row['ops']
        fs_server.validate(dict(packet,seq=1))
        group=store.groups[row['id']]
        self.assertEqual(fs_ops.with_costs(row,group,{'cost':7,'currency':'USD'})['cost'],7)
        group[0][1]['own_cost']=(1,'CNY')
        self.assertEqual(fs_ops.with_costs(row,group,{}),{})
        group[0][1].pop('own_cost')
        packet['rows'][0]['ops']=fs_ops.with_costs(row,group,{})
        self.assertTrue(packet['rows'][0]['ops']['partialCost'])
        self.assertNotIn('ops',fs_reporter.legacy_snapshot(packet)['rows'][0])

    def test_graft_with_explicit_evidence(self):
        data = self.chain()
        self.assertEqual([n['role'] for n in data['nodes']],['','cli-linked:claude','cli:antigravity'])
        self.assertNotIn('PRIVATE',json.dumps(data))
        self.assertEqual([e['kind'] for e in data['events'] if e['dst']],['调用','调用','返回','返回'])
        self.assertEqual(next(r for r in self.store.rows if r['id']=='parent_a')['count'],3)
        self.assertEqual(data,self.store.detail('parent_a'))
        self.assertEqual(len(self.store.rows),2)

    def test_interruption_survives_reporting(self):
        self.save('sessions/rollout-sample.jsonl',event(0,'session_meta',id='parent',cwd='/allow'),
                  event(1,'task_started',turn_id='a'),command(2,'job','dsh run demo'),
                  result(3,'job','Process exited with code 130'))
        self.store.scan()
        packet,_ = fs_reporter.snapshot(self.store,'sample',None,False)
        detail, = packet['details'].values()
        self.assertEqual(detail['nodes'][-1]['state'],'中断')
        self.assertEqual(detail['events'][-1]['kind'],'调用中断')
        fs_server.validate(dict(packet,seq=1))

    def test_no_accidental_join(self):
        for kwargs in [dict(workdir='/elsewhere'), dict(workdir='./other'), dict(end=5),
                       dict(duplicate=True), dict(cmd='cd /other && claude --session-id child -p hi'),
                       dict(cmd='cd /other && bash -c "claude --session-id child -p hi"'),
                       dict(cmd='claude -p hi; echo --session-id child'),
                       dict(cmd='claude -p "a --session-id child"'),
                       dict(cmd='claude -p hi'), dict(cmd='claude --resume child -p hi -w')]:
            with self.subTest(case=kwargs):
                self.store = monitor.Store()
                self.assertFalse(any(n['role'].startswith('cli-linked:') for n in self.chain(**kwargs)['nodes']))

    def test_cwd_frozen_per_turn(self):
        self.save('projects/sample/a.jsonl', *[
            dict(type='user',uuid=str(i),timestamp=stamp(i),message=dict(content=text),**attrs)
            for i,text,attrs in [(1,'PRIVATE_UNKNOWN',{}),(2,'PRIVATE_OTHER',dict(cwd='/other')),
                                 (3,'Public',dict(cwd='/allow'))]])
        self.store.scan()
        packet,_ = fs_reporter.snapshot(self.store,'sample',{'/allow'},True)
        self.assertEqual(len(packet['rows']),1)
        self.assertNotIn('PRIVATE',json.dumps(packet))

    def test_nested_trace_and_mcp(self):
        base = [sys.executable, '-I', '-B', str(Path(fs_sync.__file__).with_name('flowscope.py')), 'trace']
        cmd = base+['opencode','--']+base+['dsh','--',sys.executable,'-I','-c',
            'import os,sys;assert "FLOWSCOPE_DEEPSEEK_API_KEY" not in os.environ;print("PRIVATE_TEXT");sys.exit(7)']
        run = subprocess.run(cmd,cwd=self.root,capture_output=True,timeout=10,
                             env=dict(os.environ,FLOWSCOPE_DEEPSEEK_API_KEY='PRIVATE_KEY'))
        self.assertEqual(run.returncode,7,run.stderr)
        self.assertIn(b'PRIVATE_TEXT',run.stdout)
        files = list(fs_harness.directory().glob('*.jsonl'))
        self.assertEqual(len(files),1)
        self.assertNotIn('PRIVATE',files[0].read_text())
        self.store.scan()
        row, = self.store.rows
        self.assertEqual((row['runtime'],row['count']),('opencode',2))
        data = self.store.detail(row['id'])
        self.assertEqual([(n['role'],n['state']) for n in data['nodes']],[('','失败'),('cli:dsh','失败')])
        self.assertNotIn('PRIVATE',json.dumps(data))
        reply = monitor.mcp(dict(id=1,method='tools/call',params=dict(name='show_flow')),self.store)
        text = reply['result']['content'][0]['text']
        self.assertIn('OpenCode',text)
        self.assertIn('DSH',text)
        packet,_ = fs_reporter.snapshot(self.store,'sample',None,False)
        fs_server.validate(dict(packet, seq=1))
        for opted in (False,True):
            reporter = self.reporter(harnesses=opted)
            self.assertEqual(len(reporter.current['rows']),int(opted))

    def test_untrusted_hook_and_symlink(self):
        def start(span,parent,provider,cwd='/allow'):
            return dict(trace='trace', time=stamp(1), event='start', span=span, parent=parent,
                        runtime=provider, cwd=cwd, content='PRIVATE')
        self.save('harness/a.jsonl', start('a','','cursor'),start('b','a','fake'),
                  start('c','a','goose','/other'),start('d','e','goose'),start('e','d','cline'),
                  start('f','a','custom'),dict(event='error',span='f',trace='trace',time=stamp(4)))
        self.store.scan()
        row, = self.store.rows
        self.assertEqual(row['count'],2)
        self.assertNotIn('PRIVATE',json.dumps(self.store.detail(row['id'])))
        dest = fs_harness.directory()
        dest.rename(self.root/'elsewhere')
        dest.symlink_to(self.root/'elsewhere')
        self.store.scan()
        self.assertFalse(self.store.rows)
        with self.assertRaises(ValueError):
            fs_harness.append(dict(trace='sample'))

    def test_pipe_no_local_when_writer_appears(self):
        self.chain()
        def input_lines():
            yield b'{}\n'
            fs_sync.write_config('reporter',{})
            yield b'{}\n'
        out = io.StringIO()
        with patch.object(sys,'stdin',SimpleNamespace(buffer=input_lines())),redirect_stdout(out):
            monitor.lines(self.store,True)
        first,second = out.getvalue().splitlines()
        self.assertIn('parent_a',first)
        self.assertNotIn('parent_a',second)
        self.assertIn('sync',json.loads(second))

    def test_hide_mcp_payload_on_mid_scan_writer_change(self):
        self.chain()
        reader = monitor.ProtocolReader(self.store)
        self.addCleanup(reader.close)
        with patch.object(self.store,'scan',side_effect=lambda: fs_sync.write_config('reporter',{})):
            response = reader.respond(dict(id=1,method='tools/call',params=dict(name='list_flows')))
        self.assertNotIn('parent_a',json.dumps(response))
        self.assertIsInstance(reader.store,fs_sync.ClientStore)

    def reporter(self,**kwargs):
        reporter = fs_reporter.Reporter(dict(device='sample',**kwargs))
        with patch.object(reporter,'send',return_value=True):
            reporter.tick(1)
        return reporter

    def test_usage_scope_and_transport(self):
        self.save('sessions/rollout-sample.jsonl',
                  event(0,'session_meta',id='sample',cwd='/other'),
                  event(1,'task_started',turn_id='a'),
                  event(2,'token_count',rate_limits=dict(primary=dict(used_percent=85))))
        (self.root/'usage.json').write_text(json.dumps(dict(items=[
            dict(provider='dsh',remaining=3,unit='USD',secret='PRIVATE')])))
        self.assertNotIn('usage',self.reporter().current)
        self.assertNotIn('usage',self.reporter(share_usage=True,projects=['/allow']).current)
        scoped = self.reporter(share_usage=True,projects=['/other'])
        self.assertEqual([x['provider'] for x in scoped.current['usage']],['codex'])
        with patch.object(monitor,'RUNTIME','codex'):
            restricted = self.reporter(share_usage=True)
            self.assertEqual(scoped.current['usage'],restricted.current['usage'])
        packet = dict(self.reporter(share_usage=True).current, seq=1)
        self.assertEqual(len(packet['usage']),2)
        self.assertNotIn('PRIVATE',json.dumps(packet))
        fs_server.validate(packet)
        for kwargs in [dict(secret='PRIVATE'),dict(remaining=True),dict(provider='fake'),dict(label='PRIVATE')]:
            with self.assertRaises(ValueError):
                fs_server.validate(dict(packet,usage=[dict(packet['usage'][0],**kwargs)]))
        with closing(sqlite3.connect(':memory:')) as db:
            db.execute(fs_server.SCHEMA)
            db.execute(fs_server.NAME_SCHEMA)
            with db:
                db.executemany('INSERT INTO peers(device,label,key_hash) VALUES(?,?,?)',
                               [('', '', b'reader'), ('sample','Device',b'writer')])
            self.assertEqual(fs_server.publish(db,'sample',b'writer',fs_reporter.encoded(packet))[0],200)
            status,body,_ = fs_server.read_all(db,b'reader','')
            self.assertEqual(status,200)
        devices = fs_sync.decode(json.loads(body),'all')
        self.assertEqual(len(devices.usage),2)
        hosted = fs_hosted.Snapshot(devices,set(),1)
        self.assertEqual(hosted.sync['usage'],devices.usage)
        reader = fs_sync.ClientStore(None,'all',{'mode':'server'})
        with patch.object(fs_sync,'exchange',side_effect=[(200,json.loads(body),'tag'),(401,{},'')]):
            reader.pull()
            reader.scan()
            self.assertEqual(reader.sync['usage'],devices.usage)
            reader.pull()
            reader.scan()
            self.assertNotIn('usage',reader.sync)

    def test_service_and_catalog(self):
        with patch.dict(os.environ,{},clear=True):
            self.assertEqual(fs_service.environment()['DSH_HOME'],str(Path.home()/'.dsh'))
        self.assertEqual(set(fs_usage.PROVIDERS),set(fs_harness.NAMES))
        self.assertEqual(set(monitor.ARGS['runtime']['enum']),{'all',*fs_harness.NAMES})
        self.assertEqual(len(fs_harness.NAMES),20)
        for provider in fs_harness.NAMES:
            if provider=='custom':continue
            exe = {'cursor':'cursor-agent','windsurf':'windsurf-cli'}.get(provider,provider)
            option = 'exec' if provider=='codex' else '-p'
            self.assertEqual(monitor.cli_invocation([exe,option,'PRIVATE'])['tool'],provider)
