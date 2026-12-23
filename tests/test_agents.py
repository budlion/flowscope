import contextlib
import io
import json
import sys
import unittest
from pathlib import Path
from unittest import mock
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import agents


class WorkflowTests(unittest.TestCase):
    def test_profiles(self):
        self.assertEqual([], agents.check())
        profiles = dict(agents.profiles())
        self.assertEqual(len(profiles), 30)
        if sys.version_info >= (3, 11):
            import tomllib
            for path, text in profiles.items():
                if path.suffix == ".toml":
                    self.assertEqual(tomllib.loads(text)["name"], path.stem)

    def test_routes(self):
        for route in agents.WORKFLOWS:
            result = agents.plan(route)
            self.assertEqual(result["procedures"][0]["steps"][0]["owner"], "lead-agent")
            self.assertIn(result["mode"], agents.MODES)
        self.assertEqual(agents.plan("research")["stop"], "analysis")
        plan = agents.plan("feature", "swarm", ["collector", "canvas", "canvas"], True)
        self.assertEqual(len(plan["consult"]), 2)
        self.assertEqual([p["name"] for p in plan["procedures"]], ["architecture-review", "feature"])
        self.assertEqual(agents.plan("bugfix")["consult"], [])


LEGACY_KEYS = ["route", "mode", "owner", "consult", "procedures", "stop"]
WORKERS = {"client": "claude-code", "model": "claude-fable-5-2", "effort": "high",
           "count": 2, "status": "proposed", "dispatched": False}


def run(*argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = agents.main(list(argv))
    return code, out.getvalue()


class TaskPlanTests(unittest.TestCase):
    def test_no_tasks_keeps_previous_plan(self):
        defaults = {"feature": "standard", "bugfix": "quick", "research": "research",
                    "architecture-review": "standard", "release": "standard"}
        for route, mode in defaults.items():
            result = agents.plan(route)
            self.assertEqual(list(result), LEGACY_KEYS)
            self.assertEqual(result["mode"], mode)
            for empty in ((), [], None):
                self.assertEqual(agents.plan(route, tasks=empty), result)
        # Positional callers from before the tasks parameter still work.
        self.assertEqual(list(agents.plan("feature", "swarm", ["canvas"], True)), LEGACY_KEYS)

    def test_no_task_flag_keeps_previous_output(self):
        code, out = run("plan", "bugfix", "--risk", "privacy", "--contract")
        self.assertEqual(code, 0)
        expected = agents.plan("bugfix", None, ["privacy"], True)
        self.assertEqual(out, json.dumps(expected, indent=2) + "\n")
        self.assertEqual(list(json.loads(out)), LEGACY_KEYS)

    def test_two_tasks_default_to_swarm(self):
        for route in ("feature", "bugfix"):
            result = agents.plan(route, tasks=["parser", "exporter"])
            self.assertEqual(result["mode"], "swarm")
            self.assertEqual(result["tasks"], ["parser", "exporter"])
            self.assertEqual(result["workers"], WORKERS)
            self.assertEqual(list(result), LEGACY_KEYS + ["tasks", "workers"])
            self.assertEqual({k: result[k] for k in LEGACY_KEYS},
                             dict(agents.plan(route), mode="swarm"))

    def test_order_and_duplicates(self):
        result = agents.plan("feature", tasks=["zeta", "alpha", " zeta ", "mid", "alpha"])
        self.assertEqual(result["tasks"], ["zeta", "alpha", "mid"])
        self.assertEqual(result["workers"]["count"], 3)
        repeated = agents.plan("feature", tasks=["same", "same", " same "])
        self.assertEqual(repeated["mode"], "standard")
        self.assertEqual(repeated["tasks"], ["same"])
        self.assertNotIn("workers", repeated)
        single = agents.plan("bugfix", tasks=["only"])
        self.assertEqual(single["mode"], "quick")
        self.assertNotIn("workers", single)
        self.assertEqual(agents.plan("feature", tasks="one label")["tasks"], ["one label"])

    def test_explicit_mode_wins(self):
        for mode in ("quick", "standard", "research"):
            result = agents.plan("feature", mode, tasks=["parser", "exporter"])
            self.assertEqual(result["mode"], mode)
            self.assertEqual(result["tasks"], ["parser", "exporter"])
            self.assertNotIn("workers", result)
        explicit = agents.plan("bugfix", "swarm", tasks=["parser", "exporter"])
        self.assertEqual(explicit["workers"], WORKERS)
        self.assertNotIn("workers", agents.plan("feature", "swarm", tasks=["only"]))

    def test_blank_task_rejected(self):
        for bad in ([""], ["parser", "   "], ["\t\n", "exporter"], [None], ""):
            with self.assertRaises(ValueError):
                agents.plan("feature", tasks=bad)
        for blank in ("", "  "):
            with self.assertRaises(SystemExit) as caught:
                run("plan", "feature", "--task", "parser", "--task", blank)
            self.assertEqual(caught.exception.code, 2)

    def test_other_routes_do_not_swarm(self):
        expected = {"research": "research", "architecture-review": "standard",
                    "release": "standard"}
        for route, mode in expected.items():
            result = agents.plan(route, tasks=["first", "second"])
            self.assertEqual(result["mode"], mode)
            self.assertEqual(result["tasks"], ["first", "second"])
            self.assertNotIn("workers", result)
        self.assertNotIn("workers", agents.plan("research", "swarm", tasks=["first", "second"]))

    def test_cli_tasks(self):
        code, out = run("plan", "feature", "--task", "parser", "--task", "exporter",
                        "--task", "parser")
        self.assertEqual(code, 0)
        result = json.loads(out)
        self.assertEqual(result, agents.plan("feature", tasks=["parser", "exporter"]))
        self.assertEqual(result["mode"], "swarm")
        self.assertEqual(result["workers"], WORKERS)
        code, out = run("plan", "feature", "--mode", "standard", "--task", "parser",
                        "--task", "exporter")
        self.assertEqual(json.loads(out)["mode"], "standard")
        self.assertNotIn("workers", json.loads(out))

    def test_codex_owns_release_even_with_multiple_tasks(self):
        for mode in agents.MODES:
            proposal = agents.plan("release", mode, tasks=["notes", "package"])
            self.assertEqual(proposal["owner"], "codex")
            self.assertEqual(proposal["stop"], "authorized stage only")
            self.assertNotIn("discussion", proposal)
            self.assertNotIn("workers", proposal)
        for flags in (["--design"], ["--brainstorm"], ["--agy-task", "notes"]):
            with self.subTest(flags=flags), self.assertRaises(SystemExit) as caught:
                run("plan", "release", *flags)
            self.assertEqual(caught.exception.code, 2)

    def test_three_way_design_is_independent_of_writers(self):
        for route in agents.WORKFLOWS:
            if route == "release":
                continue
            for flag in ("--brainstorm", "--design"):
                with self.subTest(route=route, flag=flag):
                    code, out = run("plan", route, flag)
                    self.assertEqual(code, 0)
                    proposal = json.loads(out)
                    self.assertEqual(proposal.pop("discussion"), {
                        "participants": ["codex", "claude-code", "antigravity"],
                        "decider": "codex", "decision": "pending",
                        "status": "proposed", "dispatched": False})
                    self.assertEqual(proposal, agents.plan(route))

    def test_mixed_plan_assigns_claude_and_agy_workers(self):
        code, out = run("plan", "feature", "--design", "--task", "coding",
                        "--agy-task", "visual", "--agy-task", " visual ")
        plan = json.loads(out)
        workers = plan["workers"]
        self.assertEqual((code, plan["mode"], plan["tasks"]), (0, "swarm", ["coding", "visual"]))
        self.assertEqual(plan["discussion"]["decision"], "pending")
        self.assertEqual((workers["status"], workers["dispatched"], workers["count"]),
                         ("proposed", False, 2))
        self.assertEqual(workers["assignments"], [
            {"task": "coding", "client": "claude-code", "model": "claude-fable-5-2", "effort": "high"},
            {"task": "visual", "client": "antigravity", "command": "agy"}])

    def test_agy_only(self):
        proposal = agents.plan("bugfix", agy_tasks="regression test")
        self.assertEqual(proposal["mode"], "quick")
        self.assertEqual(proposal["workers"]["assignments"], [
            {"task": "regression test", "client": "antigravity", "command": "agy"}])
        self.assertNotIn("discussion", proposal)
        pair = agents.plan("feature", agy_tasks=["icon", "preview"], design=True)
        self.assertEqual(pair["mode"], "swarm")
        self.assertEqual([a["client"] for a in pair["workers"]["assignments"]], ["antigravity"] * 2)

    def test_agy_conflicts_and_invalid_routes(self):
        for args in (["feature", "--task", " icon "], ["bugfix", "--mode", "research"],
                     ["feature", "--mode", "standard", "--task", "another"],
                     ["feature", "--agy-task", " "], ["release"], ["research"], ["architecture-review"]):
            with self.subTest(args=args), self.assertRaises(SystemExit) as caught:
                run("plan", *args, "--agy-task", "icon")
            self.assertEqual(caught.exception.code, 2)

    def test_planning_starts_nothing(self):
        blocked = AssertionError("planner must stay offline")
        with mock.patch("subprocess.Popen", side_effect=blocked), \
                mock.patch("os.system", side_effect=blocked), \
                mock.patch("socket.socket", side_effect=blocked):
            code, out = run("plan", "bugfix", "--task", "parser", "--task", "exporter")
            _, mixed = run("plan", "feature", "--design", "--task", "parser", "--agy-task", "icon")
            self.assertIs(json.loads(mixed)["discussion"]["dispatched"], False)
            self.assertIs(json.loads(mixed)["workers"]["dispatched"], False)
        self.assertEqual(code, 0)
        workers = json.loads(out)["workers"]
        self.assertIs(workers["dispatched"], False)
        self.assertEqual(workers["status"], "proposed")


if __name__ == "__main__":
    unittest.main()
