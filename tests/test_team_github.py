"""Offline checks. Synthetic Git origins only. No GitHub process is ever started."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_team_agents import git
import fs_team_github as gh


class Origin(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        git(self.root, "init", "-q", "--template=")

    def test_only_unambiguous_github_origins(self):
        self.assertEqual("", gh.local_repo(self.root))
        git(self.root, "remote", "add", "origin", "https://github.com/org/repo.git")
        for url in (
            "https://github.com/org/repo.git",
            "git@github.com:org/repo",
            "ssh://git@github.com:22/org/repo.git",
            "ssh://git@github.com/org/repo",
        ):
            git(self.root, "remote", "set-url", "origin", url)
            self.assertEqual("org/repo", gh.local_repo(self.root))
        for url in (
            "https://token@github.com/org/repo",
            "https://github.com.evil.invalid/org/repo",
            "git@evil.invalid:org/repo",
            "http://github.com/org/repo",
            "https://github.com/org/repo?x",
            "https://github.com/org/..",
            "https://github.com/org/name/path",
            "https://github.com/a/%2e",
            "ext::demo",
            "ssh://git@github.com:3022/org/repo",
            "git@github.com:-org/abc",
            "https://github.com/org/repo\nhttps://github.com/org/repo",
        ):
            git(self.root, "config", "remote.origin.url", url)
            self.assertEqual("", gh.local_repo(self.root), url)
        git(self.root, "config", "remote.origin.url", "git@github.com:org/repo")
        git(self.root, "config", "remote.origin.pushurl", "git@github.com:org/other")
        self.assertEqual("", gh.local_repo(self.root))
        git(self.root, "config", "--unset", "remote.origin.pushurl")
        git(self.root, "config", "url.https://other.invalid/.insteadOf", "git@github.com:")
        self.assertEqual("", gh.local_repo(self.root))
        git(self.root, "config", "--add", "remote.origin.url", "git@github.com:org/repo")
        self.assertEqual("", gh.local_repo(self.root))


class FakeGitHub:
    def __init__(self):
        self.metadata = dict(id=4, full_name="org/repo", permissions=dict(admin=True, push=True))
        self.actor = dict(id=7)
        self.policy = dict(enabled=True, allowed_actions="selected", sha_pinning_required=True)
        self.selected = dict(patterns_allowed=["org/*"])
        self.workflow = dict(id=21, path=".github/workflows/build.yml", state="disabled_manually")
        self.puts = []
        self.apply = True

    def __call__(self, path, *, put=False):
        if put:
            self.puts.append(path)
            if path == "repos/org/repo/actions/permissions":
                if self.apply:
                    self.policy["enabled"] = True
            elif path == "repos/org/repo/actions/workflows/21/enable":
                if self.apply:
                    self.workflow["state"] = "active"
            else:
                raise AssertionError(path)
            return
        row = {
            "user": self.actor,
            "repos/org/repo": self.metadata,
            "repos/org/repo/actions/permissions": self.policy,
            "repos/org/repo/actions/permissions/selected-actions": self.selected,
            "repos/org/repo/actions/workflows/build.yml": self.workflow,
        }[path]
        return json.loads(json.dumps(row))


class Actions(unittest.TestCase):
    def setUp(self):
        self.fake = FakeGitHub()
        api = patch.object(gh, "_api", side_effect=self.fake)
        origin = patch.object(gh, "local_repo", return_value="org/repo")
        self.api = api.start()
        self.origin = origin.start()
        self.addCleanup(api.stop)
        self.addCleanup(origin.stop)
        self.host = gh.Actions("/")

    def test_empty_missing_and_invalid_target_are_read_only(self):
        for target in ("../build.yml", "a.yml?ref=master", "/a.yml", "-x", [], None):
            self.assertEqual("blocked", self.host.check(target)["status"])
        self.origin.return_value = ""
        self.assertEqual("missing", self.host.check()["status"])
        self.api.assert_not_called()
        self.origin.return_value = "org/repo"
        self.assertEqual("ready", self.host.check()["status"])
        self.assertNotIn("workflows", str(self.api.call_args_list))
        self.fake.workflow["state"] = "active"
        result = self.host.check("build.yml")
        self.assertEqual(("ready", "", []), (result["status"], result["token"], result["changes"]))
        self.assertFalse(self.fake.puts)

    def test_repo_and_workflow_are_two_separate_confirmations(self):
        self.fake.policy["enabled"] = False
        first = self.host.check("build.yml")
        self.assertEqual("disabled", first["status"])
        self.assertIn("整个", first["changes"][0])
        self.assertFalse(self.fake.puts)
        second = self.host.enable(first["token"])
        self.assertEqual("disabled", second["status"])
        self.assertEqual(["repos/org/repo/actions/permissions"], self.fake.puts)
        self.assertTrue(second["token"])
        self.assertNotEqual(first["token"], second["token"])
        self.assertIn("build.yml", second["changes"][0])
        self.assertEqual("blocked", self.host.enable(first["token"])["status"])
        result = self.host.enable(second["token"])
        self.assertEqual("ready", result["status"])
        self.assertFalse(result["token"])
        self.assertEqual("blocked", self.host.enable(second["token"])["status"])
        self.assertEqual("repos/org/repo/actions/workflows/21/enable", self.fake.puts[-1])
        self.assertEqual(2, len(self.fake.puts))
        self.assertEqual(
            dict(enabled=True, allowed_actions="selected", sha_pinning_required=True), self.fake.policy
        )

    def test_expiry_replay_host_and_repository_switch(self):
        request = self.host.check("build.yml")
        token = request["token"]
        self.assertEqual("blocked", gh.Actions("/").enable(token)["status"])
        with patch.object(gh.time, "monotonic", return_value=float("inf")):
            self.assertEqual("blocked", self.host.enable(token)["status"])
        self.assertEqual("blocked", self.host.enable(token)["status"])
        token = self.host.check("build.yml")["token"]
        self.host.check()
        self.assertEqual("blocked", self.host.enable(token)["status"])
        token = self.host.check("build.yml")["token"]
        self.origin.return_value = "org/other"
        self.assertEqual("blocked", self.host.enable(token)["status"])
        self.assertFalse(self.fake.puts)

    def test_each_piece_of_the_preview_is_bound(self):
        for attr, key, value in (
            ("metadata", "full_name", "other/repo"),
            ("metadata", "id", 19),
            ("metadata", "permissions", dict(push=True)),
            ("actor", "id", 91),
            ("policy", "allowed_actions", "all"),
            ("policy", "sha_pinning_required", False),
            ("selected", "patterns_allowed", ["org/more"]),
            ("workflow", "id", 52),
            ("workflow", "path", ".github/workflows/other.yml"),
            ("workflow", "state", "active"),
        ):
            with self.subTest(attr=attr, key=key):
                token = self.host.check("build.yml")["token"]
                self.assertTrue(token)
                with patch.dict(getattr(self.fake, attr), {key: value}):
                    self.assertEqual("blocked", self.host.enable(token)["status"])
                self.assertEqual("blocked", self.host.enable(token)["status"])
                self.assertFalse(self.fake.puts)

    def test_denied_or_not_manually_disabled(self):
        for state in ("disabled_inactivity", "disabled_fork", "deleted", "unknown"):
            self.fake.workflow["state"] = state
            result = self.host.check("build.yml")
            self.assertEqual(("blocked", ""), (result["status"], result["token"]))
        self.fake.workflow["state"] = "disabled_manually"
        self.fake.metadata["permissions"] = dict(admin=False, push=False)
        self.assertEqual("blocked", self.host.check("build.yml")["status"])
        self.fake.policy["enabled"] = False
        self.assertEqual("blocked", self.host.check()["status"])
        self.fake.metadata["archived"] = True
        self.assertFalse(self.host.check()["token"])
        self.assertFalse(self.fake.puts)

    def test_write_alone_is_not_proof_of_enablement(self):
        self.fake.apply = False
        for enabled in (True, False):
            self.fake.policy["enabled"] = enabled
            token = self.host.check("build.yml")["token"]
            self.assertEqual("blocked", self.host.enable(token)["status"])
            self.assertEqual("blocked", self.host.enable(token)["status"])
        self.assertEqual(2, len(self.fake.puts))


@patch.object(gh.shutil, "which", return_value="/mock/gh")
class Process(unittest.TestCase):
    @patch.object(gh.subprocess, "run")
    def test_static_hostname_noninteractive_and_no_policy_fields(self, run, which):
        run.return_value = subprocess.CompletedProcess([], 0, b"HTTP/2.0 204 No Content\nDate: test\r\n\r\n")
        with patch.dict(os.environ, GH_HOST="other.invalid", GH_DEBUG="api", GH_TOKEN="private"):
            gh._api("repos/org/repo/actions/permissions", put=True)
        args = run.call_args.args[0]
        self.assertEqual(["/mock/gh", "api", "--hostname", "github.com"], args[:4])
        self.assertEqual(["--field", "enabled=true"], args[-2:])
        self.assertNotIn("private", str(args))
        options = run.call_args.kwargs
        self.assertEqual(subprocess.DEVNULL, options["stdin"])
        self.assertEqual(subprocess.DEVNULL, options["stderr"])
        self.assertNotIn("GH_HOST", options["env"])
        self.assertNotIn("GH_DEBUG", options["env"])
        self.assertEqual("1", options["env"]["GH_PROMPT_DISABLED"])
        self.assertFalse(options.get("shell"))

    @patch.object(gh.subprocess, "run")
    def test_http_failures_redirects_and_sensitive_output(self, run, which):
        path = "repos/org/repo/actions/workflows/build.yml"
        for code in (301, 401, 403, 404, 422, 500):
            body = f"HTTP/2.0 {code} Error\n\r\nprivate".encode()
            run.return_value = subprocess.CompletedProcess([], 1, body, b"private")
            with self.assertRaises(gh._Problem) as raised:
                gh._api(path)
            self.assertEqual("missing" if code == 404 else "blocked", raised.exception.status)
            self.assertNotIn("private", str(raised.exception))
        run.side_effect = subprocess.TimeoutExpired("private", 15)
        with self.assertRaises(gh._Problem) as raised:
            gh._api(path)
        self.assertNotIn("private", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
