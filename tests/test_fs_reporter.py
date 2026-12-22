"""Synthetic logs and an in-process transport stub, with no connections."""
from contextlib import redirect_stderr
from io import StringIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import fs_reporter as reporter
import monitor
import fs_sync
import fs_server


def line(kind, **kw):
    top = "session_meta" if kind == 'session_meta' else (
        "event_msg" if kind.startswith('task_') else "response_item")
    return json.dumps(dict(timestamp="2026-01-02T12:00:00.000Z",
                           type=top, payload=dict(type=kind, **kw))) + '\n'


def accepted(config, payload):
    return 200, {"seq": payload['seq']}, ''


class ReporterTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        logs = self.root / "sessions"
        logs.mkdir()
        self.config = dict(device="box", url="http://127.0.0.1:8768", token="fake-token")
        self.log = logs / 'rollout-synthetic.jsonl'
        self.log.write_text(
            line('session_meta', id="HIDDEN", cwd='/HIDDEN') +
            line('task_started', turn_id='a') +
            line('message', role='user', content=[dict(text="HIDDEN title")]) +
            line('function_call', name='HIDDEN tool') +
            line('agent_message', author='/root', recipient='/root/HIDDEN',
                 content=[dict(text='NEW_TASK Payload:HIDDEN message')]) +
            line('token_count', info=dict(last_token_usage=dict(total_tokens=9),
                                          model_context_window=100)))
        (logs / 'rollout-child.jsonl').write_text(
            line('session_meta', id='child', cwd='/HIDDEN', source=dict(subagent=dict(
                thread_spawn=dict(parent_thread_id='HIDDEN', agent_path='/root/HIDDEN',
                                  agent_nickname='HIDDEN')))) +
            line('task_started', turn_id='b', root_turn_id='a'))
        claude = self.root / 'claude/projects/synthetic'
        claude.mkdir(parents=True)
        (claude / 'other.jsonl').write_text(json.dumps(dict(
            type="user", timestamp="2026-01-01T00:00:00Z", cwd="/HIDDEN2",
            message=dict(content="HIDDEN"), sessionId="hidden", uuid="turn1")) + '\n')
        for override in [patch.multiple(monitor, HOME=self.root,
                                        CLAUDE_HOME=self.root / 'claude', RUNTIME='all'),
                         patch.object(reporter, 'config_dir', return_value=self.root),
                         patch.object(fs_sync, 'config_dir', return_value=self.root),
                         patch.object(reporter, 'load_config', return_value=self.config)]:
            override.start()
            self.addCleanup(override.stop)

    @patch.object(reporter, 'exchange', side_effect=accepted)
    def test_share_operations_opt_in(self, exchange):
        fs_sync.write_config('evidence',{reporter.task_id('HIDDEN_a'):dict(cost=2,currency="USD",resources=dict(cpuCount=8))})
        for share in [False,True]:
            self.config['share_operations']=share
            service=reporter.Reporter(self.config)
            service.tick(0)
            payload=exchange.call_args.args[1]
            fs_server.validate(payload)
            self.assertEqual("ops" in payload["rows"][0],share)
            self.assertNotIn('HIDDEN',json.dumps(payload))
        self.config["projects"]=["/HIDDEN"]
        service=reporter.Reporter(self.config)
        service.tick(0)
        self.assertNotIn("resources",exchange.call_args.args[1]["rows"][0]["ops"])

    @patch.object(reporter, 'exchange', side_effect=accepted)
    def test_metadata_sorted_graph_and_heartbeat(self, exchange):
        service = reporter.Reporter(self.config)
        self.assertTrue(service.tick(0))
        first = exchange.call_args.args[1]
        fs_server.validate(first)
        remote = fs_sync.decode({'devices': [dict(first, label='Box', seen=0)]}, 'all')
        self.assertEqual(remote['box'][-1], first['details'])
        self.assertNotIn('HIDDEN', json.dumps(first))
        self.assertEqual([r['runtime'] for r in first['rows']], ['codex', 'claude'])
        self.assertRegex(first['rows'][0]['title'], r'^Codex · 01-02 12:00 · [a-f0-9]{6}$')
        self.assertRegex(first['rows'][1]['title'], r'^Claude · 01-01 00:00 · [a-f0-9]{6}$')
        task = first['details'][reporter.task_id('HIDDEN_a')]
        self.assertEqual(len(task['nodes']), 2)
        edge = next(e for e in task['events'] if e['dst'])
        self.assertEqual(edge['dst'], task['nodes'][1]['path'])
        self.assertEqual(edge['context'], 9)
        self.assertIsNone(service.tick(14))
        self.assertTrue(service.tick(15))
        self.assertEqual(exchange.call_args.args[1]['seq'], 2)
        self.assertEqual(exchange.call_args.args[1]['details'], first['details'])
        self.assertIsNone(service.state['pending'])

    def test_functional_names_use_roles_then_leaf_and_never_echo_raw_names(self):
        nodes = [dict(path=path,role=role,start=str(i),nick="PRIVATE") for i,(path,role) in enumerate([
            ("/root",""),("/root/test","reviewer"),("/root/api","worker"),
            ("/root/api/sidebar",""),("/root/mobileClient",""),("/root/web-2",""),
            ("/root/search_ui","worker"),("/root/unlisted","qa-engineer"),
            ("/root/service",""),("/root/reader","technical-writer")])]
        names=monitor.agent_names(nodes)
        self.assertEqual(names,monitor.agent_names(list(reversed(nodes))))
        self.assertEqual([names[n["path"]] for n in nodes],[
            "主控协调","代码审查","服务端开发","通用执行","移动端开发","前端开发",
            "前端开发 2","测试验证","后台服务","文档编写"])

    @patch.object(reporter, 'exchange', side_effect=accepted)
    def test_local_summaries_and_stable_names(self, exchange):
        with self.log.open("a") as log:
            log.write(line("message",role="assistant",content=[
                dict(text="修复手机布局，路径 /PRIVATE_HOME/conf，发给 person@example.org，授权值 HIDDEN")]))
            log.write(line("function_call",name="PRIVATE_COMMAND",arguments="cat /PRIVATE_HOME/key"))
        self.config["summaries"]=True
        service=reporter.Reporter(self.config)
        self.assertTrue(service.tick(0))
        payload=exchange.call_args.args[1]
        fs_server.validate(payload)
        data=payload['details'][reporter.task_id('HIDDEN_a')]
        names=[n['nick'] for n in data["nodes"]]
        self.assertEqual(names,['主控协调','通用执行'])
        self.assertEqual(len(set(names)),2)
        self.assertIn("摘要 · 修复 · 移动端、界面",[e["text"] for e in data["events"]])
        self.assertEqual({e["text"] for e in data["events"] if e["kind"]=="工具"},{"工具调用 · 已隐藏详情"})
        for value in ["PRIVATE", "HIDDEN", "person@", "手机布局", "授权值"]:
            self.assertNotIn(value,json.dumps(payload,ensure_ascii=False))
        self.assertEqual(reporter.summary("unrecognized secret"), "")
        self.assertEqual(reporter.summary("curl https://example.org/config"), "")
        self.assertTrue(reporter.Reporter(self.config).tick(16))
        self.assertEqual(names,[n["nick"] for n in exchange.call_args.args[1]["details"][reporter.task_id("HIDDEN_a")]["nodes"]])
        with self.assertRaises(ValueError):
            reporter.Reporter(self.config,include_content=True)

    @patch.object(reporter, 'exchange', side_effect=accepted)
    def test_claude_status_placeholders_do_not_become_dialogue(self, exchange):
        with (self.root / 'claude/projects/synthetic/other.jsonl').open('a') as log:
            for role, block in [
                ('assistant', dict(type='tool_use', name='Agent', id='job', input={})),
                ('user', dict(type='tool_result', tool_use_id='job', content='HIDDEN')),
            ]:
                log.write(json.dumps(dict(type=role, timestamp='2026-01-01T00:00:01Z',
                                          message=dict(content=[block]))) + '\n')
        self.config['summaries'] = True
        self.assertTrue(reporter.Reporter(self.config).tick(0))
        payload = exchange.call_args.args[1]
        fs_server.validate(payload)
        task = next(r for r in payload['rows'] if r['runtime'] == 'claude')
        events = payload['details'][task['id']]['events']
        self.assertEqual([(e['kind'], e['text']) for e in events if e['dst']],
                         [('派工', '派工 · 已省略原文'), ('回传', '回传 · 已省略原文')])
        for text in ('子任务失败', '子任务中断'):
            self.assertEqual(reporter.event_summary('回传', text), '回传 · 已省略原文')
        self.assertEqual(reporter.event_summary('派工', '委派子任务检查接口'),
                         '摘要 · 核验 · 多 Agent 协作')
        self.assertEqual(reporter.event_summary('回传', '子任务完成，修复了布局'),
                         '摘要 · 修复 · 多 Agent 协作、界面')

    @patch.object(reporter, 'exchange', side_effect=accepted)
    def test_scope_and_content_require_explicit_opt_in(self, exchange):
        with redirect_stderr(StringIO()):
            self.assertEqual(reporter.main(['--once', '--project', '/HIDDEN',
                                            '--include-content']), 0)
        data = exchange.call_args.args[1]
        self.assertEqual(len(data['rows']), 1)
        self.assertEqual(data['rows'][0]['title'], 'HIDDEN title')
        self.assertNotIn('/HIDDEN', json.dumps(data))
        self.assertIn('HIDDEN message', json.dumps(data))
        self.assertNotIn(self.config['token'], json.dumps(data))
        self.config['projects'] = ['/HIDDEN']
        with self.assertRaises(ValueError):
            reporter.Reporter(self.config, projects=['/HIDDEN2'])
        for invalid in (dict(include_content='false'), dict(projects=[]),
                        dict(projects='*'), dict(projects=['relative'])):
            with self.assertRaises(ValueError):
                reporter.Reporter(dict(self.config, **invalid))

    @patch.object(reporter, 'exchange', side_effect=OSError("offline"))
    def test_queued_restart_private_latest_only_and_conflict(self, exchange):
        service = reporter.Reporter(self.config)
        self.assertFalse(service.tick(0))
        self.assertFalse(service.tick(1))
        self.assertIsNone(service.tick(2))
        self.assertEqual(exchange.call_count, 2)
        with self.log.open('a') as out:
            out.write(line('task_complete'))
        self.assertIsNone(service.tick(2.5))
        self.assertEqual(service.path.stat().st_mode & 0o777, 0o600)
        queued = json.loads(service.path.read_text())['pending']
        self.assertEqual(queued['seq'], 2)
        self.assertNotIn('HIDDEN', service.path.read_text())
        self.assertNotIn(self.config['token'], service.path.read_text())
        self.assertEqual(queued['details'][reporter.task_id('HIDDEN_a')]['nodes'][0]['state'], '完成')
        exchange.side_effect = [(409, dict(seq=7), ''), (200, dict(seq=8), '')]
        restarted = reporter.Reporter(self.config)
        self.assertTrue(restarted.tick(3))
        self.assertEqual(exchange.call_args_list[-2].args[1], queued)
        self.assertEqual(restarted.state['seq'], 8)
        self.assertIsNone(json.loads(restarted.path.read_text())['pending'])

    @patch.object(reporter, 'exchange', side_effect=OSError("offline"))
    def test_scope_reduction_never_replays_cached_content(self, exchange):
        first = reporter.Reporter(self.config, include_content=True)
        self.assertFalse(first.tick(0))
        self.assertIn('HIDDEN title', first.path.read_text())
        exchange.side_effect = accepted
        self.config['projects'] = ['/HIDDEN2']
        second = reporter.Reporter(self.config)
        self.assertTrue(second.tick(1))
        payload = exchange.call_args.args[1]
        self.assertNotIn('HIDDEN', json.dumps(payload))
        self.assertEqual([r['runtime'] for r in payload['rows']], ['claude'])
        self.assertEqual(payload['seq'], 2)
        self.assertNotIn('HIDDEN', first.path.read_text())

    @patch.object(reporter, 'exchange', side_effect=accepted)
    def test_changed_policy_stops_before_send(self, exchange):
        service = reporter.Reporter(self.config)
        self.config['projects'] = ['/HIDDEN2']
        with self.assertRaises(ValueError):
            service.tick(0)
        exchange.assert_not_called()

    def test_quiet_projects_survive_a_busy_runtime(self):
        with self.log.open('a') as out:
            for n in range(30):
                out.write(line('task_started', turn_id=str(n)))
                out.write(line('task_complete', turn_id=str(n)))
        store = reporter.monitor.Store()
        store.scan()
        payload, omitted = reporter.snapshot(store, 'box', None, False)
        self.assertIn('claude', {r['runtime'] for r in payload['rows']})
        self.assertIn('codex', {r['runtime'] for r in payload['rows']})
        self.assertNotIn('HIDDEN', json.dumps(payload))
        self.assertLessEqual(len(reporter.encoded(payload)), reporter.MAX_BYTES)
        self.assertEqual(len(payload['rows']) + omitted, len(store.rows))
        fs_server.validate(dict(payload,seq=1))

    @patch.object(reporter, 'exchange', side_effect=accepted)
    def test_limits(self, exchange):
        with self.log.open('a') as out:
            for n in range(25):
                out.write(line('task_started', turn_id=str(n)))
                out.write(line('function_call', name='A' * 400) * 310)
        service = reporter.Reporter(self.config, include_content=True)
        self.assertTrue(service.tick(0))
        payload = exchange.call_args.args[1]
        fs_server.validate(payload)
        self.assertLessEqual(len(reporter.encoded(payload)), reporter.MAX_BYTES)
        self.assertLessEqual(len(payload['rows']), reporter.MAX_ROWS)
        self.assertGreater(service.state['omitted'], 0)
        self.assertTrue(any(r['truncated'] for r in payload['rows']))
        for task in payload['details'].values():
            self.assertLessEqual(len(task['events']), reporter.MAX_EVENTS)
