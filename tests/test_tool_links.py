"""Offline cross-CLI requests. All sessions are synthetic, no command runs."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import monitor


def stamp(i):
    return f'2026-01-01T00:00:{i:02d}Z'


def event(i, kind, **fields):
    top = 'event_msg' if kind.startswith('task_') else 'response_item'
    return dict(timestamp=stamp(i),type=top,payload=dict(type=kind,**fields))


def command(i, key, cmd, name='exec_command'):
    return event(i, 'function_call', name=name, call_id=key,
                 arguments=json.dumps(dict(cmd=cmd)))


def result(i, key, output):
    return event(i,'function_call_output',call_id=key,output=output)


class ToolLinks(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        root = Path(td.name)
        homes = patch.multiple(monitor, HOME=root, CLAUDE_HOME=root, RUNTIME='all')
        homes.start()
        self.addCleanup(homes.stop)
        self.store = monitor.Store()
        self.log = root/'sessions'/'rollout-test.jsonl'
        self.claude = root/'projects'/'example'/'session.jsonl'

    def add(self, path, *items):
        path.parent.mkdir(parents=True,exist_ok=True)
        with path.open('a') as dest:
            for item in items:
                dest.write(json.dumps(item)+'\n')
        self.store.scan()

    def test_codex_multiline_runner_and_poll(self):
        import fs_reporter
        raw = ('store("batch",`set -eu\\ncd /tmp\\nmkdir -p analysis\\ncd analysis\\n'
               'claude -p "PRIVATE" > answer\\nwc -c answer\\nhead -c 50 answer`);'
               'await eval(load("t"))(load("batch"),"reason",500)')
        self.add(self.log,event(0,'session_meta',id='root'),event(1,'task_started',turn_id='a'),
                 event(2,'custom_tool_call',name='exec',call_id='run',input=raw),
                 event(3,'custom_tool_call_output',call_id='run',output=[
                     {'text':'Wall time: 1 second'}, {'text':'{"id":456}'}]))
        uid=self.store.rows[0]['id']
        self.assertEqual(self.store.detail(uid)['nodes'][-1]['state'],'已请求')
        self.add(self.log,event(4,'custom_tool_call',name='exec',call_id='poll',
                                input='await eval(load("poll"))(456,1000)'),
                 event(5,'custom_tool_call_output',call_id='poll',
                       output=[{'text':'Wall time: 1 second'},{'text':'PRIVATE'}]))
        payload=fs_reporter.snapshot(self.store,'test',None,False)[0]
        detail=next(iter(payload['details'].values()))
        self.assertEqual(detail['nodes'][-1]['role'],'cli:claude')
        self.assertEqual(detail['nodes'][-1]['state'],'已返回')
        self.assertEqual([e['kind'] for e in detail['events'] if e['dst']],['调用','返回'])
        self.assertNotIn('PRIVATE',json.dumps(payload))
        self.assertIsNone(monitor.bridge_command(raw.replace('load("batch")','load("other")')))
        self.assertIsNone(monitor.shell_step('echo hello\nclaude -p x'))
        self.assertIsNone(monitor.shell_step('cat <<EOF\nclaude -p x\nEOF'))
        self.assertEqual(monitor.bridge_command('text(await tools.exec_command({cmd:"agy -p task"}))')[1]['cmd'],'agy -p task')


    def test_codex_script_result_and_async_claude_session(self):
        import fs_reporter
        def bridge(i, key, code, meta):
            return (event(i, 'custom_tool_call', name='exec', call_id=key, input=code),
                    event(i+1, 'custom_tool_call_output', call_id=key, output=[
                        {'text':'Script completed\nWall time 1.1 seconds\nOutput:\n'},
                        {'text':json.dumps(meta)}]))
        run = 'text(await tools.exec_command({cmd:"claude --effort high --session-id session -p PRIVATE",yield_time_ms:1000}))'
        self.add(self.log, event(0,'session_meta',id='root',cwd='/example'),
                 event(1,'task_started',turn_id='a'), *bridge(2,'start',run,{'session':917}))
        self.add(self.claude, dict(timestamp=stamp(4),type='user',uuid='c',cwd='/example',
                                  sessionId='session',message={'content':'PRIVATE'}),
                 dict(timestamp=stamp(5),type='assistant',cwd='/example',sessionId='session',
                      message={'content':'PRIVATE', 'stop_reason':'end_turn'}))
        self.add(self.log, *bridge(6,'more','await eval(load("poll"))(917,5000)',{'id':917}))
        def status():
            node, = [n for n in self.store.detail('root_a')['nodes'] if n['role'].startswith('cli')]
            return (node['role'], node['state'])
        self.assertEqual(status(), ('cli-linked:claude','已请求'))
        self.add(self.log,*bridge(8,'end','const x = await tools.write_stdin({session_id:917,chars:""})',{'exit':0}))
        self.assertEqual(status(), ('cli-linked:claude','已返回'))
        self.store = monitor.Store()
        self.store.scan()
        self.assertEqual(status(), ('cli-linked:claude','已返回'))
        data,_=fs_reporter.snapshot(self.store,'fixture',None,False)
        self.assertNotIn('PRIVATE',json.dumps(data))
        self.assertEqual([e['kind'] for d in data['details'].values() for e in d['events']
                          if e['kind'] in ('调用','返回')],['调用','返回'])

    def test_reject_ambiguous_or_unexecuted_wrappers(self):
        for raw in ['await tools.exec_command({cmd:"claude -p x",...other})',
                    'await tools.exec_command({cmd:"claude -p x",cmd:"date"})',
                    'if (false) await tools.exec_command({cmd:"claude -p x"})',
                    'const text="await tools.exec_command({cmd:123})"']:
            self.assertIsNone(monitor.bridge_command(raw))

    def test_long_task_keeps_cli_edges_in_report_and_overview(self):
        import fs_reporter
        from fs_hosted import Snapshot
        self.add(self.log,event(0,'session_meta',id='root'),event(1,'task_started',turn_id='a'),
                 command(2,'run','claude -p PRIVATE'),result(3,'run','Process exited with code 0'),
                 *(command(4,'ordinary'+str(i),'pwd') for i in range(400)),
                 command(5,'last','pwd'))
        boundary=[dict(kind=k) for k in ('调用','工具','返回','进展','工具','完成')]
        self.assertEqual(monitor.event_window(boundary,4,2), [boundary[0],boundary[2],*boundary[-2:]])
        report,_=fs_reporter.snapshot(self.store,'test',None,False)
        remote=Snapshot({'test':('Device',1,1,report['rows'],report['details'])},set(),1)
        detail=next(iter(report['details'].values()))
        self.assertTrue(report['rows'][0]['truncated'])
        for data,limit in [(detail,300),(json.loads(monitor.dashboard(self.store,'@all:')),120),
                           (json.loads(monitor.dashboard(remote,'@all:')),120)]:
            events=data['events']
            self.assertEqual(len(events),limit)
            self.assertEqual(events[-1]['time'],stamp(5))
            self.assertEqual([e['kind'] for e in events if e['dst']],['调用','返回'])
            self.assertEqual(events[0]['dst'],events[1]['src'])
            self.assertNotIn('PRIVATE',json.dumps(events))

    def test_command_boundaries(self):
        for cmd,tool in [
                ('/opt/bin/claude -p "codex exec prompt"','claude'),
                ('dsh -p "fix tests"','dsh'),
                ('npx @deepseek-ai/dsh@latest run sample','dsh'),
                ('agy -p hi --output-format stream-json > "private file.jsonl"','antigravity'),
                ('./relaycomb trace opencode -- opencode run hi','opencode'),
                ('/bin/relaycomb trace custom -- team-harness task','custom'),
                ('dsh --prompt=review','dsh'),
                ('/opt/bin/dsh run demo','dsh'),
                ('env A=1 timeout 30s agy -p "test"','antigravity'),
                ('cd /example && command antigravity --prompt "test"','antigravity'),
                (['/bin/bash','-lc','codex exec demo'],'codex'),
                ('npx -y @google/gemini-cli@latest -p "s"','gemini'),
                ('npx @anthropic-ai/claude-code --print "s"','claude')]:
            with self.subTest(cmd=cmd):
                self.assertEqual(monitor.cli_invocation(cmd)['tool'],tool)
        for cmd in ['echo "claude -p demo"', 'git grep agy', 'claude --version', 'dsh --version', 'dsh status',
                    'codex exec --help', 'which claude', 'type agy', 'command -v gemini',
                    'cat <<EOF\nclaude -p text\nEOF', 'agy -p "missing quote',
                    'git commit -m "claude -p"', 'echo x && claude --version', 'claude-other -p x']:
            self.assertIsNone(monitor.cli_invocation(cmd),cmd)

    def test_request_ids_late_result_and_redaction(self):
        self.add(self.log,event(0,'session_meta',id='root',agent_role='cli:claude'),
                 event(1,'task_started',turn_id='first'),
                 command(2,'PRIVATE_A','claude --session-id PRIVATE_SESSION -p PRIVATE_FILE.md'),
                 command(3,'PRIVATE_B','agy -p PRIVATE_NAME'),
                 result(4,'PRIVATE_OTHER','Process exited with code 0'),
                 result(5,'PRIVATE_B','Process exited with code 2\nOutput: PRIVATE'),
                 event(6,'task_started',turn_id='next'))
        task = 'root_first'
        initial = self.store.detail(task)
        self.assertEqual(initial['nodes'][0]['role'],'')
        self.assertEqual(initial['nodes'][0]['tools'],2)
        self.assertEqual([n['state'] for n in initial['nodes'][1:]], ['已请求','失败'])
        self.assertEqual([e['kind'] for e in initial['events'] if e['dst']],['调用','调用','调用失败'])
        calls = self.store.groups[task][0][1]['cli']
        self.assertEqual((calls[0]['mode'],calls[0]['session']),('new','PRIVATE_SESSION'))
        self.add(self.log,result(7,'PRIVATE_A','Process exited with code 0\nOutput: PRIVATE'))
        final = self.store.detail(task)
        self.assertEqual(final['nodes'][1]['state'],'已返回')
        self.assertEqual(final['nodes'][1]['path'],initial['nodes'][1]['path'])
        self.assertEqual(final['events'][-1],dict(kind='返回',text='Claude Code',time=stamp(7),
                                                 src=initial['nodes'][1]['path'],dst='/root'))
        self.assertEqual(len(self.store.detail('root_next')['nodes']),1)
        self.assertEqual(next(r['count'] for r in self.store.rows if r['id']==task),3)
        for raw in (self.store.data(task),monitor.dashboard(self.store,'@all:')):
            self.assertNotIn(b'PRIVATE',raw)

    def test_codex_subagent_streaming_session(self):
        self.add(self.log,event(0,'session_meta',id='root'),event(1,'task_started',turn_id='a'))
        sub = self.log.with_name('rollout-sub.jsonl')
        self.add(sub,event(2,'session_meta',id='worker',source={'subagent':{'thread_spawn':
                          dict(parent_thread_id='root',agent_path='/root/worker')}}),
                 event(3,'task_started',turn_id='b',root_turn_id='a'),
                 command(4,'shell','claude -p PRIVATE'),
                 result(5,'shell','Process running with session ID 340\nOutput:\nProcess exited with code 0'))
        d = self.store.detail('root_a')
        self.assertEqual(d['nodes'][-1]['state'],'已请求')
        self.assertEqual(d['events'][-1]['src'],'/root/worker')
        self.add(sub,event(6,'function_call',name='write_stdin',call_id='poll',
                           arguments='{"session_id":340,"chars":""}'),
                 result(7,'poll','{"metadata":{"exit_code":0},"output":"PRIVATE"}'))
        d = self.store.detail('root_a')
        self.assertEqual(d['nodes'][-1]['state'],'已返回')
        self.assertEqual(d['events'][-1]['dst'],'/root/worker')
        self.assertNotIn(b'PRIVATE',self.store.data('root_a'))

    def test_claude_child_to_codex(self):
        self.add(self.claude,dict(timestamp=stamp(0),type='user',uuid='a',message={'content':'Example'}),
                 dict(timestamp=stamp(1),type='assistant',message={'content':[
                     dict(type='tool_use',name='Agent',id='agent1',input={'name':'worker'})]}))
        child = self.claude.parent/'session'/'subagents'/'agent-child.jsonl'
        child.parent.mkdir(parents=True)
        child.with_suffix('.meta.json').write_text('{"toolUseId":"agent1"}')
        self.add(child,dict(timestamp=stamp(2),type='assistant',message={'content':[
                     dict(type='tool_use',name='Bash',id='shell',input={'command':'codex exec resume PRIVATE_ID "test"'})]}),
                 dict(timestamp=stamp(3),type='user',message={'content':[
                     dict(type='tool_result',tool_use_id='shell',is_error=True,content='PRIVATE')]}))
        uid = 'claude_session_a'
        d = self.store.detail(uid)
        caller = '/root/worker-1'
        self.assertEqual([e['kind'] for e in d['events'] if e['dst']],['派工','调用','调用失败'])
        self.assertEqual(d['events'][-1]['dst'],caller)
        self.assertEqual(d['nodes'][-1]['role'],'cli:codex')
        self.assertEqual(d['nodes'][-1]['nick'],'Codex')
        self.assertNotIn(b'PRIVATE',self.store.data(uid))
        f, turn = self.store.groups[uid][1]
        self.assertEqual(f.session, 'session')
        self.assertEqual(turn['cli'][0]['mode'],'resume')
