"""Isolated cross-runtime evidence. No command, model, filesystem outside the fixture or network."""
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from contextlib import closing
from unittest.mock import patch

from test_tool_links import command, event, result, stamp
from test_extra import dsh_event
import fs_hosted
import fs_reporter
import fs_server
import fs_sync
import monitor


def line(i, kind, body, **kwargs):
    return dict(type=kind, timestamp=stamp(i), cwd='/example', uuid=str(i),
                message=dict(content=body, **kwargs))


def output(**fields):
    return 'Process exited with code 0\nOutput:\n' + json.dumps(fields)


class CallTraceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for ctx in (patch.multiple(monitor, HOME=self.root, CLAUDE_HOME=self.root, RUNTIME='all'),
                    patch.dict(os.environ, dict(RELAYCOMB_CONFIG_DIR=temp.name,
                                                DSH_HOME=temp.name))):
            ctx.start()
            self.addCleanup(ctx.stop)
        self.store = monitor.Store()

    def write(self, path, *items):
        target = self.root/path
        target.parent.mkdir(parents=True,exist_ok=True)
        with target.open('a') as f:
            for item in items:
                f.write(json.dumps(item)+'\n')
        return target

    def parent(self,*items):
        return self.write('sessions/rollout-parent.jsonl',event(0,'session_meta',id='parent',cwd='/example'),
                          event(1,'task_started',turn_id='a'),*items)

    def chain(self, timestamps=True):
        self.parent(command(2,'PRIVATE-call','claude --output-format json -p PRIVATE'),
                    result(25,'PRIVATE-call',output(type='result',session_id='PRIVATE-C',result='PRIVATE')))
        init = dict(event='init',conversation_id='PRIVATE-A',init=dict(cwd='/example'))
        self.write('projects/demo/PRIVATE-C.jsonl',line(3,'user','Fixture'),
                   line(4,'assistant',[dict(type='tool_use',name='Bash',id='PRIVATE-use',
                        input=dict(command='agy -p PRIVATE --output-format stream-json'))]),
                   line(22,'user',[dict(type='tool_result',tool_use_id='PRIVATE-use',content=json.dumps(init))]),
                   line(23,'assistant','OK',stop_reason='end_turn'))
        def step(i,state):
            info=dict(name='run_command',parameters=dict(CommandLine='dsh run --resume PRIVATE-D -p PRIVATE'))
            return dict(event='step_update',step_update=dict(conversation_id='PRIVATE-A',step_index=1,
                        step_type='tool',state=state,tool_info=info))
        ag=[init,step(6,'ACTIVE'),step(19,'DONE'),
            dict(event='result',result=dict(conversation_id='PRIVATE-A',status='SUCCESS'))]
        if timestamps:
            for record,t in zip(ag,(5,6,19,20)):
                record.update(timestamp=stamp(t))
        self.write('imports/antigravity/one.jsonl',*ag)
        self.write('imports/dsh/d.jsonl',dict(type='session',id='PRIVATE-D',cwd='/example'),
                   dsh_event(7,'turn/start',turn=1),
                   dsh_event(8,'tool/call',turn=1,name='bash',callId='PRIVATE-bash',
                             arguments={'command':'codex exec --json PRIVATE'}),
                   dsh_event(16,'tool/result',turn=1,message=dict(toolCallId='PRIVATE-bash',
                             content=json.dumps({'type':'thread.started','thread_id':'PRIVATE-X'}))),
                   dsh_event(17,'turn/end',turn=1,reason={'kind':'completed'}))
        self.write('sessions/rollout-child.jsonl',event(9,'session_meta',id='PRIVATE-X',cwd='/example'),
                   event(10,'task_started',turn_id='b'),command(11,'P','claude -p PRIVATE'),
                   result(12,'P','Process exited with code 130'),event(14,'task_complete'))
        self.store.scan()
        return self.store.detail('parent_a')

    def test_cycle_returns_and_remote_metadata_only(self):
        data = self.chain()
        self.assertEqual(len(self.store.rows),5)
        self.assertEqual([n.get('trace') for n in data['nodes']],
                         [None,'output','output','explicit','output','no-id'])
        self.assertEqual([n['role'] for n in data['nodes']],
                         ['','cli-linked:claude','cli-linked:antigravity','cli-linked:dsh',
                          'cli-linked:codex','cli:claude'])
        self.assertNotIn('PRIVATE',json.dumps(data))
        self.assertEqual(len(self.store.direct_detail('parent_a')['nodes']),2)
        self.assertEqual([e['kind'] for e in data['events'] if e['dst']],
                         ['调用']*5 + ['调用中断'] + ['返回']*4)
        for full,summaries in [(False,False),(False,True),(True,False)]:
            payload,_=fs_reporter.snapshot(self.store,'device',{'/example'},full,summaries)
            payload['seq']=1
            fs_server.validate(payload)
            self.assertNotIn('PRIVATE',json.dumps(payload))
        with closing(sqlite3.connect(':memory:')) as db:
            db.execute(fs_server.SCHEMA)
            db.execute(fs_server.NAME_SCHEMA)
            with db:
                db.executemany('INSERT INTO peers(device,label,key_hash) VALUES(?,?,?)',
                               [('', '', b'reader'), ('device','Box',b'writer')])
            self.assertEqual(fs_server.publish(db,'device',b'writer',fs_reporter.encoded(payload))[0],200)
            status,body,_=fs_server.read_all(db,b'reader','')
        self.assertEqual(status,200)
        devices=fs_sync.decode(json.loads(body),'all')
        remote=fs_hosted.Snapshot(devices,set(),1)
        row=next(r for r in remote.rows if r['count']==6)
        detail=remote.detail(row['id'])
        self.assertEqual([n.get('trace') for n in detail['nodes']],[n.get('trace') for n in data['nodes']])
        paths=[n['path'] for n in detail['nodes']]
        forward=list(zip(paths,paths[1:]))
        self.assertEqual([(e['src'],e['dst']) for e in detail['events'] if e['dst']],
                         forward + [(b,a) for a,b in reversed(forward)])
        for invalid in ['PRIVATE','explicit','output',[],1,None]:
            detail['nodes'][-1]['trace']=invalid
            with self.assertRaises(ValueError):
                fs_sync.decode({'devices':[dict(payload,label='Box',seen=1,details=devices['device'][-1])]},'all')
            payload['details'][fs_sync.task_id('parent_a')]['nodes'][-1]['trace']=invalid
            with self.assertRaises(ValueError):
                fs_server.validate(payload)

    def test_antigravity_only_does_not_enable_dsh_or_arbitrary_spans(self):
        self.chain()
        config = dict(device='fixture',antigravity=True,summaries=True)
        limited=fs_reporter.Reporter(config).store
        limited.scan()
        self.assertEqual({r['runtime'] for r in limited.rows},{'codex','claude','antigravity'})
        data=limited.detail('parent_a',summarize=fs_reporter.event_summary)
        self.assertEqual([n.get('trace') for n in data['nodes']], [None,'output','output','filtered'])
        self.assertNotIn('PRIVATE',json.dumps(data))
        with self.assertRaises(ValueError):
            fs_reporter.Reporter(dict(config,harnesses=True))
        with self.assertRaises(ValueError):
            fs_reporter.Reporter(dict(config,summaries=False,include_content=True))
        with self.assertRaises(ValueError):
            fs_reporter.Reporter(dict(config,antigravity=1))
        disabled=fs_reporter.Reporter(dict(config,antigravity=False)).store
        disabled.scan()
        self.assertNotIn('antigravity',{r['runtime'] for r in disabled.rows})
        self.assertEqual(disabled.detail('parent_a')['nodes'][2]['trace'],'filtered')

    def test_missing_timestamps_cannot_link_even_with_convenient_mtime(self):
        self.chain(timestamps=False)
        ag=self.root/'imports/antigravity/one.jsonl'
        os.utime(ag,(1767225615,1767225615))
        self.store.scan()
        data=self.store.detail('parent_a')
        self.assertEqual(len(data['nodes']),3)
        self.assertEqual(data['nodes'][2]['trace'],'interval')
        self.assertEqual(data['nodes'][2]['state'],'已返回')
        restricted=monitor.Store(harnesses=False)
        restricted.scan()
        self.assertEqual(restricted.detail('parent_a')['nodes'][2]['trace'],'filtered')

    def test_pending_resume_closed_then_removed_then_conflicting_owners(self):
        cmd='claude --resume child -p PRIVATE'
        self.parent(command(2,'A',cmd))
        path=self.write('projects/demo/child.jsonl',line(3,'user','Fixture'),
                        line(4,'assistant','OK',stop_reason='end_turn'))
        def codes():
            self.store.scan()
            return [n['trace'] for n in self.store.detail('parent_a')['nodes'][1:]]
        self.assertEqual(codes(),['waiting'])
        self.write('sessions/rollout-parent.jsonl',result(7,'A','Process exited with code 0'))
        self.assertEqual(codes(),['explicit'])
        path.rename(path.with_suffix('.old'))
        self.assertEqual(codes(),['missing'])
        self.write('projects/demo/child.jsonl',line(3,'user','Fixture'))
        self.write('sessions/rollout-parent.jsonl',command(2,'B',cmd),result(7,'B','done'))
        self.assertEqual(codes(),['ambiguous','ambiguous'])

    def test_no_text_matching_or_misattributed_returns(self):
        self.parent(command(2,'bad','claude -p PRIVATE'),
                    result(9,'bad',output(type='result',session_id='child')),
                    command(2,'conflict','claude --session-id child --output-format json -p PRIVATE'),
                    result(9,'conflict',output(type='result',session_id='other')),
                    command(2,'text','claude --output-format json -p PRIVATE'),
                    result(9,'text','Output:\nExample:\n{"type":"result","session_id":"child"}'),
                    command(2,'same','claude --session-id child -p PRIVATE'),
                    command(2,'same','agy -p PRIVATE'),result(9,'same','done'),
                    command(2,'different','cd /elsewhere && claude --session-id child -p PRIVATE'),
                    command(2,'other','gemini -p PRIVATE'))
        self.write('projects/demo/child.jsonl',line(3,'user','Fixture'))
        self.store.scan()
        nodes=self.store.detail('parent_a')['nodes'][1:]
        self.assertEqual([n['trace'] for n in nodes],
                         ['no-id','conflict','no-id','conflict','conflict','directory','unsupported'])
        self.assertTrue(all(n['state']=='已请求' for n in nodes[3:]))

    def test_protocol_headers_and_duplicate_process_numbers(self):
        self.parent(command(2,'A','claude -p PRIVATE --output-format json'),
                    result(9,'A','{"type":"result","session_id":"123"}'),
                    command(10,'B','dsh run --json PRIVATE'),
                    result(18,'B',output(type='session',id='PRIVATE-D')),
                    command(20,'C','claude -p PRIVATE'),
                    result(21,'C','Process running with session ID 120'),
                    command(22,'D','agy -p PRIVATE'),
                    result(23,'D','Process running with session ID 120'),
                    event(24,'function_call',name='write_stdin',call_id='poll',
                          arguments='{"session_id":120,"chars":""}'),
                    result(25,'poll','Process exited with code 0'))
        self.write('projects/demo/123.jsonl',line(3,'user','Fixture'))
        self.write('imports/dsh/d.jsonl',dict(type='session',id='PRIVATE-D',cwd='/example'),
                   dsh_event(12,'turn/start',turn=1),
                   dsh_event(17,'turn/end',turn=1,reason={'kind':'completed'}))
        self.store.scan()
        calls=self.store.detail('parent_a')['nodes'][1:]
        self.assertEqual([c['trace'] for c in calls],['output','output','conflict','conflict'])
        self.assertEqual([c['state'] for c in calls],['已返回','已返回','已请求','已请求'])

    def test_nonunique_children_and_runtime_filter(self):
        self.parent(command(2,'private','claude --resume child -p PRIVATE'),
                    result(9,'private','done'))
        self.write('projects/demo/child.jsonl',line(3,'user','Fixture'),line(7,'user','Another'))
        self.store.scan()
        self.assertEqual(self.store.detail('parent_a')['nodes'][1]['trace'],'ambiguous')
        with patch.object(monitor,'RUNTIME','codex'):
            self.store.scan()
            self.assertEqual(len(self.store.rows),1)
            self.assertEqual(self.store.detail('parent_a')['nodes'][1]['trace'],'filtered')

    def test_claude_identity_and_caller_directory_are_checked_separately(self):
        self.parent(command(2,'x','claude --session-id child -p PRIVATE'),result(20,'x','done'))
        self.write('projects/demo/child.jsonl',dict(line(3,'user','Fixture'),sessionId='different'),
                   dict(line(4,'assistant',[dict(type='tool_use',name='Bash',id='P',
                        input=dict(command='codex exec resume nested PRIVATE'))]),cwd='/elsewhere'),
                   line(15,'user',[dict(type='tool_result',tool_use_id='P',content='OK')]))
        self.write('sessions/rollout-child.jsonl',event(6,'session_meta',id='nested',cwd='/example'),
                   event(7,'task_started',turn_id='b'),event(11,'task_complete'))
        self.store.scan()
        self.assertEqual(self.store.detail('parent_a')['nodes'][1]['trace'],'conflict')
        self.assertEqual(self.store.detail('claude_child_3')['nodes'][1]['trace'],'directory')

    def test_legacy_400_retry_strips_diagnostics_only(self):
        self.parent(command(2,'x','agy -p PRIVATE'),result(8,'x','done'))
        config=dict(device='device')
        reporter=fs_reporter.Reporter(config)
        with patch.object(fs_reporter,'load_config',return_value=config),patch.object(fs_reporter,'exchange',
             side_effect=[(400,{},''),(200,dict(seq=1),'')]) as transport:
            self.assertTrue(reporter.tick(1))
        a,b=[call.args[1] for call in transport.call_args_list]
        detail=next(iter(a['details'].values()))
        self.assertEqual(detail['nodes'][1].pop('trace'),'filtered')
        self.assertEqual(a,b)
        self.assertNotIn('PRIVATE',json.dumps(b))
        with patch.object(fs_reporter,'load_config',return_value=config),patch.object(fs_reporter,'exchange',
             return_value=(200,dict(seq=2),'')) as transport:
            self.assertTrue(reporter.tick(20))
            self.assertEqual(transport.call_count,1)
            self.assertEqual(transport.call_args.args[1],dict(b,seq=2))

    # A Codex parent may show a redacted digest of the one Claude session it started.
    TASK, STEP, REPLY = '修复界面动画 PRIVATE', '核对数据同步测试 PRIVATE', '更新文档 PRIVATE'
    RESUME = 'claude --resume child -p "%s"' % TASK
    WORDING = ('PRIVATE','修复界面','动画','核对','同步测试','更新文档')
    LABELS = ('摘要','修复','界面','核验','数据同步','文档')
    # What the tool input and output below would become if they were ever summarised.
    TOOL_LABELS = ('部署','服务端','优化','数据存储','性能')

    def child(self):
        say = lambda text: [dict(type='text',text=text)]
        return self.write('projects/demo/child.jsonl',line(3,'user',self.TASK),
                          line(4,'assistant',say(self.STEP)),
                          line(5,'assistant',[dict(type='tool_use',name='Bash',id='PRIVATE-use',
                               input=dict(command='echo 部署服务端 PRIVATE'))]),
                          line(6,'user',[dict(type='tool_result',tool_use_id='PRIVATE-use',
                               content='优化数据库性能 PRIVATE')]),
                          line(7,'assistant',say(self.REPLY),stop_reason='end_turn'))

    def view(self, uid, full=False, summaries=False):
        payload,_ = fs_reporter.snapshot(self.store,'device',{'/example'},full,summaries)
        key = fs_sync.task_id(uid)
        return next(r for r in payload['rows'] if r['id']==key), payload['details'][key]

    def absent(self, value, *words):
        text = json.dumps(value,ensure_ascii=False)
        for word in words:
            self.assertNotIn(word,text)

    @staticmethod
    def touching(detail):
        cli = detail['nodes'][1]['path']
        return [e['kind'] for e in detail['events'] if cli in (e['src'],e['dst'])]

    def test_linked_claude_digest_reaches_parent_only_in_summary_mode(self):
        self.child()
        self.store.scan()
        own = self.store.rows[0]['id']
        modes = [(False,False),(False,True),(True,False)]
        alone = [self.view(own,*mode) for mode in modes]
        self.parent(command(2,'A','claude --output-format json -p "%s"' % self.TASK))
        self.store.scan()
        # No returned session id yet. The request owns no session, whatever its prompt says.
        row,detail = self.view('parent_a',summaries=True)
        self.assertEqual(self.touching(detail),['调用'])
        self.absent(row,*self.WORDING)
        self.absent(detail,*self.WORDING,*self.TOOL_LABELS,*self.LABELS)
        self.write('sessions/rollout-parent.jsonl',
                   result(9,'A',output(type='result',session_id='child',result=self.REPLY)))
        self.store.scan()
        payload,_ = fs_reporter.snapshot(self.store,'device',{'/example'},False,True)
        payload['seq'] = 1
        fs_server.validate(payload)
        self.absent(payload,'PRIVATE')
        row,detail = self.view('parent_a',summaries=True)
        root,cli = [n['path'] for n in detail['nodes']]
        self.assertEqual((detail['nodes'][1]['role'],detail['nodes'][1]['trace']),
                         ('cli-linked:claude','output'))
        edges = [e for e in detail['events'] if e['dst']]
        self.assertEqual([(e['kind'],e['src'],e['dst']) for e in edges],
                         [('调用',root,cli),('消息',cli,root),('返回',cli,root)])
        self.assertEqual(edges[1]['text'],'摘要 · 更新 · 文档')
        self.assertEqual(edges[1]['time'],stamp(9))
        self.assertIn((cli,stamp(3),'摘要 · 修复 · 界面、交互'),
                      [(e['src'],e['time'],e['text']) for e in detail['events'] if e['kind']=='任务'])
        self.assertIn((cli,'摘要 · 核验 · 数据同步、测试'),
                      [(e['src'],e['text']) for e in detail['events'] if e['kind']=='进展'])
        self.absent((row,detail),*self.WORDING,*self.TOOL_LABELS)
        # Unshared and full-content modes must continue to omit the child's text.
        raw = self.store.detail('parent_a')
        for row,graph in [({},raw),self.view('parent_a'),self.view('parent_a',full=True)]:
            self.assertEqual([e['kind'] for e in graph['events'] if e['dst']],['调用','返回'])
            self.absent((row,graph),*self.WORDING,*self.LABELS)
        # The Claude session's own task looks the same as before anyone claimed it.
        self.assertEqual([self.view(own,*mode) for mode in modes],alone)

    def test_no_handback_without_confirmed_success(self):
        self.child()
        self.parent(command(2,'A','claude --session-id child -p PRIVATE'))
        for outcome in (None,'Process exited with code 2'):
            with self.subTest(outcome=outcome):
                if outcome:
                    self.write('sessions/rollout-parent.jsonl',result(9,'A',outcome))
                self.store.scan()
                row,detail = self.view('parent_a',summaries=True)
                self.assertNotIn('消息',[e['kind'] for e in detail['events']])
                self.assertIn('进展',self.touching(detail))
                self.absent((row,detail),*self.WORDING,*self.TOOL_LABELS)

    def test_busy_caller_keeps_child_context_without_extra_handoffs(self):
        self.child()
        self.parent(command(2,'A',self.RESUME),result(9,'A','Process exited with code 0'),
                    *(command(10,'step'+str(i),'pwd') for i in range(410)))
        self.store.scan()
        row,detail=self.view('parent_a',summaries=True)
        self.assertTrue(row['truncated'])
        remote=fs_hosted.Snapshot({'test':('Device',1,1,[row],{row['id']:detail})},set(),1)
        overview=json.loads(monitor.dashboard(remote,'@all:'))
        for graph,limit in ((detail,300),(overview,120)):
            self.assertEqual(len(graph['events']),limit)
            self.assertEqual(self.touching(graph),['调用','任务','进展','消息','返回'])
            self.absent(graph,*self.WORDING,*self.TOOL_LABELS)

    def test_plain_text_is_filtered_even_with_summary_prefix_and_empty_final(self):
        self.parent(command(2,'A',self.RESUME),result(9,'A','Process exited with code 0'))
        self.write('projects/demo/child.jsonl',line(3,'user','摘要 · PRIVATE'),
                   line(4,'assistant','摘要 · PRIVATE 核对预算'),
                   line(7,'assistant',[],stop_reason='end_turn'))
        self.store.scan()
        _,detail=self.view('parent_a',summaries=True)
        self.assertNotIn('消息',self.touching(detail))
        self.assertIn('摘要 · 核验 · 额度与成本',[e['text'] for e in detail['events']])
        self.absent(detail,'PRIVATE')

    def test_handback_needs_a_reply_and_digest_needs_one_session(self):
        self.parent(command(2,'A',self.RESUME),result(9,'A','Process exited with code 0'))
        self.write('projects/demo/child.jsonl',line(3,'user',self.TASK))
        self.store.scan()
        row,detail = self.view('parent_a',summaries=True)
        self.assertEqual(detail['nodes'][1]['trace'],'explicit')
        self.assertNotIn('消息',[e['kind'] for e in detail['events']])
        self.absent((row,detail),*self.WORDING)
        self.write('projects/demo/child.jsonl',line(7,'user','排查网络证书 PRIVATE'))
        self.store.scan()
        row,detail = self.view('parent_a',summaries=True)
        self.assertEqual(detail['nodes'][1]['trace'],'ambiguous')
        self.assertEqual(self.touching(detail),['调用','返回'])
        self.absent(row,*self.WORDING)
        self.absent(detail,*self.WORDING,*self.LABELS,'排查','网络连接')


class BridgeParserTests(unittest.TestCase):
    """Synthetic wrapper text only. Nothing is evaluated, spawned or read from disk."""
    CMD = 'claude --session-id child -p PRIVATE'

    def test_assigned_exec_command_literal(self):
        for quote in '"\'':
            with self.subTest(quote=quote):
                raw = 'const r = await tools.exec_command({cmd: %s%s%s});' % (quote,self.CMD,quote)
                self.assertEqual(monitor.bridge_command(raw),('exec_command',{'cmd':self.CMD}))
        # A variable is not a literal and must stay unrecognized.
        self.assertIsNone(monitor.bridge_command('const r = await tools.exec_command({cmd: cmd});'))

    def test_literal_workdir_before_cmd_is_kept(self):
        out = monitor.bridge_command('await tools.exec_command({workdir: "/example", cmd: "%s"})' % self.CMD)
        self.assertIsNotNone(out)
        name,args = out
        self.assertEqual((name,args.get('cmd')),('exec_command',self.CMD))
        # The literal itself or the existing unknown-directory marker, never dropped.
        self.assertIn(args.get('workdir'),('','/example'))
        loose = monitor.bridge_command('await tools.exec_command({workdir: dir, cmd: "%s"})' % self.CMD)
        self.assertTrue(loose is None or 'workdir' in loose[1])

    def test_leading_exec_directive(self):
        call = 'await tools.exec_command({cmd: "%s"})' % self.CMD
        for directive in ('// @exec','// @exec: {"yield_time_ms": 10000}'):
            with self.subTest(directive=directive):
                self.assertEqual(monitor.bridge_command(directive+'\n'+call),
                                 ('exec_command',{'cmd':self.CMD}))
        # Skipping the directive must not turn a commented-out call into a request.
        self.assertIsNone(monitor.bridge_command('// @exec\n// '+call))

    def test_write_stdin_literal_session_id(self):
        for raw in ('await tools.write_stdin({session_id: 120, chars: ""})',
                    'const r = await tools.write_stdin({session_id: 120, chars: ""});'):
            with self.subTest(raw=raw):
                out = monitor.bridge_command(raw)
                self.assertIsNotNone(out)
                self.assertEqual((out[0],str(out[1].get('session_id'))),('write_stdin','120'))
        self.assertIsNone(monitor.bridge_command(
            'await tools.write_stdin({session_id: r.session_id, chars: ""})'))

    def test_effort_value_does_not_hide_session_id(self):
        sid = '11111111-2222-4333-8444-555555555555'
        args = ['--effort','high','--session-id',sid,'--output-format','json','-p','PRIVATE']
        self.assertEqual(monitor.session_options('claude',args),(sid,'new',True,''))
        call = monitor.cli_invocation('claude --effort high --session-id child -p PRIVATE')
        self.assertEqual((call['tool'],call['session'],call['mode']),('claude','child','new'))
