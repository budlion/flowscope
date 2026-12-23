"""Synthetic fixtures only. No developer sessions are read."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
import monitor


def line(kind, **data):
    top = {"session_meta": "session_meta", "task_started": "event_msg",
           "task_complete": "event_msg", "token_count": "event_msg"}
    return json.dumps(dict(timestamp="2026-01-01T00:00:00.000Z",
                           type=top.get(kind, "response_item"),
                           payload=dict(type=kind, **data))) + "\n"


class CollectorTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
        sessions = home / "sessions"
        sessions.mkdir()
        override = patch.object(monitor, "HOME", home)
        override.start()
        self.addCleanup(override.stop)
        scope = patch.multiple(monitor, CLAUDE_HOME=home/"claude", RUNTIME="all")
        scope.start()
        self.addCleanup(scope.stop)
        self.log = sessions / "rollout-root.jsonl"
        self.log.write_text(line("session_meta", id="root", cwd="/example") +
                            line("task_started", turn_id="a"))
        self.store = monitor.Store()
        self.store.scan()

    def test_all_projects_keep_alerts_without_loading_more_clusters(self):
        for i in range(5):
            for j in range(6):
                name = f"project{i}"
                source = {} if not j else dict(subagent=dict(thread_spawn=dict(
                    parent_thread_id=name,agent_path="/root/a"+str(j))))
                key = name+(str(j) if j else "")
                self.log.with_name("rollout-"+key+".jsonl").write_text(
                    line("session_meta",id=key,cwd="/"+name,source=source)+
                    line("task_started",turn_id="t",root_turn_id="t")+
                    (line("task_failed") if j==5 else ""))
        self.store.scan()
        overview=json.loads(monitor.dashboard(self.store,"@all:"))
        self.assertEqual(len(overview["clusters"]),4)
        affected={r["id"] for r in overview["rows"] if r.get("signals")=={"失败":["/root/a5"]}}
        self.assertEqual(len(affected),5)
        missing=next(iter(affected-{c["id"] for c in overview["clusters"]}))
        self.assertIn(missing,{c["id"] for c in json.loads(monitor.dashboard(self.store,"@all:"+missing))["clusters"]})

    def test_parallel_approvals_wait_for_exact_call_even_after_truncation(self):
        import fs_reporter,fs_push,fs_server
        def reply(key):
            answer=json.dumps([dict(questionItemId=json.dumps(["request_user_input_async",key,0]))])
            return line("message",role="user",content=[dict(text="<send_user_message_question_reply>"+answer+"</send_user_message_question_reply>")])
        self.append("".join(line("function_call",call_id=key,name="request_user_input_async")
                            for key in ("private-a","private-b"))+reply("private-b")*2+reply("different")+
                    line("function_call",name="read")*305)
        def check(expected):
            packet,_=fs_reporter.snapshot(self.store,"demo",None,False)
            packet["seq"]=1
            fs_server.validate(packet)
            self.assertNotIn("private-",json.dumps(packet))
            self.assertEqual(list(map(bool,fs_push._issues(packet).values())),[expected])
            self.assertEqual(bool(self.store.rows[0].get("signals")),expected)
        check(True)
        self.append(reply("private-a"))
        check(False)
        self.append(line("function_call",name="functions.request_user_input",call_id="sync"))
        check(True)
        self.append(line("function_call_output",call_id="sync",output="private-details"))
        check(False)

    def test_nested_threads_without_paths(self):
        for uid, parent in [('leaf','branch'),('branch','root')]:
            source = dict(subagent=dict(thread_spawn=dict(parent_thread_id=parent)))
            self.log.with_name("rollout-"+uid+".jsonl").write_text(
                line("session_meta", id=uid, source=source) +
                line("task_started", turn_id=uid, root_turn_id="a"))
        self.store.scan()
        detail = self.store.detail("root_a")
        self.assertIn("/root/branch/leaf", [n["path"] for n in detail["nodes"]])
        self.assertIn("/root/branch/leaf", [e["src"] for e in detail["events"]])

    def append(self, text):
        with self.log.open("a") as out:
            out.write(text)
        self.store.scan()

    def test_snapshot_budget_and_rotation(self):
        self.append(line("task_started", turn_id="b"))
        a, b = (self.store.data("root_"+turn) for turn in "ab")
        self.store.cache.clear()
        self.store.CACHE_BYTES = max(len(a),len(b))
        self.assertEqual(self.store.data("root_a"), a)
        self.assertEqual(self.store.data("root_b"), b)
        self.assertEqual(list(self.store.cache), ["root_b"])
        self.store.CACHE_BYTES = 1
        self.assertEqual(self.store.data("root_a"), a)
        self.assertNotIn("root_a", self.store.cache)
        self.log.write_text("")
        self.store.scan()
        self.assertFalse(self.store.cache)
        self.assertFalse(self.store.rows)

    def test_title_lifetime(self):
        import weakref
        idx = self.store.index.path
        idx.write_text(json.dumps(dict(id="root",thread_name="test label"))+"\n")
        self.store.scan()
        self.assertEqual(self.store.rows[0]["project"],"test label")
        idx.write_text("")
        self.store.scan()
        self.assertEqual(self.store.rows[0]["project"],"example")
        self.assertFalse(self.store.index.names)
        ref = weakref.ref(self.store)
        del self.store
        self.assertIsNone(ref())

    def test_partial_line_and_cache(self):
        before = self.store.data("root_a")
        self.append(line("task_complete").rstrip())
        self.assertEqual(before, self.store.data("root_a"))
        self.append("\n")
        self.assertEqual(self.store.detail("root_a")["nodes"][0]["state"], "完成")

    def test_task_boundaries_and_encryption(self):
        self.append(line("task_complete") + line("task_started", turn_id="b"))
        source = dict(subagent=dict(thread_spawn=dict(
            parent_thread_id="root", agent_path="/root/review",agent_role="reviewer")))
        child = self.log.with_name("rollout-child.jsonl")
        child.write_text(line("session_meta", id="c", cwd="/example", source=source) +
                         line("task_started", turn_id="x", root_turn_id="a") +
                         line("agent_message", author="/root", recipient="/root/review",
                              content=[dict(type="input_text", text="Message Type: NEW_TASK\nPayload:"),
                                       dict(type="encrypted_content", encrypted_content="PRIVATE_TEST")]))
        self.store.scan()
        self.assertEqual(len(self.store.detail("root_a")["nodes"]), 2)
        self.assertEqual(len(self.store.detail("root_b")["nodes"]), 1)
        self.assertEqual(self.store.detail("root_a")["nodes"][1]["role"],"reviewer")
        event = self.store.detail("root_a")["events"][-1]
        self.assertEqual((event["kind"], event["dst"]), ("派工", "/root/review"))
        self.assertIn("已加密", event["text"])
        self.assertNotIn(b"PRIVATE_TEST", self.store.data("root_a"))

    def test_mcp_default_and_read_only(self):
        result = monitor.mcp(dict(id=1, method="tools/call", params=dict(name="show_flow")), self.store)
        self.assertEqual(result["result"]["_meta"]["task_id"], "root_a")
        self.assertTrue(all(t["annotations"]["readOnlyHint"] for t in monitor.TOOLS))
        self.assertIn("await embedded(key)", monitor.widget())
        self.assertNotIn("/*BOOT*/startLocal()", monitor.widget())

    def test_untrusted_text_and_skipped_items(self):
        self.append("invalid\n" + line("reasoning", text="PRIVATE_TEST") +
                    line("function_call_output", output="PRIVATE_TEST") +
                    line("function_call", name="exec", arguments="PRIVATE_TEST"))
        self.assertNotIn(b"PRIVATE_TEST", self.store.data("root_a"))
        self.assertNotIn("example_123", monitor.clip("Bearer example_123"))

    def test_fast_paths_preserve_encoding_and_redaction(self):
        sample = '{"label":"校验"}'
        for encoding in ('utf-8','utf-8-sig','utf-16','utf-32'):
            self.assertEqual(monitor.read(sample.encode(encoding)), {"label":"校验"})
        self.assertEqual(monitor.read(b'{"label":"\xff"}'), {})
        self.assertEqual(monitor.clip("工具Read"), "工具Read")
        self.assertEqual(monitor.clip("gAAAAA123456789"), "正文已加密")
        self.assertEqual(len(monitor.clip("a"*1700)), 1600)
        for prefix in ("Bearer ", "sk-", "ghp_", "Password:", "token=", "api_key = "):
            self.assertEqual(monitor.clip(prefix+"example123"), prefix+"••••")

    def test_ssh_alias(self):
        self.assertIn("-oStrictHostKeyChecking=yes", monitor.ssh("example", "--pipe"))
        with self.assertRaises(ValueError):
            monitor.ssh("-invalid", "--pipe")

    def test_overview_namespace_and_limits(self):
        for i in range(5):
            self.append(line("task_started",turn_id=str(i))+line("function_call",name="Read")*124)
        data=json.loads(monitor.dashboard(self.store,"@all:root_a"))
        self.assertEqual(len(data["clusters"]),4)
        self.assertEqual(data["clusters"][0]["id"],"root_a")
        self.assertEqual(len({n["path"] for n in data["nodes"]}),4)
        self.assertTrue(all(n["path"].startswith(n["cluster"]+"/root") for n in data["nodes"]))
        self.assertLessEqual(len(data["events"]),480)
        self.assertTrue(any(c["partial"] for c in data["clusters"]))
        self.assertEqual(len(self.store.detail("root_4")["events"]),125)

    def test_bundles_in_sync(self):
        for file in ("index.html", "monitor.py", "bridge.js", "fs_sync.py", "fs_harness.py", "fs_extra.py", "fs_usage.py", "fs_ops.py", "fs_engineering.py", "fs_history.py"):
            self.assertEqual((ROOT / "src" / file).read_bytes(),
                             (ROOT / "plugins/relaycomb" / file).read_bytes())

    def test_generic_filter(self):
        def task(project):
            req = dict(id=1, method="tools/call",
                       params=dict(name="show_flow", arguments=dict(project=project)))
            return monitor.mcp(req, self.store)["result"]["_meta"]["task_id"]
        self.assertEqual(task("EXAMPLE"), "root_a")
        self.assertEqual(task("missing"), "")

    def test_theme_and_plugin_bootstrap(self):
        html = monitor.widget()
        self.assertIn("drawCell", html)
        self.assertIn("prefers-reduced-motion", html)
        self.assertIn("ui/initialize", html)
        self.assertNotIn("/*BOOT*/", html)
        self.assertNotIn("/*READ*/", html)

    def claude(self, name, *items):
        f = monitor.CLAUDE_HOME / "projects" / "sample" / name
        f.parent.mkdir(exist_ok=True, parents=True)
        with f.open('a') as out:
            for item in items:
                out.write(json.dumps(dict(timestamp="2026-01-02T00:00:00Z",
                                          sessionId="example", cwd="/sample", **item))+"\n")
        self.store.scan()
        return f

    def test_parallel_agent_metadata_and_return(self):
        self.claude("example.jsonl",
                    dict(type="user", uuid="turn1", message=dict(content="Search example")),
                    dict(type="assistant", message=dict(content=[
                        dict(type="thinking", thinking="HIDDEN"),
                        dict(type="tool_use", name="Agent", id="call1",
                             input=dict(description="Check", prompt="HIDDEN",subagent_type="explorer"))])))
        child = self.claude("example/subagents/agent-a.jsonl",
                            dict(type="user", message=dict(content="HIDDEN")),
                            dict(type="assistant", message=dict(content=[
                                dict(type="tool_use", name="Read", input=dict(file_path="HIDDEN"))])))
        child.with_suffix(".meta.json").write_text(json.dumps(dict(toolUseId="call1")))
        self.store.scan()
        uid = "claude_example_turn1"
        data = self.store.detail(uid)
        self.assertEqual(len(data["nodes"]), 2)
        self.assertEqual(data["nodes"][1]["tools"], 1)
        self.assertEqual(data["nodes"][1]["role"], "explorer")
        self.assertFalse(any(e["kind"]=="回传" for e in data["events"]))
        self.claude("example.jsonl",
                    dict(type="user", message=dict(content=[
                        dict(type="tool_result", tool_use_id="call1", content="HIDDEN")]),
                         toolUseResult=dict(status="async_launched", agentId="a")),
                    dict(type="user", uuid="turn2", message=dict(content="New request")),
                    dict(type="user", message=dict(content="<task-notification><tool-use-id>call1</tool-use-id><status>completed</status></task-notification>")))
        self.assertEqual(self.store.detail(uid)["nodes"][1]["state"], "完成")
        self.assertEqual(sum(e["kind"]=="回传" for e in self.store.detail(uid)["events"]), 1)
        self.assertEqual(len(self.store.detail("claude_example_turn2")["nodes"]), 1)
        self.assertNotIn(b"HIDDEN", self.store.data(uid))

    def test_claude_assignments_survive_long_local_and_shared_overviews(self):
        import fs_reporter, fs_server
        from fs_hosted import Snapshot
        jobs = [
            dict(name="PRIVATE-鸢尾", description="检查登录接口 PRIVATE"),
            dict(description="编写回归测试"),
            dict(description="优化页面动效"),
            dict(), dict(), dict(), dict(),
        ]
        self.claude("example.jsonl",
                    dict(type="user", uuid="q", message=dict(content="PRIVATE 文档")),
                    dict(type="assistant", message=dict(content=[
                        dict(type="tool_use", name="Agent", id=str(i),
                             input=dict(subagent_type="general-purpose", prompt="PRIVATE", **job))
                        for i,job in enumerate(jobs)])))
        uid = "claude_example_q"
        initial = self.store.detail(uid)["nodes"]
        self.assertEqual(initial[1]["nick"], "PRIVATE-鸢尾")
        self.assertEqual([n["nick"] for n in initial[2:4]], ["测试验证","交互设计"])
        for i,meta in enumerate([
            dict(description="整理上架文档"), dict(agentType="security-reviewer"),
            dict(agentName="PRIVATE-Oak", description="优化数据库"),
        ],3):
            child = self.claude(f"example/subagents/agent-{i}.jsonl",
                dict(type="assistant",message=dict(content=[
                    dict(type="text",text="更新配置 PRIVATE"),
                    dict(type="tool_use", id="shell",name="Bash",input=dict(command="PRIVATE"))])))
            child.with_suffix(".meta.json").write_text(json.dumps(dict(toolUseId=str(i), **meta)))
        self.claude("example.jsonl",dict(type="assistant",message=dict(content=[
            dict(type="tool_use", name="Read", input={}) for _ in range(410)])))
        nodes = self.store.detail(uid)["nodes"]
        self.assertEqual([n["path"] for n in initial], [n["path"] for n in nodes])
        self.assertEqual([n["nick"] for n in nodes[4:7]], ["文档编写","安全审查","PRIVATE-Oak"])
        self.assertEqual(nodes[7]["nick"],"通用执行")
        local = json.loads(monitor.dashboard(self.store,"@all:"+uid))
        self.assertIn("整理上架文档", [e["text"] for e in local["events"] if e["kind"]=="派工"])
        for summaries in (False, True):
            report,_ = fs_reporter.snapshot(self.store,"test",None,False,summaries)
            fs_server.validate(dict(report, seq=1))
            self.assertNotIn("PRIVATE", json.dumps(report))
            detail = report["details"][fs_reporter.task_id(uid)]
            self.assertEqual([n["nick"] for n in detail["nodes"]], [
                "主控协调","服务端开发","测试验证","交互设计","文档编写","安全审查","数据存储","通用执行"])
            remote = Snapshot({"test":("Device",1,1,report["rows"],report["details"])},set(),1)
            board = json.loads(monitor.dashboard(remote,"@all:"))
            cluster = next(n["cluster"] for n in board["nodes"] if n["nick"]=="数据存储")
            events = [e for e in board["events"] if e["cluster"]==cluster]
            self.assertEqual(len(events),120)
            self.assertEqual(events[-1]["kind"],"工具")
            self.assertEqual(len({e["dst"] for e in events if e["kind"]=="派工"}),7)
            if summaries:
                self.assertIn("摘要 · 文档", [e["text"] for e in events])
                self.assertIn("摘要 · 更新 · 配置", [e["text"] for e in events])
            else:
                self.assertEqual({e["text"] for e in events},{"正文未同步"})

    def test_claude_async_names_and_private_fallbacks(self):
        import fs_reporter
        self.claude("example.jsonl",
                    dict(type="user",uuid="q",message=dict(content="Hello")),
                    dict(type="assistant",message=dict(content=[
                        dict(type="tool_use",name="Task",id=str(i),input=args)
                        for i,args in enumerate([{},dict(subagent_type="PRIVATE-Quartz"),{}])])),
                    dict(type="user",message=dict(content=[dict(type="tool_result",tool_use_id="0")]),
                         toolUseResult=dict(status="async_launched",agentId="abc",
                                            agentName="PRIVATE-Sky",agentType="explorer")))
        child = self.claude("example/subagents/agent-xyz.jsonl",
                            dict(type="agent-name",agentName="PRIVATE-Sea"),
                            dict(type="assistant",message=dict(content="正在检查页面")))
        child.with_suffix(".meta.json").write_text(json.dumps(dict(toolUseId="2",agentType="reviewer")))
        self.store.scan()
        uid = "claude_example_q"
        data = self.store.detail(uid)
        self.assertEqual([n["nick"] for n in data["nodes"][1:]],
                         ["PRIVATE-Sky","PRIVATE-Quartz","PRIVATE-Sea"])
        self.assertEqual(data["nodes"][1]["state"],"运行中")
        report,_ = fs_reporter.snapshot(self.store,"test",None,False,True)
        shared = report["details"][fs_reporter.task_id(uid)]
        self.assertNotIn("PRIVATE", json.dumps(report))
        self.assertEqual([n["nick"] for n in shared["nodes"][1:]],["代码探索","通用执行","代码审查"])

    def test_sync_task_and_runtime_filter(self):
        self.claude("example.jsonl", dict(type="user", uuid="q", message=dict(content="hello")),
                    dict(type="assistant", message=dict(content=[
                        dict(type="tool_use", name="Task", id="id1", input={})])),
                    dict(type="user", message=dict(content=[
                        dict(type="tool_result", tool_use_id="id1")]),
                         toolUseResult=dict(status="completed", agentId="a")))
        req = dict(id=2,method="tools/call",params=dict(name="list_flows",arguments=dict(runtime="claude")))
        result = monitor.mcp(req, self.store)["result"]
        rows = json.loads(result["content"][0]["text"])
        self.assertEqual([(r["runtime"],r["count"]) for r in rows], [("claude",2)])
        with patch.object(monitor,"RUNTIME","codex"):
            isolated=monitor.Store()
            isolated.scan()
            self.assertEqual([r["runtime"] for r in isolated.rows],["codex"])

    def test_claude_partial_and_truncate(self):
        f = self.claude("example.jsonl",dict(type="user", uuid="q", message=dict(content="one")))
        with f.open("a") as out:
            out.write('{"type":"assistant"')
        self.store.scan()
        self.assertEqual(self.store.detail("claude_example_q")["nodes"][0]["state"],"运行中")
        with f.open("a") as out:
            out.write(',"timestamp":"2026-01-02T01:00:00Z","message":{"stop_reason":"end_turn"}}\n')
        self.store.scan()
        self.assertEqual(self.store.detail("claude_example_q")["nodes"][0]["state"],"完成")
        f.write_text("")
        self.store.scan()
        self.assertFalse(self.store.detail("claude_example_q")["nodes"])
