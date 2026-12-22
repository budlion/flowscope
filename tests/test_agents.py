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

    def test_planning_starts_nothing(self):
        blocked = AssertionError("planner must stay offline")
        with mock.patch("subprocess.Popen", side_effect=blocked), \
                mock.patch("os.system", side_effect=blocked), \
                mock.patch("socket.socket", side_effect=blocked):
            code, out = run("plan", "bugfix", "--task", "parser", "--task", "exporter")
        self.assertEqual(code, 0)
        workers = json.loads(out)["workers"]
        self.assertIs(workers["dispatched"], False)
        self.assertEqual(workers["status"], "proposed")


if __name__ == "__main__":
    unittest.main()
