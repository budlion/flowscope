"""Role drafts are editable data, never workflow changes or executable commands."""

import json
from pathlib import Path
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import Mock
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_team_agents import git, reply
from fs_team import Host
from fs_team_roles import local, preview, validate
from fs_team_store import Store


DESCRIPTION = "在发布前加一位安全审查员"
ROLE = dict(title="安全审查员", before="release", instructions="核对新增权限及风险")


class Drafts(unittest.TestCase):
    def test_default_draft_needs_no_provider(self):
        draft = local(DESCRIPTION)
        self.assertEqual(draft, preview(DESCRIPTION, None, None))
        self.assertEqual("安全审查员", draft["title"])
        self.assertEqual("release", draft["before"])
        self.assertIn("风险", draft["instructions"])
        self.assertEqual(ROLE, validate(dict(draft, instructions=ROLE["instructions"])))
        self.assertEqual("release", local("质量顾问")["before"])

    def test_chinese_and_english_positions_and_duties(self):
        cases = (
            ("在产品经理之前加一位调研员，负责访谈", "调研员", "pm", "访谈"),
            ("在设计前加入品牌顾问：检查字体", "品牌顾问", "design", "检查字体"),
            ("在技术方案前增加架构师，评估依赖", "架构师", "tech", "评估依赖"),
            ("请在核心开发前加一名领域专家，负责梳理规则", "领域专家", "core", "梳理规则"),
            ("新增适配专家，在界面开发前，检查分屏", "适配专家", "ui", "检查分屏"),
            ("集成前增加一位“接口顾问”角色，核对边界", "接口顾问", "integrate", "核对边界"),
            ("在 QA 之前添加性能工程师，负责检查帧率", "性能工程师", "qa", "检查帧率"),
            ("设计复核前新增无障碍专家，检查焦点", "无障碍专家", "review", "检查焦点"),
            ("Add a writer before release: Review notes", "writer", "release", "Review notes"),
        )
        for text, name, stage, duties in cases:
            with self.subTest(text=text):
                self.assertEqual(dict(title=name, before=stage, instructions=duties), local(text))
        for bad in ("", "在发布前", "在发布前和设计前加顾问", "a" * 1201, None):
            with self.assertRaises(ValueError):
                local(bad)

    def test_only_three_bounded_data_fields(self):
        self.assertEqual(ROLE, validate(dict(ROLE, title=" 安全审查员 ", before=" RELEASE ")))
        self.assertEqual("x" * 1200, validate(dict(ROLE, instructions="x" * 1200))["instructions"])
        for bad in (
            None, [], {}, dict(ROLE, command="build"), dict(ROLE, title=""),
            dict(ROLE, title="x" * 13), dict(ROLE, title="a\nb"), dict(ROLE, before="lead"),
            dict(ROLE, before="approve"), dict(ROLE, before="handoff"), dict(ROLE, before=["tech"]),
            dict(ROLE, instructions=" "), dict(ROLE, instructions="x" * 1201),
            dict(ROLE, instructions="A\0B"), dict(ROLE, instructions="x\u202ey"),
        ):
            with self.subTest(invalid=type(bad).__name__), self.assertRaises(ValueError):
                validate(bad)

    def test_one_supervised_call_with_description_only(self):
        client = Mock()
        client.call.return_value = json.dumps(ROLE), "fixture"
        for tool in ("claude", "agy"):
            stop = threading.Event()
            self.assertEqual(ROLE, preview(DESCRIPTION, tool, client, stop))
            chosen, stage, ctx, run, started, supplied = client.call.call_args.args
            self.assertEqual((tool, "chat"), (chosen, stage))
            self.assertEqual(DESCRIPTION, ctx["description"])
            self.assertEqual({"role", "question", "stages", "description"}, set(ctx))
            self.assertIs(supplied, stop)
            self.assertEqual(4, uuid.UUID(run).version)
            started(1234)
        self.assertEqual(2, client.call.call_count)

    def test_invalid_responses_do_not_retry_or_expose_provider_output(self):
        client = Mock()
        for answer in (
            "fixture-private", ["fixture-private"], "x" * 12001,
            json.dumps(dict(ROLE, command="fixture-private")),
            '{"title":"QA","title":"writer","before":"release","instructions":"check"}',
            json.dumps(dict(ROLE, before="missing")), json.dumps(ROLE) + " trailing text",
        ):
            client.call.reset_mock()
            client.call.return_value = answer, "fixture"
            with self.assertRaisesRegex(ValueError, "离线") as caught:
                preview(DESCRIPTION, "agy", client)
            self.assertNotIn("fixture-private", str(caught.exception))
            client.call.assert_called_once()
        client.call.side_effect = OSError("fixture-private")
        with self.assertRaisesRegex(ValueError, "离线") as caught:
            preview(DESCRIPTION, "claude", client)
        self.assertNotIn("fixture-private", str(caught.exception))

    def test_unknown_tool_invalid_input_and_cancelled_work(self):
        client = Mock()
        with self.assertRaises(ValueError):
            preview(DESCRIPTION, "other", client)
        with self.assertRaises(ValueError):
            preview("", "claude", client)
        stop = threading.Event()
        stop.set()
        with self.assertRaisesRegex(ValueError, "取消"):
            preview(DESCRIPTION, "agy", client, stop)
        client.call.assert_not_called()

        def cancel(*args):
            args[-1].set()
            return json.dumps(ROLE), "fixture"

        client.call.side_effect = cancel
        with self.assertRaisesRegex(ValueError, "取消"):
            preview(DESCRIPTION, "agy", client)


class RoleFlow(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name) / "fixture"
        root.mkdir()
        git(root, "init", "-q", "--template=")
        git(root, "commit", "--allow-empty", "-qm", "Initial")
        self.store = Store(root, root.parent / "db")
        self.addCleanup(self.store.db.close)
        self.client = SimpleNamespace(bins={"claude": "mock", "agy": "mock"}, call=Mock())
        self.host = Host(self.store, self.client, calls=1)
        self.addCleanup(self.host.close)

    def command(self, op, task=None, **fields):
        payload = dict(op=op, request=uuid.uuid4().hex)
        if task:
            current = self.store.get(task)
            payload.update(id=task, seq=current["seq"], rev=current["rev"], candidate=current["candidate"])
        return self.host.command(dict(payload, **fields))["id"]

    def create(self):
        return self.command("create", goal="设计一个搜索框", flow=1)

    def add(self, title, before, task=None):
        draft = self.host.command(dict(op="rolePreview", text=f"在{before}前加一位{title}"))
        self.assertEqual(title, draft["role"]["title"])
        return self.command("addRole", task, role=draft["role"], tools=["claude"])

    def complete(self, task, stage, answer=None):
        self.command("run", task, step=stage)
        run = self.store.reserve()
        self.assertEqual(stage, run["stage"])
        context = json.loads(run["input"])
        self.store.started(run["id"], 123)
        self.assertEqual("returned", self.store.finish(run["id"], answer or reply(stage, context)))
        return context

    def test_preview_and_accept_for_current_and_future_but_not_older_tasks(self):
        older, current = self.create(), self.create()
        self.client.call.return_value = json.dumps(dict(ROLE, before="pm")), "fixture"
        request = dict(op="rolePreview", text=DESCRIPTION, tool="claude")
        draft = self.host.command(request)
        self.assertEqual([], self.store.view()["extra"])
        self.assertEqual(0, self.host.remaining)
        with self.assertRaises(ValueError):
            self.host.command(request)
        self.client.call.assert_called_once()
        key = self.command("addRole", current, role=draft["role"], tools=["claude", "agy"])
        future = self.create()
        self.assertNotIn(key, self.store.get(older)["agents"])
        self.assertEqual(["claude", "agy"], self.store.get(future)["agents"][key])
        with self.assertRaises(ValueError):
            self.command("run", current, step="pm")
        for remaining in (0, 1):
            self.host.remaining = remaining
            with self.assertRaisesRegex(ValueError, "额度不足"):
                self.command("run", current, step=key)
            self.assertFalse(self.store.live(current, key))
        self.host.remaining = 2
        self.command("run", current, step=key)
        runs = [self.store.reserve(), self.store.reserve()]
        self.assertEqual(["claude", "agy"], [r["tool"] for r in runs])
        for r in runs:
            ctx = json.loads(r["input"])
            self.assertEqual(ROLE["instructions"], ctx["node_template"][key])
            self.assertEqual(ROLE["title"], ctx["role"])
            self.store.started(r["id"], 123)
            self.assertEqual("returned", self.store.finish(r["id"], "plan " + r["tool"]))
        with self.assertRaises(ValueError):
            self.command("run", current, step="pm")
        self.command("choose", current, step=key, run=runs[1]["id"])
        self.assertEqual({key: "plan agy"}, self.complete(current, "pm")["role_deliveries"])
        with self.assertRaises(ValueError):
            self.add("补充审查员", "pm", current)
        self.assertEqual([key], [x["id"] for x in self.store.view()["extra"]])

    def test_rejected_candidate_only_invalidates_affected_roles_and_must_repeat_gates(self):
        core = self.add("核心顾问", "core")
        ui = self.add("动效顾问", "ui")
        qa = self.add("测试顾问", "qa")
        release = self.add("安全审查员", "release")
        task = self.create()
        self.complete(task, "pm")
        self.complete(task, "design")
        self.command("approve", task)
        self.complete(task, "tech")
        # The core advisor gates core only. The independent handoff can proceed.
        self.complete(task, "handoff")
        for step in (core, "core", ui, "ui"):
            self.complete(task, step)
        self.command("integrate", task)
        initial = self.complete(task, qa)["candidate"]
        self.command("reject", task, step="qa", text="bad contrast", lane="ui", reviewer="A", instruction="fix")
        record = self.store.get(task)
        self.assertFalse(record["candidate"])
        self.assertIn(core, record["done"])
        self.assertNotIn(ui, record["done"])
        self.assertNotIn(qa, record["done"])
        with self.assertRaises(ValueError):
            self.command("run", task, step="ui")
        self.complete(task, ui)
        self.complete(task, "ui")
        self.command("integrate", task)
        with self.assertRaises(ValueError):
            self.command("pass", task, step="qa", reviewer="A", text="premature")
        new = self.complete(task, qa)["candidate"]
        self.assertNotEqual(initial, new)
        for step in ("qa", "review"):
            self.command("pass", task, step=step, reviewer=step, text="verified")
        with self.assertRaises(ValueError):
            self.command("decision", task, text="premature")
        self.assertEqual(new, self.complete(task, release)["candidate"])
        self.command("decision", task, text="ready for handoff")
        self.assertFalse(self.store.get(task)["done"]["release"]["handoff"]["published"])
        self.assertEqual(1, self.host.remaining)
        self.client.call.assert_not_called()


if __name__ == "__main__":
    unittest.main()
