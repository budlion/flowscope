"""Synthetic APNs checks. No requests or credentials leave this process."""
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_push
import fs_server


TOKEN = "a1" * 32
SUBSCRIBE = {"token": TOKEN, "enabled": True}


def snapshot(seq, state="运行中", **ops):
    row = dict(id="task", runtime="codex", title="Private project", project="", cwd="",
               active=state == "运行中", start="", last="", count=1)
    if ops:
        row["ops"] = ops
    node = dict(path="/root", tools=0, state=state, start="", last="", nick="", model="")
    return dict(device="demo", seq=seq, rows=[row], details={"task": dict(nodes=[node], events=[])})


class Push(unittest.TestCase):
    def make_push(self):
        with patch.object(fs_push, "_provider", return_value=("host", "topic", "cert", "key")):
            service = fs_push.Notifications()
        self.addCleanup(service.close)
        return service

    def wait(self, service):
        worker = service._worker
        if worker:
            worker.join(2)
            self.assertFalse(worker.is_alive(), "push worker did not drain")

    def test_explicit_provider_and_private_transport(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True), \
                patch.object(subprocess, "run") as run:
            self.assertIsNone(fs_push._provider())
            self.assertEqual(fs_push.Notifications().subscribe("sid", SUBSCRIBE), 503)
            run.assert_not_called()
            cert, key = Path(directory)/"cert.pem", Path(directory)/"key.pem"
            cert.touch()
            key.touch()
            key.chmod(0o644)
            os.environ.update(FLOWSCOPE_APNS_CERT=str(cert), FLOWSCOPE_APNS_KEY=str(key),
                              FLOWSCOPE_APNS_ENV="sandbox", FLOWSCOPE_APNS_TOPIC="org.example.Fixture")
            self.assertIsNone(fs_push._provider())
            key.chmod(0o600)
            run.return_value = subprocess.CompletedProcess([], 0, b"Features: HTTP1")
            self.assertIsNone(fs_push._provider())
            run.return_value = subprocess.CompletedProcess([], 0, b"Features: HTTP2")
            provider = fs_push._provider()
            self.assertEqual(provider[0], "api.sandbox.push.apple.com")
            os.environ["FLOWSCOPE_APNS_ENV"] = "production"
            self.assertEqual(fs_push._provider()[0], "api.push.apple.com")
            os.environ["FLOWSCOPE_APNS_TOPIC"] = "abc\nxyz"
            self.assertIsNone(fs_push._provider())
            run.return_value = subprocess.CompletedProcess([], 0, b"200")
            self.assertEqual(fs_push._send(provider, TOKEN, 3), b"200")
            args, opts = run.call_args
            self.assertNotIn(TOKEN, repr(args))
            self.assertIn("--http2", args[0])
            self.assertIn("apns-expiration: 0", args[0])
            self.assertEqual(opts["env"], {})
            self.assertEqual(opts["stderr"], subprocess.DEVNULL)
            url, data = opts["input"].decode().splitlines()
            self.assertEqual(url, f'url = "https://api.sandbox.push.apple.com/3/device/{TOKEN}"')
            content = json.loads(json.loads(data.split(" = ", 1)[1]))
            self.assertEqual(content, {"aps": {"alert": {
                "title": "FlowScope", "body": "有 3 个任务需要关注。点按查看。"}}})

    def test_invalid_body_and_session_scoping(self):
        service = self.make_push()
        for data in [None, [], {}, dict(SUBSCRIBE, secret="invalid"), dict(SUBSCRIBE, enabled=1),
                     *(dict(SUBSCRIBE, token=value) for value in ("", "aa\n", "ABC", "zz", "00"*257, [], 7))]:
            self.assertEqual(service.subscribe("sid", data), 400)
        self.assertEqual(service.subscribe("a", SUBSCRIBE), 200)
        self.assertEqual(service.subscribe("a", SUBSCRIBE), 200)
        self.assertEqual(service.subscribe("b", SUBSCRIBE), 200)
        service.remove("a")
        self.assertEqual(list(service._subscriptions), ["b"])
        self.assertEqual(service.subscribe("b", dict(SUBSCRIBE, enabled=False)), 200)
        self.assertFalse(service._subscriptions)
        service.close()
        self.assertFalse(service.enabled)
        self.assertEqual(service.subscribe("b", SUBSCRIBE), 503)

    @patch.object(fs_push, "_send")
    def test_deduplication_concurrent_logout_and_cooldown(self, send):
        push = self.make_push()
        push.subscribe("sid", SUBSCRIBE)

        def logout(sid):
            push.remove(sid)
            return True

        push.updated("demo", snapshot(1, "失败"), lambda _: True)
        push.updated("demo", snapshot(2), lambda _: True)
        push.updated("demo", snapshot(3, waiting=True), logout)
        self.wait(push)
        send.assert_not_called()
        self.assertFalse(push._subscriptions)
        push.subscribe("sid", SUBSCRIBE)
        push.updated("demo", snapshot(4), lambda _: True)
        push.updated("demo", snapshot(5, github={"ci": "failure"}), lambda _: True)
        self.wait(push)
        send.assert_called_once_with(push._provider, TOKEN, 1)
        push.updated("demo", snapshot(5), lambda _: True)
        push.updated("demo", snapshot(4), lambda _: True)
        push.updated("demo", snapshot(6, "中断"), lambda _: True)
        push.updated("demo", snapshot(7), lambda _: True)
        push.updated("demo", snapshot(8, conflicts=2), lambda _: True)
        self.wait(push)
        send.assert_called_once()
        self.assertEqual(push._previous["demo"][0], 8)

    @patch.object(fs_push, "_send", return_value=b"410")
    def test_removed_invalid_token_and_revoked_viewer(self, send):
        push = self.make_push()
        push.subscribe("revoked", SUBSCRIBE)
        push.subscribe("allowed", dict(SUBSCRIBE, token="ff" * 32))
        push.updated("demo", snapshot(1), lambda _: True)
        push.updated("demo", snapshot(2, retries=5), lambda sid: sid == "allowed")
        self.wait(push)
        self.assertFalse(push._subscriptions)
        send.assert_called_once_with(push._provider, "ff"*32, 1)

    @patch.object(fs_push, "_send", return_value=b"200")
    def test_relay_requires_https_session_and_revocation(self, send):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        read, write = fs_server.provision(root, "demo", "Station", init=True)
        reader, writer = [json.loads(p.read_text())["token"] for p in (read, write)]
        origin = "https://sync.example.org"
        with patch.object(fs_push, "_provider", return_value=("host", "topic", "cert", "key")):
            server = fs_server.SyncServer(root/"server.sqlite3", 0, origin)
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, args=(.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)

        def post(path, body, **headers):
            con = http.client.HTTPConnection(*server.server_address, timeout=4)
            try:
                if isinstance(body, dict):
                    headers["Content-Type"] = "application/json"
                    body = json.dumps(body)
                else:
                    headers["Content-Type"] = "application/x-www-form-urlencoded"
                con.request("POST", path, body, dict(headers, Host="sync.example.org"))
                reply = con.getresponse()
                return reply.status, reply.headers
            finally:
                con.close()

        def publish(packet):
            self.assertEqual(post("/v1/snapshots", packet, Authorization="Bearer "+writer)[0], 200)

        status, headers = post("/login", urlencode({"token":reader}), Origin=origin)
        self.assertEqual(status, 303)
        cookie = headers["Set-Cookie"].split(";")[0]
        params = {"X-FlowScope": "push", "Origin": origin}
        path = "/view/push"
        self.assertEqual(post(path, SUBSCRIBE, **params)[0], 401)
        self.assertEqual(post(path, SUBSCRIBE, Cookie=cookie, Origin=origin)[0], 403)
        self.assertEqual(post(path, SUBSCRIBE, Cookie=cookie, **params)[0], 200)
        publish(snapshot(1))
        publish(snapshot(2, "失败"))
        self.wait(server.web.push)
        send.assert_called_once_with(server.web.push._provider, TOKEN, 1)
        self.assertEqual(post("/logout", "", Cookie=cookie, Origin=origin)[0], 303)
        self.assertFalse(server.web.push._subscriptions)
        self.assertEqual(post(path, SUBSCRIBE, Cookie=cookie, **params)[0], 401)
