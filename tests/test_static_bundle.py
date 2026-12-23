"""Static Promise.all bundles. Synthetic wrapper text only. Nothing is evaluated or run."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from test_tool_links import event, stamp
import monitor

CLAUDE = 'claude --session-id child -p PRIVATE'
AGY = 'agy --conversation talk --mode plan --effort high --print-timeout 90s -p PRIVATE'
PLAIN = ('claude -p PRIVATE', 'agy -p PRIVATE')
HEAD = 'Script completed\nWall time 1.1 seconds\nOutput:\n'


def item(cmd):
    return 'tools.exec_command({cmd:%s})' % json.dumps(cmd)


def wrap(body, tail=''):
    return 'text(await Promise.all([%s]))%s' % (body, tail)


def bundle(*commands):
    return wrap(','.join(map(item, commands)))


def launch(i, key, code):
    return event(i, 'custom_tool_call', name='exec', call_id=key, input=code)


def reply(i, key, *texts, head=HEAD):
    return event(i, 'custom_tool_call_output', call_id=key,
                 output=[{'text': head}, *({'text': t} for t in texts)])


def record(**fields):
    return dict(wall_time_seconds=1.0, output='PRIVATE', **fields)


class StaticBundleTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for ctx in (patch.multiple(monitor, HOME=self.root, CLAUDE_HOME=self.root, RUNTIME='all'),
                    patch.dict(os.environ, dict(RELAYCOMB_CONFIG_DIR=temp.name, DSH_HOME=temp.name))):
            ctx.start()
            self.addCleanup(ctx.stop)
        self.store = monitor.Store()
        self.log = self.root/'sessions'/'rollout-test.jsonl'
        self.add(self.log, event(0, 'session_meta', id='root', cwd='/example'),
                 event(1, 'task_started', turn_id='a'))

    def add(self, path, *items):
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('a') as dest:
            for entry in items:
                dest.write(json.dumps(entry)+'\n')
        self.store.scan()

    def calls(self):
        return [n for n in self.store.detail('root_a')['nodes'] if n['role'].startswith('cli')]

    def states(self):
        return [n['state'] for n in self.calls()]

    def test_ordered_records_then_separate_poll(self):
        self.add(self.log, launch(2, 'both', bundle(CLAUDE, AGY)))
        self.add(self.root/'projects'/'example'/'child.jsonl',
                 dict(timestamp=stamp(4), type='user', uuid='c', cwd='/example', sessionId='child',
                      message={'content': 'PRIVATE'}),
                 dict(timestamp=stamp(5), type='assistant', cwd='/example', sessionId='child',
                      message={'content': 'PRIVATE', 'stop_reason': 'end_turn'}))
        self.assertEqual([(n['role'], n['state']) for n in self.calls()],
                         [('cli-linked:claude', '已请求'), ('cli:antigravity', '已请求')])
        requests = self.store.groups['root_a'][0][1]['cli']
        self.assertEqual([(c['session'], c['mode']) for c in requests],
                         [('child', 'new'), ('talk', 'resume')])
        # Position decides. The first job is still running, the second has exited.
        self.add(self.log, reply(6, 'both', json.dumps([record(session_id=11), record(exit_code=0)])))
        self.assertEqual(self.states(), ['已请求', '已返回'])
        self.add(self.log, launch(7, 'poll', 'text(await tools.write_stdin({session_id:11,chars:""}))'),
                 reply(8, 'poll', json.dumps(record(exit_code=0))))
        self.assertEqual([(n['role'], n['state']) for n in self.calls()],
                         [('cli-linked:claude', '已返回'), ('cli:antigravity', '已返回')])
        detail = self.store.detail('root_a')
        first, second = [n['path'] for n in self.calls()]
        self.assertEqual([(e['kind'], e['src'], e['dst']) for e in detail['events'] if e['dst']],
                         [('调用', '/root', first), ('调用', '/root', second),
                          ('返回', second, '/root'), ('返回', first, '/root')])
        self.assertIn(' + '.join(monitor.CLI_NAMES[t] for t in ('claude', 'antigravity')),
                      [e['text'] for e in detail['events'] if e['kind'] == '工具'])
        self.assertNotIn('PRIVATE', json.dumps(detail))

    def test_unfinished_script_waits_and_exit_codes_stay_in_position(self):
        done = json.dumps([record(exit_code=0), record(exit_code=0)])
        self.add(self.log, launch(2, 'both', bundle(*PLAIN)), reply(3, 'both', done, head='PRIVATE'))
        self.assertEqual(self.states(), ['已请求', '已请求'])
        self.add(self.log, reply(4, 'both', json.dumps([record(exit_code=2), record(exit_code=130)])))
        self.assertEqual(self.states(), ['失败', '中断'])

    def test_unpaired_or_conflicting_results_never_return(self):
        ok = record(exit_code=0)
        both = json.dumps([ok, ok])
        bad = [json.dumps([ok]), json.dumps([ok, ok, ok]), json.dumps({'0': ok, '1': ok}),
               json.dumps([[ok, ok]]), json.dumps([ok, 'done']), json.dumps([ok, None]),
               json.dumps([ok, record(exit_code=0, session_id=5)]),
               json.dumps([ok, record(exit_code=True)]), json.dumps([ok, record(session_id='5')]),
               json.dumps([ok, record()]), json.dumps([ok, dict(exit=0)]),
               json.dumps([ok, dict(exit_code=0)]),
               '[%s,{"wall_time_seconds":1,"output":"","exit_code":0,"exit_code":1}]' % json.dumps(ok),
               'Results: '+both, both+'\nPRIVATE', 'PRIVATE',
               # Two jobs cannot share one shell number.
               json.dumps([record(session_id=7), record(session_id=7)])]
        for i, text in enumerate(bad):
            self.add(self.log, launch(2, 'b%d' % i, bundle(*PLAIN)), reply(3, 'b%d' % i, text))
        self.add(self.log, launch(2, 'extra', bundle(*PLAIN)), reply(3, 'extra', both, 'PRIVATE'),
                 launch(2, 'split', bundle(*PLAIN)), reply(3, 'split', json.dumps(ok), json.dumps(ok)),
                 launch(2, 'none', bundle(*PLAIN)), reply(3, 'none'),
                 # A reused request ID cannot say which bundle answered.
                 launch(2, 'twice', bundle(*PLAIN)), launch(2, 'twice', bundle(*PLAIN)),
                 reply(3, 'twice', both))
        nodes = self.calls()
        self.assertEqual(len(nodes), 2*(len(bad)+5))
        self.assertEqual({(n['state'], n['trace']) for n in nodes}, {('已请求', 'conflict')})
        detail = self.store.detail('root_a')
        self.assertEqual({e['kind'] for e in detail['events'] if e['dst']}, {'调用'})
        self.assertNotIn('PRIVATE', json.dumps(detail))
        # The duplicated shell number stays unusable for a later poll.
        self.add(self.log, launch(4, 'poll', 'text(await tools.write_stdin({session_id:7,chars:""}))'),
                 reply(5, 'poll', json.dumps(ok)))
        self.assertEqual(set(self.states()), {'已请求'})

    def test_only_the_whole_literal_form_is_read(self):
        a, b = map(item, PLAIN)
        expected = (monitor.BUNDLE, [{'cmd': PLAIN[0]}, {'cmd': PLAIN[1]}])
        for raw in (wrap(a+','+b), wrap(a+', '+b, ';'),
                    'text( await Promise.all( [\n  %s ,\n  %s\n] ) )' % (a, b),
                    '// @exec\n'+wrap(a+','+b)):
            with self.subTest(raw=raw):
                self.assertEqual(monitor.bridge_command(raw), expected)
        timed = monitor.bridge_command(wrap(
            a+',tools.exec_command({cmd:"agy -p PRIVATE",yield_time_ms:1000,workdir:"/example"})'))
        self.assertEqual(timed[1][1], {'cmd': 'agy -p PRIVATE', 'workdir': '/example'})
        rejected = [
            wrap(a), wrap(','.join([a]*9)), wrap(a+','+b+','), wrap(''),
            wrap(a+',tools.exec_command({cmd:cmd})'),
            wrap(a+',tools.exec_command({cmd:"agy -p "+task})'),
            wrap(a+',tools.exec_command({cmd:`agy -p ${task}`})'),
            wrap(a+',tools.exec_command({cmd:"agy -p PRIVATE",workdir:dir})'),
            wrap(a+',tools.exec_command({cmd:"agy -p PRIVATE",workdir:`${dir}`})'),
            wrap(a+',tools.exec_command({cmd:"agy -p PRIVATE",opts:{a:1}})'),
            wrap(a+',tools.exec_command({cmd:"agy -p PRIVATE",...rest})'),
            wrap(a+',tools.exec_command({cmd:"agy -p PRIVATE",cmd:"date"})'),
            wrap(a+',tools.exec_command({yield_time_ms:1000})'),
            wrap(a+',tools.exec_command(job)'),
            wrap(a+',tools.write_stdin({session_id:1,chars:""})'),
            wrap(a+','+b+'.then(r=>r)'), wrap(a+',run('+b+')'), wrap(a+',('+b+')'),
            wrap(a+',await '+b), wrap('...jobs'), wrap(a+',...jobs'),
            wrap(a+','+b, ';await tools.exec_command({cmd:"date"})'),
            wrap(a+','+b, '\nconsole.log(1)'), wrap(a+','+b, '.length'),
            'const r='+wrap(a+','+b), 'if (false) '+wrap(a+','+b), '// '+wrap(a+','+b),
            '// @exec\n// '+wrap(a+','+b),
            'text(await Promise.all(jobs.map(j=>tools.exec_command({cmd:j}))))',
            'text(await Promise.race([%s,%s]))' % (a, b),
            'text(await Promise.all([%s,%s]),extra)' % (a, b),
            'text(await Promise.all([%s],[%s]))' % (a, b),
        ]
        for raw in rejected:
            with self.subTest(raw=raw):
                self.assertIsNone(monitor.bridge_command(raw))
        # A prompt may mention the wrapper. The direct form still reads one literal.
        quoted = 'text(await tools.exec_command({cmd:"claude -p \'Promise.all([\'"}))'
        self.assertEqual(monitor.bridge_command(quoted)[0], 'exec_command')

    def test_every_member_must_be_a_cli_request(self):
        self.add(self.log, launch(2, 'mixed', bundle(PLAIN[0], 'date')),
                 launch(3, 'help', bundle('claude --version', PLAIN[1])),
                 launch(4, 'echo', bundle('echo "claude -p PRIVATE"', PLAIN[1])),
                 reply(5, 'mixed', json.dumps([record(exit_code=0), record(exit_code=0)])))
        self.assertEqual(self.calls(), [])
        self.assertNotIn('PRIVATE', json.dumps(self.store.detail('root_a')))

    def test_agy_conversation_and_value_options(self):
        call = monitor.cli_invocation(AGY)
        self.assertEqual((call['tool'], call['session'], call['mode'], call['blocked']),
                         ('antigravity', 'talk', 'resume', ''))
        call = monitor.cli_invocation('agy --mode plan --sandbox --print-timeout 90s '
                                      '--output-format stream-json --conversation=talk -p PRIVATE')
        self.assertEqual((call['session'], call['mode'], call['structured']), ('talk', 'resume', True))
        # A prompt that looks like an option is a value, never a session reference.
        call = monitor.cli_invocation('agy --mode plan --print-timeout 90s -p "--conversation other"')
        self.assertEqual((call['tool'], call['session'], call['blocked']), ('antigravity', '', ''))
        call = monitor.cli_invocation('agy --conversation talk --conversation-id other -p PRIVATE')
        self.assertEqual((call['session'], call['blocked']), ('', 'conflict'))
        # Other tools keep their own option tables.
        self.assertEqual(monitor.session_options('claude', ['--mode', 'plan', '--session-id', 'child'])[0], '')
        self.assertEqual(monitor.session_options('claude', ['--conversation', 'talk', '-p', 'PRIVATE'])[0], '')


if __name__ == '__main__':
    unittest.main()
