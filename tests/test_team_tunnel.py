"""Synthetic HTTPS trust root, real local TLS sockets, no external network or service tokens."""

import asyncio
import os
from pathlib import Path
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_team_tunnel as tunnel


def secret():
    return secrets.token_urlsafe(32).encode()


def browser_get(port, path="/state"):
    return f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n".encode()


class Boundaries(unittest.IsolatedAsyncioTestCase):
    async def test_no_other_methods_targets_origins_or_opaque_streams(self):
        valid = browser_get(8765)
        for target in ("/", "/learning.js", "/setup.css", "/command.js", "/summary", "/archive/42"):
            reader = asyncio.StreamReader()
            reader.feed_data(browser_get(8765, target))
            self.assertIn(target.encode(), await tunnel.request(reader, 8765))
        bad = [
            browser_get(7777),
            browser_get(8765, "/../state"),
            browser_get(8765, "/state?proxy=123"),
            browser_get(8765, "http://example.invalid"),
            b"CONNECT a:1 HTTP/1.1\r\n\r\n",
            valid.replace(b"Host:", b"Host: a\r\nHost:"),
            valid.replace(b"Host:", b"Origin: http://example.invalid\r\nHost:"),
            valid.replace(b"Host:", b"Transfer-Encoding: chunked\r\nHost:"),
            valid.replace(b"Host:", b"Upgrade: websocket\r\nHost:"),
            valid.replace(b"GET /state", b"POST /command"),
            valid + valid,
            b"not HTTP\r\n\r\n",
        ]
        with patch.object(tunnel.asyncio, "open_connection") as connection:
            for payload in bad:
                with self.assertRaises(tunnel.FAILURES):
                    await tunnel.forward(payload, 8765)
            connection.assert_not_called()

    async def test_configuration_boundaries(self):
        for address in ("https://relay.invalid:443", "user@domain:443", "host:0", "a/b:12", "host:65536"):
            with self.assertRaises(ValueError):
                tunnel.address(address)
        self.assertEqual(("server.example.com", 443), tunnel.address("server.example.com:443"))
        for args in ((0, 1, 1, 1), (1, 0, 1, 1), (1, 1, 0, 1), (1, 1, 1, 17)):
            with self.assertRaises(ValueError):
                tunnel.Relay(*args)
        with patch.object(tunnel.time, "monotonic", return_value=1):
            rate = tunnel.Rate(1)
            rate.take()
            with self.assertRaises(ValueError):
                rate.take()


@unittest.skipUnless(shutil.which("openssl"), "Local TLS certificate generation requires openssl")
class TLS(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cls.cert, cls.key, conf = (Path(directory.name) / name for name in ("test.pem", "test.key", "test.cnf"))
        conf.write_text(
            "[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n"
            "[ext]\nsubjectAltName=DNS:localhost\nbasicConstraints=critical,CA:TRUE\n"
            "keyUsage=critical,keyCertSign,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n"
            "subjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid:always\n"
        )
        subprocess.run(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-days",
                "1",
                "-config",
                str(conf),
                "-keyout",
                str(cls.key),
                "-out",
                str(cls.cert),
            ],
            check=True,
            capture_output=True,
        )

    async def asyncSetUp(self):
        self.token = secret()
        self.sockets = []
        self.processes = []
        self.connections = []
        self.tasks = []
        self.requests = []
        self.relay = tunnel.Relay(max_sessions=2, timeout=10, rate=60, concurrency=8)
        self.server = await self.relay.listen("127.0.0.1", 0, self.cert, self.key)
        self.server_addr = "localhost:" + str(self.server.sockets[0].getsockname()[1])
        self.trust = patch.dict(os.environ, SSL_CERT_FILE=str(self.cert))
        self.trust.start()
        self.addCleanup(self.trust.stop)

    async def asyncTearDown(self):
        for proc in self.processes:
            if proc.returncode is None:
                proc.stdin.close()
                await asyncio.wait_for(proc.wait(), 4)
        for link in self.connections:
            await link.close()
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        for server in self.sockets + [self.server]:
            server.close()
            await server.wait_closed()
        await self.wait_until(lambda: self.relay.connected == 0)
        self.assertFalse(self.relay.rooms)

    async def wait_until(self, condition):
        async def poll():
            while not condition():
                await asyncio.sleep(0.01)

        await asyncio.wait_for(poll(), 4)

    async def client(self, role, port, token=None):
        link = await tunnel.connect(role, self.server_addr, port, token or self.token)
        self.connections.append(link)
        return link

    async def process(self, role, port):
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            "-ISB",
            tunnel.__file__,
            role,
            self.server_addr,
            str(port),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        self.processes.append(proc)
        proc.stdin.write(self.token + b"\n")
        await proc.stdin.drain()
        ready = await asyncio.wait_for(proc.stdout.readline(), 5)
        self.assertEqual(b"READY\n", ready)
        return proc

    async def application(self, reader, writer):
        try:
            req = await reader.readuntil(b"\r\n\r\n")
            path = req.split(b" ")[1]
            if path == b"/command":
                req += await reader.readexactly(2)
            self.requests.append(req)
            # Distinct completion order demonstrates request/response correlation.
            if path == b"/archive/1":
                await asyncio.sleep(0.08)
            writer.write(b"HTTP/1.0 200 OK\r\nContent-Length: %d\r\n\r\n" % len(path) + path)
            await writer.drain()
        finally:
            writer.close()

    async def exchange(self, port, data):
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        try:
            writer.write(data)
            await writer.drain()
            return await asyncio.wait_for(reader.read(), 5)
        finally:
            writer.close()

    async def test_host_process_browser_http_concurrency_and_eof_cleanup(self):
        web = await asyncio.start_server(self.application, "127.0.0.1", 0)
        self.sockets.append(web)
        port = web.sockets[0].getsockname()[1]
        proc = await self.process("host", port)
        join = await self.client("join", port)
        self.tasks.append(asyncio.create_task(join.receive()))
        # Both test devices share the loopback namespace. The browser uses a test-only ephemeral
        # listener but sends the same HTTP authority that host and join negotiate in production.
        listener = await asyncio.start_server(join.browser, "127.0.0.1", 0)
        self.sockets.append(listener)
        local = listener.sockets[0].getsockname()[1]
        paths = [f"/archive/{i}" for i in range(1, 7)]
        results = await asyncio.gather(*(self.exchange(local, browser_get(port, path)) for path in paths))
        self.assertEqual(paths, [r.split(b"\r\n\r\n")[1].decode() for r in results])
        auth = f"127.0.0.1:{port}"
        request = (
            f"POST /command HTTP/1.1\r\nHost: {auth}\r\nOrigin: http://{auth}\r\n"
            "Authorization: Bearer fixture\r\nContent-Type: application/json\r\nContent-Length: 2\r\n"
            "Cookie: never-forward-this\r\n\r\n{}"
        ).encode()
        self.assertTrue((await self.exchange(local, request)).endswith(b"/command"))
        self.assertNotIn(b"Cookie", self.requests[-1])
        self.assertIn(b"authorization: Bearer fixture", self.requests[-1])
        proc.stdin.close()
        await asyncio.wait_for(proc.wait(), 4)
        await self.wait_until(lambda: not self.relay.rooms and self.tasks[0].done())
        self.assertEqual(b"", await proc.stdout.read())
        self.assertNotIn(self.token, await proc.stderr.read())

    async def test_occupied_port_keeps_invitation(self):
        async with await asyncio.start_server(lambda r, w: w.close(), tunnel.LOOPBACK, 0) as busy:
            port = busy.sockets[0].getsockname()[1]
            with patch.object(tunnel, "connect") as connect:
                with self.assertRaises(OSError):
                    await tunnel.endpoint("join", self.server_addr, port, self.token)
                connect.assert_not_called()

    async def test_join_process_releases_listener_when_host_leaves(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        host = await self.client("host", port)
        proc = await self.process("join", port)
        exchange = asyncio.create_task(self.exchange(port, browser_get(port)))
        self.tasks.append(exchange)
        key, size = await asyncio.wait_for(tunnel.header(host.reader, tunnel.REQUEST_LIMIT), 4)
        self.assertIn(b"GET /state", await host.reader.readexactly(size))
        await tunnel.send(host.writer, key, tunnel.FAILURE)
        self.assertEqual(tunnel.FAILURE, await exchange)
        await host.close()
        await asyncio.wait_for(proc.wait(), 4)
        with self.assertRaises(OSError):
            await asyncio.open_connection("127.0.0.1", port)
        self.assertNotIn(self.token, await proc.stderr.read())

    async def test_wrong_token_or_port_replay_and_session_limit(self):
        host = await self.client("host", 8000)
        for role, port, token in (
            ("join", 8000, secret()),
            ("join", 8001, self.token),
            ("host", 8000, self.token),
        ):
            with self.assertRaises(tunnel.FAILURES):
                await self.client(role, port, token)
        join = await self.client("join", 8000)
        with self.assertRaises(tunnel.FAILURES):
            await self.client("join", 8000)
        await self.client("host", 8002, secret())
        with self.assertRaises(tunnel.FAILURES):
            await self.client("host", 8003, secret())
        self.assertEqual(2, len(self.relay.rooms))
        await join.close()
        self.assertEqual(b"", await asyncio.wait_for(host.reader.read(), 4))
        await self.wait_until(lambda: len(self.relay.rooms) == 1)

    async def test_certificate_must_be_trusted_and_match_hostname(self):
        # The deliberately interrupted server handshake emits an asyncio diagnostic
        # only in debug mode. The client must report the actual verification error.
        loop = asyncio.get_running_loop()
        self.addCleanup(loop.set_debug, loop.get_debug())
        loop.set_debug(False)
        with patch.dict(os.environ):
            os.environ.pop("SSL_CERT_FILE", None)
            with self.assertRaises(ssl.SSLCertVerificationError):
                await self.client("host", 8111)
        with self.assertRaises(ssl.SSLCertVerificationError):
            await tunnel.connect("host", self.server_addr.replace("localhost", "127.0.0.1"), 8111, self.token)
        self.assertFalse(self.relay.rooms)

    async def test_serve_process_and_idle_timeout(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        server = await asyncio.create_subprocess_exec(
            sys.executable,
            "-ISB",
            tunnel.__file__,
            "serve",
            "--listen",
            f"127.0.0.1:{port}",
            "--cert",
            str(self.cert),
            "--key",
            str(self.key),
            "--max-sessions",
            "1",
            "--timeout",
            "1",
            "--rate",
            "10",
            "--concurrency",
            "2",
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            self.assertEqual(b"READY\n", await asyncio.wait_for(server.stdout.readline(), 5))
            self.server_addr = f"localhost:{port}"
            host = await self.client("host", 8123)
            join = await self.client("join", 8123)
            self.assertEqual(2, join.limit)
            self.assertEqual(b"", await asyncio.wait_for(host.reader.read(), 4))
            self.assertEqual(b"", await asyncio.wait_for(join.reader.read(), 4))
            # Timed-out sessions no longer occupy the sole slot.
            await self.client("host", 8124, secret())
        finally:
            if server.returncode is None:
                server.terminate()
            await asyncio.wait_for(server.wait(), 4)
        self.assertEqual(b"", await server.stdout.read())
        self.assertNotIn(self.token, await server.stderr.read())

    async def test_server_enforces_concurrency_for_an_uncooperative_client(self):
        self.relay.limit = 1
        host = await self.client("host", 8080)
        join = await self.client("join", 8080)
        await tunnel.send(join.writer, 1, browser_get(8080))
        key, size = await asyncio.wait_for(tunnel.header(host.reader, tunnel.REQUEST_LIMIT), 4)
        self.assertEqual(1, key)
        await host.reader.readexactly(size)
        # The first request is still open and has no response. A second is over budget.
        await tunnel.send(join.writer, 2, browser_get(8080))
        self.assertEqual(b"", await asyncio.wait_for(host.reader.read(), 4))
        await self.wait_until(lambda: not self.relay.rooms)


if __name__ == "__main__":
    unittest.main()
