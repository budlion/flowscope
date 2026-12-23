"""Synthetic, isolated Git fixtures for the path-free team composer."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_team_scope as scope
from fs_team_worker import source


class TeamScope(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.git("init", "-q", "--template=")
        self.commit()

    def git(self, *args):
        return subprocess.check_output(
            ["git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
             "-c", "user.name=Sample", "-c", "user.email=dev@example.invalid", *args],
            cwd=self.root,
        )

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "scope", "--allow-empty")
        self.base = self.git("rev-parse", "HEAD").decode().strip()

    def put(self, name, value="example"):
        target = self.root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(value)

    def plan(self, picks=None):
        return scope.plan(self.root, self.base, "T-1", "增加搜索", picks)

    def test_empty_initial_commit_and_untracked_collision(self):
        first = self.plan()
        self.put(first["core"][0])
        second = self.plan()
        self.assertNotEqual(first["core"], second["core"])
        self.assertEqual(second["ui"], first["ui"])
        self.assertEqual([None, None], list(source(
            self.root, self.base, second["core"] + second["ui"]
        ).values()))
        self.assertEqual(scope.catalog(self.root, self.base), [])

    def test_existing_project_without_opt_in_is_metadata_only(self):
        self.put("server/main.py")
        self.put("web/Reader.tsx")
        self.commit()
        with patch.object(scope, "git", wraps=scope.git) as read:
            files = self.plan()
        self.assertEqual(files, {"core": ["server/T1SearchCore.py"], "ui": ["web/T1SearchView.tsx"]})
        read.assert_called_once_with(self.root, "ls-tree", "-rz", "--full-tree", self.base)
        self.assertEqual(self.git("status", "--porcelain"), b"")

    def test_frontend_only_reuses_framework_and_avoids_tracked_names(self):
        self.put("app/Home.tsx")
        self.put("app/T1SearchView.tsx")
        self.commit()
        request = self.plan()
        self.assertEqual(request["core"], ["app/T1SearchCore.ts"])
        self.assertEqual(request["ui"], ["app/T1SearchView2.tsx"])
        self.assertNotEqual(request, scope.plan(self.root, self.base, "T-2", "增加搜索"))

    def test_catalog_and_manual_selection_share_exclusions(self):
        for name in ("server/main.py", "secret.py", "store/apiKey.ts", ".env.js",
                     ".gitdata/main.js", "dist/bundle.js", "nested/token.js", "a.pem"):
            self.put(name)
        (self.root / "alias.py").symlink_to("server/main.py")
        self.commit()
        self.put("untracked.py")
        self.assertEqual(scope.catalog(self.root, self.base), ["server/main.py"])
        for path in ("alias.py", "untracked.py", "secret.py", "dist/bundle.js", "../test.js", "a.pem", 1):
            with self.assertRaises(ValueError):
                self.plan({"ui": [path]})
        with self.assertRaises(ValueError):
            self.plan({"core": ["server/main.py"], "ui": ["server/main.py"]})
        picked = self.plan({"core": ["server/main.py"]})
        self.assertEqual(picked["core"], ["server/main.py"])
        self.assertIsNone(source(self.root, self.base, picked["ui"])[picked["ui"][0]])

    def test_secret_untracked_parent_and_replaced_symlink(self):
        self.put("src/main.kt")
        self.commit()
        (self.root / "src").rename(self.root / "moved")
        (self.root / "src").symlink_to("moved")
        self.assertEqual(scope.catalog(self.root, self.base), [])
        self.assertFalse(self.plan()["core"][0].startswith("src/"))
        with self.assertRaises(ValueError):
            self.plan({"core": ["src/main.kt"]})

    def test_selection_limits_case_insensitive_search_and_overflow(self):
        for n in range(65):
            self.put(f"module{n}.py")
        self.put("a.py", "x" * 30000)
        self.put("b.py", "y" * 20000)
        self.put("large.py", "y" * 48001)
        self.commit()
        self.assertEqual(len(scope.catalog(self.root, self.base)), 60)
        self.assertEqual(scope.catalog(self.root, self.base, "MODULE64"), ["module64.py"])
        for picks in ({"ui": ["large.py"]}, {"core": ["a.py"], "ui": ["b.py"]},
                      {"core": [f"module{n}.py" for n in range(11)]}, [], {"extra": []}):
            with self.assertRaises(ValueError):
                self.plan(picks)
        with self.assertRaises(ValueError):
            scope.catalog(self.root, "--help")
