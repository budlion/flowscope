"""The Mac launcher owns a private pipe, one loopback endpoint and a temporary demo."""
import contextlib
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.parse import urlsplit


ENTRY = Path(__file__).resolve().parents[1] / "src" / "fs_team_preview.py"


class Preview(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.env = dict(PATH=os.environ["PATH"], HOME=str(self.home), TMPDIR=str(self.home),
                        GIT_CONFIG_NOSYSTEM="1", LANG="en_US.UTF-8")

    @contextlib.contextmanager
    def launch(self, *args):
        with subprocess.Popen(
            [sys.executable, "-IB", str(ENTRY), *args], env=self.env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, cwd=self.home,
        ) as child:
            try:
                url = urlsplit(child.stdout.readline().decode().strip())
                self.assertEqual(url.hostname, "127.0.0.1")
                self.assertTrue(url.fragment)
                self.port = url.port
                self.headers = {"Authorization": "Bearer " + url.fragment,
                                "Origin": "http://" + url.netloc, "Content-Type": "application/json"}
                yield
            finally:
                child.stdin.close()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    raise
                self.assertEqual(child.returncode, 0)

    def request(self, cmd=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        with contextlib.closing(conn):
            if cmd:
                conn.request("POST", "/command", json.dumps(cmd), self.headers)
            else:
                conn.request("GET", "/state", headers=self.headers)
            response = conn.getresponse()
            self.assertEqual(response.status, 200)
            return json.loads(response.read())

    def wait_stage(self, step):
        for _ in range(100):
            tasks = self.request()["tasks"]
            if len(tasks) == 2 and all(step in t["ready"] for t in tasks):
                return tasks
            time.sleep(0.12)
        self.fail("Sample failed to reach " + step)

    def test_synthetic_workers_and_parent_exit(self):
        with self.launch():
            self.assertEqual(self.request()["preview"], "sample")
            for task in self.wait_stage("approve"):
                self.request(dict(op="approve", id=task["id"], request=task["id"],
                                  seq=task["seq"], rev=task["rev"]))
            self.wait_stage("integrate")
            self.assertTrue(all(r["session"] == "sample" for r in self.request()["runs"]))
        self.assertFalse(list(self.home.glob("relaycomb-sample-*")))
        self.assertFalse((self.home / ".config").exists())
        with self.assertRaises(OSError):
            self.request()

    def init_project(self):
        for args in (["init", "-q"], ["commit", "--allow-empty", "-qm", "initial"]):
            subprocess.run(["git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                            *args], cwd=self.home, env=self.env, check=True)

    def test_real_project_starts_idle_without_samples(self):
        self.init_project()
        with self.launch(str(self.home), "0"):
            state = self.request()
            self.assertEqual(state["preview"], "project")
            self.assertFalse(state["execute"])
            self.assertEqual(state["tasks"], [])
            self.assertNotIn("remaining", state)
            self.assertNotIn("freeCalls", state)

    def test_execute_enables_only_an_explicit_project_and_starts_idle(self):
        self.init_project()
        stub = self.home / "claude"
        stub.write_text("#!/bin/sh\nexit 1\n")
        stub.chmod(0o700)
        self.env["PATH"] = str(self.home) + os.pathsep + self.env["PATH"]
        with self.launch(str(self.home), "--execute"):
            state = self.request()
            self.assertEqual("project", state["preview"])
            self.assertTrue(state["execute"])
            self.assertFalse(state["runs"])
            self.assertNotIn("remaining", state)
            self.assertNotIn("freeCalls", state)

    def test_numeric_grants_cannot_enable_execution_or_fall_back_to_sample(self):
        self.init_project()
        for grant in ("1", "100", "101"):
            with self.subTest(grant=grant):
                result = subprocess.run(
                    [sys.executable, "-IB", str(ENTRY), str(self.home), grant],
                    env=self.env, cwd=self.home, stdin=subprocess.DEVNULL, capture_output=True, timeout=10,
                )
                self.assertEqual(b"project", result.stdout.strip())
