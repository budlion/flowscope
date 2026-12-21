import sys
import unittest
from pathlib import Path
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
