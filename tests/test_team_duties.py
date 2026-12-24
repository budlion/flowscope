"""Per-person project guidance, using disposable Git roots and no model calls."""

from http.client import HTTPConnection
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_team_agents import git
from fs_team import Host, serve
from fs_team_store import Store
from fs_team_worker import prompt


class MemberDuties(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "fixture"
        self.root.mkdir()
        git(self.root, "init", "-q", "--template=")
        git(self.root, "commit", "--allow-empty", "-qm", "Initial")
        self.store = self.open_store("db")

    def open_store(self, directory):
        store = Store(self.root, self.root.parent / directory)
        self.addCleanup(store.db.close)
        return store

    def command(self, op, task=None, **fields):
        if task:
            record = self.store.get(task)
            fields.update(id=task, rev=record["rev"], seq=record["seq"])
        return self.store.change(dict(fields, op=op, request=uuid.uuid4().hex), True)

    def preview(self, member, duty):
        view = self.store.view()
        return dict(member=member, duty=duty, addressed=view["people"][member],
                    previous=view["duties"].get(member, ""))

    def test_independent_siblings_and_next_call_on_existing_task(self):
        a, b = "pm.claude", "pm.agy"
        self.command("agents", step="pm", tools=["claude", "agy"])
        task = self.command("create", goal="搜索体验", flow=1)
        self.command("duty", **self.preview(a, "核对验收条件"))
        self.command("duty", **self.preview(b, "审查无障碍"))
        self.command("run", task, step="pm")
        first = self.store.reserve()
        self.store.started(first["id"], 123)
        # One running, one queued. Neither may change when the owner updates the profile.
        self.command("duty", **self.preview(a, "复核里程碑"))
        self.command("duty", **self.preview(b, ""))
        second = self.store.reserve()
        for run, expected, excluded in ((first, "核对验收条件", "审查无障碍"),
                                        (second, "审查无障碍", "核对验收条件")):
            raw = self.store.db.execute("SELECT input FROM runs WHERE id=?", (run["id"],)).fetchone()[0]
            self.assertEqual(raw, run["input"])
            context = json.loads(raw)
            self.assertEqual(expected, context["member_duty"])
            self.assertNotIn(excluded, prompt("pm", context))
            self.assertIn("private guidance", prompt("pm", context))
        self.command("ask", task, members=[a, b], text="检查进度")
        first_chat = self.store.reserve()
        self.assertEqual("复核里程碑", json.loads(first_chat["input"])["member_duty"])
        self.store.started(first_chat["id"], 124)
        self.store.finish(first_chat["id"], "已检查")
        self.assertNotIn("member_duty", json.loads(self.store.reserve()["input"]))
        self.assertNotIn("复核里程碑", json.dumps(self.store.get(task), ensure_ascii=False))

    def test_persists_by_member_id_with_compare_and_swap(self):
        member = "lead.claude"
        stale = self.preview(member, "检查交接")
        changed = self.preview(member, " 核对上游 \n")
        self.command("duty", **changed)
        with self.assertRaises(ValueError):
            self.command("duty", **stale)
        stale_name = self.preview(member, "清单")
        self.command("rename", member=member, name="SamFixture")
        with self.assertRaises(ValueError):
            self.command("duty", **stale_name)
        self.assertEqual({}, self.open_store("separate").view()["duties"])
        self.store.db.close()
        self.store = self.open_store("db")
        self.assertEqual({member: "核对上游"}, self.store.view()["duties"])
        self.command("ask", id="@team", rev=1, members=[member], text="有什么待办")
        self.command("duty", **self.preview(member, ""))
        ctx = json.loads(self.store.reserve()["input"])
        self.assertEqual(("SamFixture", "核对上游"), (ctx["worker"], ctx["member_duty"]))
        self.assertEqual({}, self.store.view()["duties"])

    def test_custom_advisor_retains_identity_across_retirement(self):
        spec = dict(title="色彩顾问", before="pm", instructions="检查可读性")
        role = self.command("addRole", role=spec, tools=["agy"])
        member = role + ".agy"
        self.command("duty", **self.preview(member, "检查对比度"))
        task = self.command("create", goal="检查主题", flow=1)
        self.command("retireRole", step=role)
        with self.assertRaises(ValueError):
            self.command("duty", **self.preview(member, "新职责"))
        self.command("run", task, step=role)
        self.assertEqual("检查对比度", json.loads(self.store.reserve()["input"])["member_duty"])
        new_role = self.command("addRole", role=spec, tools=["agy"])
        self.assertNotIn(new_role + ".agy", self.store.view()["duties"])

    def test_rejects_invalid_or_unscoped_edits(self):
        valid = self.preview("release.claude", "检" * 600)
        for field in ("member", "addressed", "previous", "duty"):
            with self.assertRaises(ValueError):
                self.command("duty", **{k: v for k, v in valid.items() if k != field})
        for invalid in (dict(id="T-1"), dict(member=[]), dict(member="missing.agy"),
                        dict(duty="检" * 601), dict(duty=["x"]), dict(duty="\0"), dict(duty="\ud800")):
            with self.assertRaises(ValueError):
                self.command("duty", **{**valid, **invalid})
        self.assertEqual({}, self.store.view()["duties"])
        payload = dict(valid, op="duty", request="retry-edit")
        self.assertEqual("duty", self.store.change(payload, False))
        self.assertEqual("duty", self.store.change(payload, False))
        self.assertEqual({valid["member"]: valid["duty"]}, self.store.view()["duties"])
        self.assertEqual([], self.store.view()["runs"])

    def test_only_local_owner_can_read_and_edit_duties(self):
        host = Host(self.store)
        host.preview = "project"
        self.addCleanup(host.close)
        server = serve(host)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def request(token, payload=None):
            conn = HTTPConnection(server.authority, timeout=4)
            try:
                conn.request("POST" if payload else "GET", "/command" if payload else "/state",
                             json.dumps(payload) if payload else None,
                             {"Origin": "http://" + server.authority, "Authorization": "Bearer " + token,
                              "Content-Type": "application/json"})
                response = conn.getresponse()
                return response.status, json.loads(response.read())
            finally:
                conn.close()

        member = "release.claude"
        payload = dict(self.preview(member, "核对本机构建"), op="duty", request="edit")
        self.assertEqual(200, request(server.owner, payload)[0])
        updated = dict(self.preview(member, "更改职责"), op="duty", request="edit2")
        remote = host.command(dict(op="shareStart", allowRun=True))["token"]
        for token in (server.viewer, remote):
            status, state = request(token)
            self.assertEqual(200, status)
            self.assertNotIn("duties", state)
            self.assertNotIn("核对本机构建", json.dumps(state, ensure_ascii=False))
            self.assertGreaterEqual(request(token, updated)[0], 400)
        self.assertEqual({member: "核对本机构建"}, request(server.owner)[1]["duties"])
