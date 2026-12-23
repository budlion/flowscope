"""Beta 2 workflow contracts. All input, workers, Git history and decisions are synthetic."""

import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_team_agents import git, reply
from fs_team import Host
from fs_team_store import Store


ROLES = "lead pm design approve tech core handoff ui integrate qa review release impact art".split()


class Profiles(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "project"
        self.root.mkdir()
        git(self.root, "init", "-q", "--template=")
        git(self.root, "commit", "--allow-empty", "-qm", "Initial")
        self.open_store()

    def open_store(self):
        self.store = Store(self.root, self.root.parent / "db")
        self.addCleanup(self.store.db.close)

    def command(self, op, task=None, execute=True, **fields):
        payload = dict(op=op, request=uuid.uuid4().hex)
        if task:
            record = self.store.view()["discussion"] if task == "@team" else self.store.get(task)
            payload.update(id=task, rev=record["rev"], seq=record["seq"], candidate=record.get("candidate"))
        payload.update(fields)
        return self.store.change(payload, execute)

    def create(self, goal="增加搜索", **fields):
        return self.command("create", goal=goal, flow=1, **fields)

    def finish(self, stage, answer=None):
        run = self.store.reserve()
        self.assertIsNotNone(run)
        self.assertEqual(stage, run["stage"])
        context = json.loads(run["input"])
        self.store.started(run["id"], 123)
        self.assertEqual("returned", self.store.finish(run["id"], answer or reply(stage, context)))
        return context

    def build(self, task):
        for stage in ("pm", "design", "tech", "core", "handoff", "ui"):
            if stage == "tech":
                self.command("approve", task)
            self.command("run", task, step=stage)
            self.finish(stage)
        self.command("integrate", task)

    def test_summary_is_project_local_counts_only(self):
        task = self.create(auto=True)
        self.assertEqual(self.store.summary(), dict(total=1, waiting=0, running=0, queued=1, paused=0))
        run = self.store.reserve()
        self.assertEqual(self.store.summary()["running"], 1)
        self.store.started(run["id"], 10)
        self.command("auto", task, auto=False)
        self.store.finish(run["id"], "private brief")
        self.assertEqual(self.store.summary(), dict(total=1, waiting=1, running=0, queued=0, paused=0))
        self.command("run", task, step="design")
        flow = self.store.get(task)["flows"][-1]
        self.assertEqual(("pm", "design", "private brief"), (flow["from"], flow["to"], flow["text"]))
        self.assertEqual([], self.store.get(self.create()).get("flows", []))

    def test_parallel_consultation_is_independent_and_cannot_authorize(self):
        task = self.create()
        self.command("agents", task, step="release", tools=["claude", "agy"])
        self.command("ask", task, text="check", parallel=True, members=["release.claude", "release.agy"])
        a, b = self.store.reserve(), self.store.reserve()
        self.assertEqual({"claude", "agy"}, {a["seat"], b["seat"]})
        for run in (a, b):
            context = json.loads(run["input"])
            self.assertEqual([], context["history"])
            self.assertEqual(1, len(context["speakers"]))
            self.store.started(run["id"], 10)
            self.store.finish(run["id"], "reply")
        self.assertNotIn("release", self.store.get(task)["done"])
        self.assertEqual(2, len(self.store.get(task)["messages"]))
        self.assertEqual(["pm"], self.store.view()["tasks"][0]["ready"])

    def test_goal_only_is_inert_and_full_brief_survives_reopen(self):
        goal = "增加搜索\n" + "允许筛选任务" * 75
        task = self.create(goal, execute=False, items=[], picks=dict(core=[], ui=[]))
        self.assertFalse(self.store.view()["runs"])
        self.store.db.close()
        self.open_store()
        record = self.store.get(task)
        self.assertEqual("增加搜索", record["title"])
        self.assertEqual([goal[:300]], record["items"])
        self.assertEqual(goal, self.store.view()["tasks"][0]["goal"])
        self.assertEqual(2, len(record["before"]))
        self.assertTrue(all(content is None for content in record["before"].values()))
        self.assertNotIn("before", self.store.view()["tasks"][0])
        self.command("run", task, step="pm")
        self.assertEqual(goal, self.finish("pm")["goal"])
        for bad in (" ", None, "x" * 3001):
            with self.assertRaises(ValueError):
                self.create(bad)
        self.assertEqual(b"", git(self.root, "status", "--porcelain").stdout)

    def test_archived_candidate_keeps_automatic_file_names_after_reopen(self):
        task = self.create()
        self.build(task)
        record = self.store.get(task)
        patch = record["done"]["integrate"]["patch"]
        for paths in record["paths"].values():
            self.assertIn("+++ b/" + paths[0], patch)
        self.command("reject", task, step="qa", reviewer="QA", text="focus", lane="ui", instruction="revise")
        self.store.db.close()
        self.open_store()
        task_view = self.store.view()["tasks"][0]
        self.assertFalse(task_view["candidate"])
        self.assertEqual(record["paths"], task_view["paths"])
        archive = next(event for event in task_view["events"] if event.get("archived"))
        self.assertEqual(patch, self.store.archived_patch(archive["seq"]))
        self.assertNotIn("secret body", json.dumps(task_view))

    def test_selected_files_require_catalogue_commit_and_explicit_consent(self):
        (self.root / "search.py").write_text("fixture source")
        git(self.root, "add", "search.py")
        git(self.root, "commit", "-qm", "Add source")
        catalog = Host(self.store).command(dict(op="catalog", query="search"))
        self.assertEqual(["search.py"], catalog["files"])
        picks = dict(core=catalog["files"], ui=[])
        for fields in (dict(picks=picks), dict(core=["search.py"]), dict(picks=picks, base="stale")):
            with self.assertRaises(ValueError):
                self.create(**fields)
        task = self.create(picks=picks, base=catalog["base"], items=["A", "B"])
        record = self.store.get(task)
        self.assertEqual(["A", "B"], record["items"])
        self.assertEqual("fixture source", record["before"]["search.py"])
        self.assertIsNone(record["before"][record["paths"]["ui"][0]])
        self.assertNotIn("fixture source", json.dumps(self.store.view()))
        git(self.root, "commit", "--allow-empty", "-qm", "Changed")
        with self.assertRaises(ValueError):
            self.create(picks=picks, base=catalog["base"])

    def test_empty_project_team_chat_does_not_allocate_task_or_share_context(self):
        self.assertEqual("@team", self.store.view()["discussion"]["id"])
        with self.assertRaises(ValueError):
            self.command("ask", "@team", execute=False, members=["pm.claude"], text="blocked")
        self.command("ask", "@team", members=["pm.claude"], text="project only")
        self.assertFalse(self.finish("chat", "private reply")["history"])
        self.store.db.close()
        self.open_store()
        view = self.store.view()
        self.assertEqual([], view["tasks"])
        self.assertEqual("private reply", view["discussion"]["messages"][0]["answer"])
        task = self.create()
        self.assertEqual("T-1", task)
        self.command("ask", task, members=["pm.claude"], text="task only")
        self.assertEqual([], self.finish("chat")["history"])
        self.command("ask", "@team", members=["pm.claude"], text="continue")
        self.assertEqual(["private reply"], [m["answer"] for m in self.finish("chat")["history"]])
        with self.assertRaises(ValueError):
            self.command("run", "@team", step="pm")

    def test_every_node_has_named_addressable_staff(self):
        view = self.store.view()
        self.assertEqual(set(ROLES), set(view["templates"]))
        names = view["people"]
        self.assertEqual({f"{k}.{tool}" for k in ROLES for tool in ("claude", "agy")}, set(names))
        self.assertEqual(len(names), len({name.lower() for name in names.values()}))
        self.command("ask", "@team", roles=ROLES, text="progress?")
        for role in ROLES:
            member = role + "." + view["defaults"][role][0]
            context = self.finish("chat")
            self.assertEqual((role, names[member]), (context["role"], context["worker"]))
        self.assertEqual([], self.store.view()["tasks"])
        self.assertIsNone(self.store.reserve())

    def test_member_names_persist_and_renaming_does_not_change_identity(self):
        self.command("ask", "@team", members=["pm.claude"], text="previous")
        self.finish("chat", "remember me")
        self.command("rename", member="pm.claude", name="Morgan_1")
        for member, name in (
            ("pm.agy", "mORgan_1"),
            ("pm.claude", "@Ada"),
            ("bad", "Bob"),
            ("pm.claude", "A" * 25),
            ("pm.claude", "1John"),
        ):
            with self.assertRaises(ValueError):
                self.command("rename", member=member, name=name)
        self.store.db.close()
        self.open_store()
        self.assertEqual("Morgan_1", self.store.view()["people"]["pm.claude"])
        self.command("ask", "@team", members=["pm.claude"], text="next")
        ctx = self.finish("chat")
        self.assertEqual("Morgan_1", ctx["worker"])
        self.assertEqual(["remember me"], [m["answer"] for m in ctx["history"]])

    def test_private_and_joint_threads_of_two_people_in_one_role(self):
        a, b = "pm.claude", "pm.agy"
        task = self.create()
        with self.assertRaises(ValueError):
            self.command("ask", task, members=[a, b], text="not assigned")
        self.assertFalse(self.store.view()["runs"])
        self.command("agents", task, step="pm", tools=["claude", "agy"])
        for invalid in ([], [a, a], [a, "unknown"]):
            with self.assertRaises(ValueError):
                self.command("ask", task, members=invalid, text="invalid")
        for targets in ([a], [b], [a, b], [b], [a]):
            self.command("ask", task, members=targets, text="status?")
        names = self.store.view()["people"]
        for member, answer, history in [
            (a, "private A", []),
            (b, "private B", []),
            (a, "group A", []),
            (b, "group B", ["group A"]),
            (b, "more B", ["private B"]),
            (a, "more A", ["private A"]),
        ]:
            ctx = self.finish("chat", answer)
            self.assertEqual(names[member], ctx["worker"])
            self.assertEqual(history, [m["answer"] for m in ctx["history"]])
        messages = self.store.get(task)["messages"]
        self.assertEqual(messages[2]["group"], messages[3]["group"])
        self.assertEqual([a, b, a, b, b, a], [m["member"] for m in messages])
        self.assertFalse(self.store.get(task)["done"])

    def test_group_chat_distinguishes_speakers_even_with_the_same_role(self):
        members = ["pm.claude", "pm.agy"]
        self.command("agents", step="pm", tools=["claude", "agy"])
        names = [self.store.view()["people"][m] for m in members]
        self.command("ask", "@team", members=members, text="ideas?")
        self.finish("chat", "first idea")
        context = self.finish("chat", "second idea")
        self.assertEqual(["pm", "pm"], context["members"])
        self.assertEqual(names, context["speakers"])
        self.assertEqual(names[0], context["history"][0]["speaker"])
        self.assertEqual(names[1], context["worker"])

    def test_recovery_orders_private_questions_by_member_not_role(self):
        self.command("agents", step="pm", tools=["claude", "agy"])
        for member in ("pm.claude", "pm.agy", "pm.claude"):
            self.command("ask", "@team", members=[member], text="status?")
        self.store.recover()
        a, b, followup = self.store.view()["discussion"]["messages"]
        with self.assertRaises(ValueError):
            self.command("resume", "@team", run=followup["id"])
        self.command("resume", "@team", run=b["id"])
        self.assertEqual([], self.finish("chat", "B private")["history"])
        self.command("resume", "@team", run=a["id"])
        self.command("resume", "@team", run=followup["id"])
        self.finish("chat", "A private")
        self.assertEqual(["A private"], [m["answer"] for m in self.finish("chat")["history"]])

    def test_template_defaults_are_snapshotted_per_task_and_hidden_from_other_roles(self):
        first = dict(name="First", instructions="First rules", kind="role", target="")
        second = dict(first, name="Second", instructions="Second rules")
        local = dict(first, name="Local", instructions="Local rules")
        self.command("template", step="pm", template=first)
        a = self.create()
        self.command("template", step="pm", template=second)
        b = self.create()
        self.assertEqual(first, self.store.get(a)["templates"]["pm"])
        self.command("template", a, step="pm", template=local)
        self.assertEqual(second, self.store.view()["templates"]["pm"])
        self.assertEqual(second, self.store.get(b)["templates"]["pm"])
        self.command("run", a, step="pm")
        with self.assertRaises(ValueError):
            self.command("template", a, step="pm", template=first)
        self.assertEqual({"pm": "Local rules"}, self.finish("pm")["node_template"])
        with self.assertRaises(ValueError):
            self.command("template", a, step="pm", template=first)
        self.command("run", a, step="design")
        self.assertNotIn("pm", self.finish("design")["node_template"])

    def test_git_template_requires_a_workflow_at_the_right_commit(self):
        task = self.create()
        folder = self.root / ".github" / "workflows"
        folder.mkdir(parents=True)
        (folder / "draft.yml").write_text("name: Draft\n")
        spec = dict(kind="git", name="CI", instructions="Manual review", target="draft.yml")
        with self.assertRaises(ValueError):
            self.command("template", step="release", template=spec)
        git(self.root, "add", ".github/workflows/draft.yml")
        git(self.root, "commit", "-qm", "Add workflow")
        self.command("template", step="release", template=spec)
        with self.assertRaises(ValueError):
            self.command("template", task, step="release", template=spec)
        self.assertEqual("", self.store.get(task)["templates"]["release"]["target"])
        self.assertEqual(spec, self.store.get(self.create())["templates"]["release"])

    def test_release_records_the_selected_template_without_publishing(self):
        folder = self.root / ".github" / "workflows"
        folder.mkdir(parents=True)
        (folder / "beta.yml").write_text("name: Fixture\n")
        git(self.root, "add", ".github/workflows/beta.yml")
        git(self.root, "commit", "-qm", "Workflow")
        listing = Host(self.store).command(dict(op="workflows"))
        self.assertEqual(["beta.yml"], listing["workflows"])
        self.assertEqual("git", self.store.view()["templates"]["release"]["kind"])
        for kind, target in (("git", "beta.yml"), ("local", "Local archive"), ("custom", "QA desk")):
            with self.subTest(kind=kind):
                task = self.create()
                spec = dict(kind=kind, name="Release", instructions="Manual handoff", target=target)
                self.command("template", task, step="release", template=spec)
                with self.assertRaises(ValueError):
                    self.command("decision", task, text="too early")
                self.build(task)
                for step in ("qa", "review"):
                    self.command("pass", task, step=step, reviewer=step, text="verified")
                self.command("decision", task, text="ready")
                record = self.store.get(task)
                handoff = record["done"]["release"]["handoff"]
                self.assertEqual(spec, handoff["template"])
                self.assertEqual(record["candidate"], handoff["candidate"])
                self.assertEqual(listing["base"], handoff["base"])
                self.assertEqual({"qa", "review"}, set(handoff["evidence"]))
                self.assertEqual("manual_handoff", handoff["state"])
                self.assertFalse(handoff["published"])
                self.assertIsNone(self.store.reserve())
                self.assertEqual(b"", git(self.root, "status", "--porcelain").stdout)

    def test_single_installed_cli_covers_default_roles_and_rejects_unavailable_member(self):
        for tool, absent in (("claude", "agy"), ("agy", "claude")):
            with self.subTest(tool=tool):
                Host(self.store, SimpleNamespace(bins={tool: "fake", absent: None}))
                self.assertEqual([tool], self.store.view()["available"])
                task = self.create()
                self.assertEqual({k: [tool] for k in ROLES}, self.store.get(task)["agents"])
                self.command("run", task, step="pm")
                ctx = self.finish("pm")
                self.assertEqual(self.store.view()["people"]["pm." + tool], ctx["worker"])
                with self.assertRaises(ValueError):
                    self.command("ask", task, members=["pm." + absent], text="blocked")
                self.assertIsNone(self.store.reserve())


if __name__ == "__main__":
    unittest.main()
