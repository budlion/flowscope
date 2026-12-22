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

        def post(path, body, *, content=False, **headers):
            con = http.client.HTTPConnection(*server.server_address, timeout=4)
            try:
                if isinstance(body, dict):
                    headers["Content-Type"] = "application/json"
                    body = json.dumps(body)
                else:
                    headers["Content-Type"] = "application/x-www-form-urlencoded"
                con.request("POST", path, body, dict(headers, Host="sync.example.org"))
                reply = con.getresponse()
                return reply.status, reply.read() if content else reply.headers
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
        self.assertEqual(post(path, dict(SUBSCRIBE, routes=True), Cookie=cookie, **params)[0], 200)
        publish(snapshot(1))
        publish(snapshot(2, "失败"))
        self.wait(server.web.push)
        send.assert_called_once()
        self.assertEqual(send.call_args.args[:3], (server.web.push._provider, TOKEN, 1))
        request = {"reference":send.call_args.args[3]}
        self.assertEqual(post(path, request, **params)[0], 401)
        status, body = post(path, request, Cookie=cookie, content=True, **params)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"taskID":"sync.demo.task","node":"/root"})
        publish({"device":"demo","seq":3,"rows":[],"details":{}})
        self.assertEqual(post(path, request, Cookie=cookie, content=True, **params), (404,b"{}"))
        self.assertEqual(post("/logout", "", Cookie=cookie, Origin=origin)[0], 303)
        self.assertFalse(server.web.push._subscriptions)
        self.assertEqual(post(path, SUBSCRIBE, Cookie=cookie, **params)[0], 401)

    @patch.object(fs_push, "_send", return_value=b"200")
    def test_private_notification_reference_is_bound_to_one_subscription(self, send):
        push = self.make_push()
        self.assertEqual(push.subscribe("a", dict(SUBSCRIBE, routes=True)), 200)
        push.updated("demo", snapshot(1), lambda _: True)
        item = snapshot(2, "失败")
        item["details"]["task"]["nodes"][0]["path"] = "/root/review"
        push.updated("demo", item, lambda _: True)
        self.wait(push)
        ref = send.call_args.args[3]
        self.assertRegex(ref, r"^[a-f0-9]{32}$")
        self.assertEqual(push.resolve("b", ref), (404, {}))
        self.assertEqual(push.resolve("a", ref), (200, {"taskID":"sync.demo.task","node":"/root/review"}))
        with patch.object(fs_push.time, "monotonic", return_value=10**15):
            self.assertEqual(push.resolve("a", ref), (404, {}))
        push.remove("a")
        self.assertEqual(push.resolve("a", ref), (404, {}))

    @patch.object(fs_push, "_send_activity", return_value=b"200")
    @patch.object(fs_push, "_activity_auth", return_value="mock.provider.token")
    def test_live_activity_requires_session_opt_in_and_matching_task(self, auth, send):
        push = self.make_push()
        action = {"activity":"ab"*32, "taskID":"sync.demo.task", "enabled":True}
        self.assertEqual(push.subscribe("a", action), 409)
        push.subscribe("a", SUBSCRIBE)
        push.updated("demo", snapshot(1), lambda _: True)
        self.wait(push)
        send.assert_not_called()
        for update in [dict(action, taskID="https://invalid.example"), dict(action, enabled=1),
                       dict(action, activity=TOKEN), dict(action, activity="x"), dict(action, extra=True)]:
            self.assertEqual(push.subscribe("a", update), 400)
        auth.return_value = None
        self.assertEqual(push.subscribe("a", action), 503)
        auth.return_value = "mock.provider.token"
        self.assertEqual(push.subscribe("a", action), 200)
        push.updated("other", snapshot(2), lambda _: True)
        push.updated("demo", snapshot(1), lambda _: True)
        self.wait(push)
        send.assert_not_called()
        push.updated("demo", snapshot(2, "完成"), lambda _: True)
        push.updated("demo", snapshot(3), lambda _: True)
        self.wait(push)
        send.assert_called_once()
        _, token, state = send.call_args.args
        self.assertEqual(token, action["activity"])
        self.assertEqual(state, dict(active=0, completed=1, attention=0, observedAt=state["observedAt"]))
        self.assertEqual(push.subscribe("a", dict(action, enabled=False)), 200)
        self.assertIsNone(push._subscriptions["a"].activity)
        push.subscribe("a", action)
        push.updated("demo", snapshot(4), lambda _: False)
        self.wait(push)
        send.assert_called_once()
        self.assertFalse(push._subscriptions)

    def test_opaque_apns_reference_and_private_live_activity_transport(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True), \
                patch.object(subprocess, "run") as run:
            provider = ("host", "org.example.Flow", "cert", "key")
            run.return_value = subprocess.CompletedProcess([], 0, b"200")
            ref = "a"*32
            fs_push._send(provider, TOKEN, 1, ref)
            body = json.loads(json.loads(run.call_args.kwargs["input"].decode().splitlines()[1].split(" = ", 1)[1]))
            self.assertEqual(set(body), {"aps","flowReference"})
            self.assertEqual(body["flowReference"], ref)
            state = dict(active=2, completed=1, attention=0, observedAt=12345)
            run.reset_mock()
            fs_push._send_activity(provider, TOKEN, state)
            run.assert_not_called()
            path = Path(directory)/"fixture"
            os.environ["FLOWSCOPE_ACTIVITY_JWT"] = str(path)
            path.write_text("sample.mock.token")
            path.chmod(0o644)
            self.assertIsNone(fs_push._activity_auth())
            path.chmod(0o600)
            fs_push._send_activity(provider, TOKEN, state)
            args, opts = run.call_args
            self.assertNotIn(TOKEN, repr(args))
            self.assertNotIn("sample.mock.token", repr(args))
            self.assertIn("apns-topic: org.example.Flow.push-type.liveactivity", args[0])
            self.assertIn("apns-push-type: liveactivity", args[0])
            cmd = opts["input"].decode().splitlines()
            self.assertEqual(cmd[2], 'header = "authorization: bearer sample.mock.token"')
            self.assertEqual(json.loads(json.loads(cmd[1].split(" = ",1)[1])), {"aps":{
                "event":"update","timestamp":12345,"stale-date":12435,"content-state":state}})
            path.write_text('sample.mock.token"\nurl = "https://invalid.example"')
            self.assertIsNone(fs_push._activity_auth())

    @patch.object(fs_push, "_send", return_value=b"200")
    def test_second_failing_node_does_not_route_to_the_first(self, send):
        push = self.make_push()
        push.subscribe("a", dict(SUBSCRIBE, routes=True))
        first = snapshot(1, "失败")
        push.updated("demo", first, lambda _: True)
        second = snapshot(2, "失败")
        nodes = second["details"]["task"]["nodes"]
        nodes.append(dict(nodes[0], path="/root/next"))
        second["rows"][0]["count"] = 2
        push.updated("demo", second, lambda _: True)
        self.wait(push)
        ref = send.call_args.args[3]
        self.assertEqual(push.resolve("a", ref), (200, {"taskID":"sync.demo.task","node":"/root/next"}))
        push.remove("a")
        self.assertEqual(push.resolve("a", ref), (404, {}))

    @patch.object(fs_push, "_send_activity", return_value=b"410")
    @patch.object(fs_push, "_activity_auth", return_value="mock.provider.token")
    def test_activity_rotation_and_expiry_preserve_banner_opt_in(self, auth, send):
        push = self.make_push()
        push.subscribe("a", SUBSCRIBE)
        action = {"activity":"ac"*32, "taskID":"sync.demo.task", "enabled":True}
        new_token = "be"*32
        self.assertEqual(push.subscribe("a", action), 200)
        self.assertEqual(push.subscribe("a", dict(action, activity=new_token)), 200)
        self.assertEqual(push.subscribe("a", dict(action, enabled=False)), 200)
        push.updated("demo", snapshot(1), lambda _: True)
        self.wait(push)
        send.assert_called_once()
        self.assertEqual(send.call_args.args[1], new_token)
        self.assertIsNone(push._subscriptions["a"].activity)
        self.assertEqual(push._subscriptions["a"].token, TOKEN)
