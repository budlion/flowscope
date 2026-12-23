"""Parallel CLI dispatch through literal Codex wrappers. Synthetic fixtures only, no command runs."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from test_tool_links import event, stamp
import fs_reporter
import monitor


CLAUDE_A = 'claude --session-id PRIVATE-SA --output-format json -p PRIVATE-TASK-A'
CLAUDE_B = 'claude --output-format json -p PRIVATE-TASK-B'
AGY = 'agy --conversation PRIVATE-CONV -p PRIVATE-TASK-C'
SECRETS = ('PRIVATE', '--conversation', '--session-id', '--output-format')

# Wrapper source that names a command without ever running it.
DECLARED = (
    'const spare = "claude --session-id PRIVATE-GHOST -p PRIVATE";',
    'const plan = {cmd: "agy --conversation PRIVATE-GHOST -p PRIVATE"};',
    'const later = () => tools.exec_command({cmd: "claude -p PRIVATE"});',
    'async function later() { await tools.exec_command({cmd: "claude -p PRIVATE"}); }',
    'const source = "await tools.exec_command({cmd: \'claude -p PRIVATE\'})";',
    'if (false) await tools.exec_command({cmd: "claude -p PRIVATE"})',
    '// @exec\n// await tools.exec_command({cmd: "claude -p PRIVATE"})',
    'const jobs = [\n  {cmd: "claude -p PRIVATE"},\n  {cmd: "agy --conversation PRIVATE-GHOST -p PRIVATE"},\n];',
    'const spare = "claude -p PRIVATE"; await tools.exec_command({cmd: spare});',
    'await tools.exec_command({cmd: "echo PRIVATE", note: "claude -p PRIVATE"})',
)


def launch(cmd):
    return 'const r = await tools.exec_command({cmd: %s, yield_time_ms: 1000});' % json.dumps(cmd)


def poll(process):
    return 'await tools.write_stdin({session_id: %d, chars: ""})' % process


def run(i, key, code):
    return event(i, 'custom_tool_call', name='exec', call_id=key, input=code)


def reply(i, key, meta, stdout=None):
    parts = [{'text': 'Script completed\nWall time 1.1 seconds\nOutput:\n'}]
    if stdout is not None:
        parts.append({'text': stdout})
    parts.append({'text': json.dumps(meta)})
    return event(i, 'custom_tool_call_output', call_id=key, output=parts)


def line(i, kind, body, **kwargs):
    return dict(type=kind, timestamp=stamp(i), cwd='/example', uuid=str(i),
                message=dict(content=body, **kwargs))


def protocol(session):
    return json.dumps(dict(type='result', session_id=session, result='PRIVATE'))


class ParallelCliTests(unittest.TestCase):
    A, B, C = '/root/@cli-claude-1', '/root/@cli-claude-2', '/root/@cli-antigravity-3'

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for ctx in (patch.multiple(monitor, HOME=self.root, CLAUDE_HOME=self.root, RUNTIME='all'),
                    patch.dict(os.environ, dict(RELAYCOMB_CONFIG_DIR=temp.name, DSH_HOME=temp.name))):
            ctx.start()
            self.addCleanup(ctx.stop)
        self.store = monitor.Store()

    def write(self, path, *items):
        target = self.root/path
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('a') as f:
            for item in items:
                f.write(json.dumps(item)+'\n')

    def parent(self, *items):
        self.write('sessions/rollout-parent.jsonl', *items)

    def start(self, *items):
        self.parent(event(0, 'session_meta', id='parent', cwd='/example'),
                    event(1, 'task_started', turn_id='a'), *items)

    def calls(self):
        self.store.scan()
        return {n['path']: n for n in self.store.detail('parent_a')['nodes']
                if n['role'].startswith('cli')}

    def states(self):
        return {path: node['state'] for path, node in self.calls().items()}

    def edges(self):
        return [(e['kind'], e['src'], e['dst']) for e in self.store.detail('parent_a')['events'] if e['dst']]

    def sealed(self, value):
        text = value.decode() if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False)
        for word in SECRETS:
            self.assertNotIn(word, text)

    def test_poll_after_diagnostic_only_accepts_one_final_literal_result(self):
        prefix = 'text(load("info"));text(load("tools"));'
        code = prefix + 'text(' + poll(901) + ')'
        self.assertEqual(monitor.bridge_command(code), ('write_stdin', {'session_id': '901'}))
        self.assertIsNone(monitor.bridge_command(code + ';text(' + poll(902) + ')'))
        self.assertIsNone(monitor.bridge_command(code.replace('901', 'load("id")')))
        self.assertIsNone(monitor.bridge_command(prefix + launch(AGY)))

    def test_compact_poll_keeps_session_until_real_exit(self):
        prefix = 'const r=' + poll(901) + ';store("reply",r);'
        inline = prefix + 'text([r.exit_code,r.session_id,r.output.length,r.output.slice(0,10)])'
        split = prefix + 'text([r.exit_code,r.session_id,r.output.length]);text(r.output.slice(0,10))'
        self.start(run(2, 'a', launch(CLAUDE_A)), reply(3, 'a', {'session_id':901}),
                   run(4, 'b', inline), reply(5, 'b', [None,901,0,'']))
        self.write('projects/demo/PRIVATE-SA.jsonl', line(6, 'user', 'Fixture'),
                   line(8, 'assistant', 'OK', stop_reason='end_turn'))
        self.assertEqual(self.states(),{self.A:'已请求'})
        self.assertEqual(self.calls()[self.A]['trace'],'explicit')
        # The preview is untrusted, even if it resembles a runner reply.
        self.parent(run(9,'c',split), reply(10,'c',{'exit':1},stdout='[null,901,10]'),
                    run(11,'other',poll(902)),reply(12,'other',{'exit':0}))
        self.assertEqual(self.states(),{self.A:'已请求'})
        self.parent(run(13,'d',split),reply(14,'d','PRIVATE',stdout='[0,null,3]'))
        self.assertEqual(self.states(),{self.A:'已返回'})
        self.assertEqual(self.edges(),[('调用','/root',self.A),('返回',self.A,'/root')])
        self.store=monitor.Store()
        self.assertEqual(self.calls()[self.A]['trace'],'explicit')
        self.sealed(self.store.detail('parent_a'))

    def test_merged_runner_and_malformed_metadata(self):
        def merged(i, key, text):
            return event(i,'custom_tool_call_output',call_id=key,output=[
                {'text':'Script completed\nWall time 1.1 seconds\nOutput:\n'+text}])
        self.start(run(2,'a',launch(CLAUDE_A)),
                   merged(3,'a','{"wall_time_seconds":1,"output":"","session_id":911}'))
        self.assertEqual(self.states(),{self.A:'已请求'})
        self.parent(run(4,'b',poll(911)),
                    merged(5,'b','{"wall_time_seconds":1,"output":"","exit_code":130}'))
        self.assertEqual(self.states(),{self.A:'中断'})
        for raw in ('','{"exit_code":','{"wall_time_seconds":0,"output":"","exit_code":0,"session_id":1}',
                    '{"wall_time_seconds":0,"output":"","exit_code":1,"exit_code":0}'):
            self.assertEqual(monitor.bridge_result([{'text':'Script completed\nWall time 1 seconds\nOutput:\n'+raw}]),
                             {'status':'running'})

    def test_completed_antigravity_json_identifies_exact_conversation(self):
        call=monitor.cli_invocation('agy --output-format json -p "fixture"')
        result=dict(conversation_id='PRIVATE-AG',status='SUCCESS',response='PRIVATE')
        monitor.output_session(call,json.dumps(result))
        self.assertEqual((call['session'],call['mode']),('PRIVATE-AG','output'))
        for key in result:
            call=monitor.cli_invocation('agy --output-format json -p "fixture"')
            monitor.output_session(call,json.dumps({k:v for k,v in result.items() if k!=key}))
            self.assertFalse(call['session'])

    def test_three_literals_are_read_independently(self):
        for cmd in (CLAUDE_A, CLAUDE_B, AGY):
            with self.subTest(cmd=cmd.split()[0]):
                self.assertEqual(monitor.bridge_command(launch(cmd)), ('exec_command', {'cmd': cmd}))
        self.assertEqual([monitor.cli_invocation(c)['tool'] for c in (CLAUDE_A, CLAUDE_B, AGY)],
                         ['claude', 'claude', 'antigravity'])
        first = monitor.cli_invocation(CLAUDE_A)
        self.assertEqual((first['session'], first['mode']), ('PRIVATE-SA', 'new'))
        for process in (901, 902, 903):
            name, args = monitor.bridge_command(poll(process))
            self.assertEqual((name, str(args['session_id'])), ('write_stdin', str(process)))

    def test_misordered_returns_pair_with_their_own_request(self):
        requested = [('调用', '/root', p) for p in (self.A, self.B, self.C)]
        # Three separate launches. The shell job numbers come back out of order.
        self.start(run(2, 'PRIVATE-run-a', launch(CLAUDE_A)),
                   run(3, 'PRIVATE-run-b', launch(CLAUDE_B)),
                   run(4, 'PRIVATE-run-c', launch(AGY)),
                   reply(5, 'PRIVATE-run-c', {'session': 903}),
                   reply(6, 'PRIVATE-run-a', {'session': 901}),
                   reply(7, 'PRIVATE-run-b', {'session': 902}))
        self.write('projects/demo/PRIVATE-SA.jsonl', line(8, 'user', 'Fixture'),
                   line(9, 'assistant', 'OK', stop_reason='end_turn'))
        self.write('projects/demo/PRIVATE-SB.jsonl', line(10, 'user', 'Fixture'),
                   line(11, 'assistant', 'OK', stop_reason='end_turn'))
        self.assertEqual(self.states(), {self.A: '已请求', self.B: '已请求', self.C: '已请求'})
        self.assertEqual(self.edges(), requested)

        # One literal poll per job, issued B, C, A. C fails first and A is still running.
        self.parent(run(20, 'PRIVATE-poll-b', poll(902)),
                    run(21, 'PRIVATE-poll-c', poll(903)),
                    run(22, 'PRIVATE-poll-a', poll(901)),
                    reply(23, 'PRIVATE-poll-c', {'exit': 2}, 'PRIVATE'),
                    reply(24, 'PRIVATE-poll-a', {'session_id': 901}))
        self.assertEqual(self.states(), {self.A: '已请求', self.B: '已请求', self.C: '失败'})

        # A stray reply and a poll for an unknown job complete nobody. A returns before B.
        self.parent(run(25, 'PRIVATE-poll-a2', poll(901)),
                    run(25, 'PRIVATE-poll-x', poll(999)),
                    reply(26, 'PRIVATE-stray', {'exit': 0}, protocol('PRIVATE-SB')),
                    reply(26, 'PRIVATE-poll-x', {'exit': 0}, protocol('PRIVATE-SB')),
                    reply(27, 'PRIVATE-poll-a2', {'exit': 0}, protocol('PRIVATE-SA')))
        self.assertEqual(self.states(), {self.A: '已返回', self.B: '已请求', self.C: '失败'})

        self.parent(reply(28, 'PRIVATE-poll-b', {'exit': 0}, protocol('PRIVATE-SB')))
        final = [('调用失败', self.C, '/root'), ('返回', self.A, '/root'), ('返回', self.B, '/root')]
        for store in (self.store, monitor.Store()):
            with self.subTest(cold=store is not self.store):
                self.store = store
                nodes = self.calls()
                self.assertEqual({p: n['state'] for p, n in nodes.items()},
                                 {self.A: '已返回', self.B: '已返回', self.C: '失败'})
                # A swapped return would contradict A's declared session or hand B the wrong one.
                self.assertEqual([(nodes[p]['role'], nodes[p]['trace']) for p in (self.A, self.B)],
                                 [('cli-linked:claude', 'explicit'), ('cli-linked:claude', 'output')])
                self.assertEqual(nodes[self.C]['role'], 'cli:antigravity')
                self.assertEqual(self.edges(), requested + final)
                self.assertEqual([e['time'] for e in self.store.detail('parent_a')['events'] if e['dst']][3:],
                                 [stamp(23), stamp(27), stamp(28)])
                self.sealed(self.store.detail('parent_a'))
                # Independent local rows use their own session IDs as keys.
                # Only those known local identifiers are allowed. Reporter
                # payloads below must hide them too, including in full mode.
                for data in (self.store.data('parent_a'), monitor.dashboard(self.store, '@all:parent_a')):
                    view = json.loads(data)
                    for item in view['rows'] + view.get('clusters', []):
                        if item.get('id') in ('claude_PRIVATE-SA_8', 'claude_PRIVATE-SB_10'):
                            item.pop('id')
                    self.sealed(view)
                for full, summaries in [(False, False), (False, True), (True, False)]:
                    payload, _ = fs_reporter.snapshot(self.store, 'device', {'/example'}, full, summaries)
                    self.sealed(payload)

    def test_declared_but_unexecuted_commands_are_not_dispatch(self):
        for raw in DECLARED[:-1]:
            with self.subTest(raw=raw[:24]):
                self.assertIsNone(monitor.bridge_command(raw))
        items = []
        for i, raw in enumerate(DECLARED):
            items += [run(2+2*i, 'PRIVATE-declared-%d' % i, raw),
                      reply(3+2*i, 'PRIVATE-declared-%d' % i, {'session': 950+i})]
        self.start(*items)
        self.assertEqual(self.calls(), {})
        self.assertEqual(self.edges(), [])
        self.assertEqual(len(self.store.detail('parent_a')['nodes']), 1)
        self.sealed(self.store.detail('parent_a'))
        self.sealed(self.store.data('parent_a'))
        self.sealed(monitor.dashboard(self.store, '@all:'))
        payload, _ = fs_reporter.snapshot(self.store, 'device', {'/example'}, False, False)
        self.sealed(payload)

    def test_declared_spare_and_declared_poll_change_nothing(self):
        # The executed literal is the only request. The spare beside it is never run.
        mixed = ('await tools.exec_command({cmd: "claude -p PRIVATE-TASK"}); '
                 'const spare = "agy --conversation PRIVATE-GHOST -p PRIVATE";')
        self.start(run(2, 'PRIVATE-run', mixed), reply(3, 'PRIVATE-run', {'session': 901}))
        one = '/root/@cli-claude-1'
        self.assertEqual({p: (n['role'], n['state']) for p, n in self.calls().items()},
                         {one: ('cli:claude', '已请求')})
        for i, raw in enumerate((
                'const check = () => tools.write_stdin({session_id: 901, chars: ""});',
                'const source = "await tools.write_stdin({session_id: 901, chars: \'\'})";',
                'await tools.write_stdin({session_id: r.session_id, chars: ""})',
                poll(902))):
            with self.subTest(raw=raw[:24]):
                self.parent(run(4+2*i, 'PRIVATE-ghost-%d' % i, raw),
                            reply(5+2*i, 'PRIVATE-ghost-%d' % i, {'exit': 0}, 'PRIVATE'))
                self.assertEqual(self.states(), {one: '已请求'})
        self.parent(run(20, 'PRIVATE-poll', poll(901)), reply(21, 'PRIVATE-poll', {'exit': 0}, 'PRIVATE'))
        self.assertEqual(self.states(), {one: '已返回'})
        self.assertEqual(self.edges(), [('调用', '/root', one), ('返回', one, '/root')])
        self.sealed(self.store.data('parent_a'))
        self.sealed(monitor.dashboard(self.store, '@all:'))


if __name__ == '__main__':
    unittest.main()
