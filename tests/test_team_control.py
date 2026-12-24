"""Integration coverage using disposable Git roots, local host ports and synthetic calls."""

from http.client import HTTPConnection
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_team_agents import git
from fs_team import Host, Store, serve
from fs_team_intent import draft, parse
from fs_team_skills import suggest


class ControlTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name) / "source"
        root.mkdir()
        git(root, "init", "-q", "--template=")
        git(root, "commit", "--allow-empty", "-qm", "Base")
        self.store = Store(root, root.parent / "private")
        self.addCleanup(self.store.db.close)
        self.model = Mock()
        self.model.bins = dict(claude=True, agy=True)
        self.host = Host(self.store, self.model)
        self.host.preview = "project"
        self.addCleanup(self.host.close)

    def call(self, op, **kw):
        return self.host.command(dict(op=op, request=uuid.uuid4().hex, **kw))

    def text(self, text, **kw):
        return self.call("intent", text=text, **kw)

    def test_dictated_brief_does_not_reverse_a_negative(self):
        roles = {"ui": "界面开发", "design": "设计师"}
        for text in (
            "创建需求，支持深色模式，先不要开始执行",
            "新建任务，做登录，暂不自动执行",
            "优化用户界面",
        ):
            result = parse(text, roles)
            self.assertEqual(result["action"], "create")
            self.assertFalse(result["auto"])
        self.assertTrue(parse("创建需求，支持深色模式并开始执行", roles)["auto"])
        self.assertEqual(parse("＠Apple 设计师 请初始化项目", roles)["action"], "ask")

    def test_preflight_no_network_or_writes(self):
        with patch("fs_team_github._api", side_effect=AssertionError):
            report = self.call("initialize")
            self.assertEqual(14, len(report["skills"]))
            self.assertEqual("", report["repo"])
            self.assertEqual([], self.store.view()["tasks"])
            self.assertEqual("blocked", report["checks"][-1]["status"])
        with self.assertRaises(ValueError):
            self.call("actionsEnable", token="never-granted")
        self.host.preview = "sample"
        self.assertFalse(self.call("initialize")["git"])
        with self.assertRaises(ValueError):
            self.call("actionsCheck")
        self.model.call.assert_not_called()

    def test_command_previews_are_inert_and_assignment_is_atomic(self):
        plan = self.text("创建需求，支持深色模式并开始执行")
        self.assertEqual(plan["body"], dict(op="create", goal="支持深色模式", flow=1, auto=True))
        self.assertFalse(self.store.view()["tasks"])
        first = self.call("create", goal="新功能", flow=1)["id"]
        body = self.text("给界面开发配置 iOS 开发者，用 Claude 和 Antigravity 并行", id=first)["body"]
        self.assertEqual(body["skill"], "ios")
        self.assertEqual(body["step"], "ui")
        self.assertEqual(body["tools"], ["claude", "agy"])
        with self.assertRaises(ValueError):
            self.call(**dict(body, tools=["other"]))
        self.assertNotIn("skill", self.store.get(first)["templates"]["ui"])
        self.call(**body)
        self.assertEqual("ios", self.store.get(first)["templates"]["ui"]["skill"])
        self.assertNotIn("skill", self.store.view()["templates"]["ui"])
        with self.assertRaises(ValueError):
            self.call(**body)
        self.assertEqual("qa", self.text("查看测试进度")["step"])
        self.assertEqual("role", self.text("在发布前加一位安全审查员，负责检查依赖")["action"])
        self.assertEqual("init", self.text("初始化项目")["action"])
        self.assertEqual("ask", self.text("不要发布")["action"])
        self.assertFalse(self.text("暂停自动执行", id=first)["body"]["auto"])
        self.assertFalse(draft(self.store, {"text": "创建需求，登录并启动执行"}, False)["body"]["auto"])

    def test_project_and_template_precedence(self):
        for platform, key, design in [
            ("iOS", "ios", "apple"),
            ("Mac", "macos", "apple"),
            ("安卓", "android", "material"),
            ("Windows", "windows", "fluent"),
        ]:
            key_id = self.call("create", goal=platform + " 页面", flow=1)["id"]
            tpl = self.store.get(key_id)["templates"]
            self.assertEqual(key, tpl["ui"]["skill"])
            self.assertEqual(design, tpl["design"]["skill"])
        p = self.text("设计师改为微软设计师")
        self.call(**p["body"])
        item = self.call("create", goal="iOS 界面", flow=1)["id"]
        self.assertEqual("fluent", self.store.get(item)["templates"]["design"]["skill"])
        for label, key in [("苹果设计师", "apple"), ("Google 设计师", "material"), ("微软设计师", "fluent")]:
            self.assertEqual(key, suggest(label))

    def test_model_cannot_approve_or_run_unrequested_actions(self):
        for output in ('{"action":"decision"}', '{"action":"assign","tools":["other"]}', "invalid"):
            self.model.call.return_value = (output, "sample")
            with self.assertRaises(ValueError):
                self.text("帮我看看", tool="claude")
        self.model.call.return_value = ('{"action":"auto","enabled":true}', "sample")
        self.assertEqual("ask", self.text("协助评估", tool="claude")["action"])
        self.assertEqual(4, self.model.call.call_count)
        self.assertFalse(self.store.view()["runs"])

    def test_learning_review_and_revocation(self):
        ask = dict(id="@team", rev=1, members=["design.agy"])
        self.call("ask", text="@设计师 以后优先用原生控件", **ask)
        (item,) = self.store.view()["learning"]
        self.assertEqual(item["status"], "pending")
        self.assertEqual("design", item["role"])
        self.model.call.assert_not_called()
        self.call("learnReview", key=item["id"], action="approve")
        self.call("ask", text="查看新方向", **ask)
        self.call("ask", text="查看新方向", id="@team", rev=1, members=["pm.claude"])
        self.call("learnReview", key=item["id"], action="delete")
        self.call("ask", text="复查", **ask)
        ctx = [json.loads(row[0]) for row in self.store.db.execute("SELECT input FROM runs ORDER BY rowid")]
        self.assertEqual([False, True, False, False], ["reviewed_practices" in c for c in ctx])
        self.assertIn("交互设计", ctx[1]["role_skill"])
        self.assertFalse(self.store.view()["learning"])

    def test_async_learning_calls_once_and_never_adopts(self):
        self.model.call.return_value = ("优先采用原生控件并检查焦点", "sample")
        self.call("learnEngine", role="design", tool="agy")
        self.call("ask", text="请记住优先用原生控件", id="@team", rev=1, members=["design.agy"])
        self.host.control.worker.join(2)
        self.assertFalse(self.host.control.worker.is_alive())
        self.model.call.assert_called_once()
        rows = self.store.view()["learning"]
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(r["status"] == "pending" for r in rows))
        self.call("learnEngine", role="design", tool="")
        self.assertFalse(self.host.control.engines)

    def test_distinct_requests_queue_and_replay_does_not_duplicate(self):
        first, second = [self.call("create", goal=title, flow=1)["id"] for title in ("a", "b")]
        self.call(**self.text("给产品经理配置 Claude 和 Antigravity 并行", id=first)["body"])

        def run(key):
            t = self.store.get(key)
            return dict(op="run", step="pm", id=key, seq=t["seq"], rev=t["rev"], request=uuid.uuid4().hex)

        payload = run(first)
        self.host.command(payload)
        pair = [r["id"] for r in self.store.live(first)]
        self.assertEqual(2, len(pair))
        self.host.command(payload)
        self.assertEqual(pair, [r["id"] for r in self.store.live(first)])
        self.host.command(run(second))
        self.assertEqual(1, len(self.store.live(second)))
        self.assertTrue(self.text("创建需求，增加单元测试并开始执行")["body"]["auto"])
        self.assertEqual(3, self.store.summary()["queued"])
        self.model.call.assert_not_called()

    def test_client_session_scope_rotation_and_immediate_revoke(self):
        server = serve(self.host)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def request(token, op=None, **kw):
            conn = HTTPConnection(server.authority, timeout=4)
            try:
                conn.request(
                    "POST" if op else "GET",
                    "/command" if op else "/state",
                    json.dumps(dict(op=op, request=uuid.uuid4().hex, **kw)) if op else None,
                    {
                        "Authorization": "Bearer " + token,
                        "Origin": "http://" + server.authority,
                        "Content-Type": "application/json",
                    },
                )
                reply = conn.getresponse()
                return reply.status, json.loads(reply.read())
            finally:
                conn.close()

        self.assertEqual(403, request(server.viewer, "shareStart")[0])
        remote = request(server.owner, "shareStart")[1]["token"]
        self.assertNotEqual(remote, server.owner)
        data = request(remote)[1]
        self.assertTrue(data["remote"])
        self.assertFalse(data["allowRun"])
        self.assertFalse(data["execute"])
        self.assertGreaterEqual(request(remote, "create", goal="禁止消耗", flow=1, auto=True)[0], 400)
        self.assertNotIn("learning", data)
        for op in (
            "shareStart",
            "shareStop",
            "actionsEnable",
            "decision",
            "pass",
            "approve",
            "learnReview",
            "catalog",
        ):
            self.assertGreaterEqual(request(remote, op)[0], 400)
        self.assertGreaterEqual(request(remote, "create", goal="受限", flow=1, picks={"ui": ["x"]})[0], 400)
        self.assertEqual(200, request(remote, "create", goal="远程目标", flow=1)[0])
        fresh = request(server.owner, "shareStart", allowRun=True)[1]["token"]
        self.assertEqual(403, request(remote)[0])
        self.assertEqual(200, request(fresh)[0])
        self.assertTrue(request(fresh)[1]["allowRun"])
        identity = {k: request(fresh)[1]["tasks"][0][k] for k in ("id", "rev", "seq")}
        self.assertGreaterEqual(request(fresh, "agents", step="pm", tools=["agy"])[0], 400)
        self.assertEqual(200, request(fresh, "run", step="pm", **identity)[0])
        self.assertTrue(self.store.live(identity["id"], "pm"))
        self.assertGreaterEqual(request(fresh, "addRole")[0], 400)
        self.host.control.expires = 0
        self.assertEqual(403, request(fresh)[0])
        fresh = request(server.owner, "shareStart")[1]["token"]
        self.assertEqual(200, request(server.owner, "shareStop")[0])
        self.assertEqual(403, request(fresh)[0])
        self.assertEqual(1, len(request(server.owner)[1]["tasks"]))
