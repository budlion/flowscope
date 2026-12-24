"""Dedicated local team workbench. No route in the viewer accepts work commands."""

import argparse
import contextlib
import fcntl
import hashlib
import http.server
import json
import os
from pathlib import Path
import secrets
import threading
import webbrowser
from fs_team_control import Control, SPECIAL, remote_allowed

from fs_sync import config_dir
from fs_team_store import Store, clean, encode, require
from fs_team_worker import Transport, git, head
from fs_team_scope import catalog
from fs_team_skills import suggest
from fs_team_roles import preview as preview_role
from fs_team_profiles import workflows

UI = Path(__file__).resolve().parents[1] / "ui" / "team"
ASSETS = {
    "/delivery.js": ("delivery.js", "text/javascript"),
    "/delivery.css": ("delivery.css", "text/css"),
    "/marked.esm.js": ("marked.esm.js", "text/javascript"),
    "/Marked-LICENSE.txt": ("Marked-LICENSE.txt", "text/plain"),
    "/ask.css": ("ask.css", "text/css"),
    "/ask.js": ("ask.js", "text/javascript"),
    "/ask-data.js": ("ask-data.js", "text/javascript"),
    "/setup.css": ("setup.css", "text/css"),
    "/setup.js": ("setup.js", "text/javascript"),
    "/learning.css": ("learning.css", "text/css"),
    "/learning.js": ("learning.js", "text/javascript"),
    "/command.css": ("command.css", "text/css"),
    "/command.js": ("command.js", "text/javascript"),
    "/": ("page.html", "text/html"),
    "/directory.js": ("directory.js", "text/javascript"),
    "/client.js": ("client.js", "text/javascript"),
    "/graph.js": ("graph.js", "text/javascript"),
    "/graph.css": ("graph.css", "text/css"),
    "/app.css": ("app.css", "text/css"),
    "/studio.css": ("studio.css", "text/css"),
    "/brief.css": ("brief.css", "text/css"),
    "/brief.js": ("brief.js", "text/javascript"),
}


class Host:
    """Bounded scheduler. Holds one project lock until all owned processes have stopped."""

    def __init__(self, store, transport=None, calls=0):
        self.store = store
        self.control = Control(self)
        self.transport = transport
        if hasattr(transport, "bins"):
            store.available = {tool for tool, binary in transport.bins.items() if binary}
        self.remaining = calls
        self.events = {}
        self.planning = threading.Lock()
        self.closed = threading.Event()
        self.wake = threading.Event()
        self.thread = threading.Thread(target=self.loop, daemon=True)

    def start(self):
        self.store.recover()
        if self.transport:
            self.thread.start()

    def close(self):
        self.closed.set()
        if self.control.worker:
            self.control.worker.join()
        self.wake.set()
        if self.thread.is_alive():
            self.thread.join()
        for stop, thread in list(self.events.values()):
            stop.set()
            thread.join()

    def process(self, run, stop):
        key = run["id"]
        try:
            if run["stage"] != "chat" and not self.store.on_baseline(run["base"]):
                self.store.finish(key, error="Git 基线变化，未调用工具。请恢复原提交或建立新需求。")
                return
            if stop.is_set():
                self.store.finish(key, error="已停止")
                return
            text, session = self.transport.call(
                run["tool"],
                run["stage"],
                json.loads(run["input"]),
                key,
                lambda pid: self.store.started(key, pid),
                stop,
            )
            self.store.finish(key, text, session)
        except Exception as err:
            # Provider errors can contain command lines, paths or data. Never mirror those.
            self.store.finish(
                key, error="工具未完成，请检查本机登录、可用额度或超时设置 · " + type(err).__name__
            )
        finally:
            self.wake.set()

    def loop(self):
        while not self.closed.is_set():
            self.wake.clear()
            for key, (stop, thread) in list(self.events.items()):
                if not thread.is_alive():
                    del self.events[key]
                    continue
                with self.store.lock:
                    if (
                        self.store.db.execute("SELECT status FROM runs WHERE id=?", (key,)).fetchone()[0]
                        == "stopping"
                    ):
                        stop.set()
            while self.remaining and not self.closed.is_set():
                with self.store.lock:
                    if not self.remaining:
                        break
                    run = self.store.reserve()
                    if not run:
                        break
                    self.remaining -= 1
                stop = threading.Event()
                thread = threading.Thread(target=self.process, args=(run, stop), daemon=True)
                self.events[run["id"]] = (stop, thread)
                thread.start()
            self.wake.wait(1)

    def free_calls(self):
        with self.store.lock:
            return max(0, self.remaining - self.store.db.execute(
                "SELECT COUNT(*) FROM runs WHERE status='queued'"
            ).fetchone()[0])

    def command(self, p, remote=False):
        require(isinstance(p,dict) and isinstance(p.get("op"),str))
        if remote:
            require(remote_allowed(p, self.control.allow_run),"请在项目主机执行这项操作")
        if p["op"] in SPECIAL:
            return self.control.command(p,remote)
        if p.get("op") in ("catalog", "workflows"):
            root = self.store.root
            base = head(root)
            if p["op"] == "workflows":
                return dict(base=base, workflows=workflows(root, base))
            return dict(files=catalog(root, base, p.get("query", "")), base=base)
        if p.get("op") == "rolePreview":
            clean(p.get("text"), 1200)
            tool = p.get("tool")
            if not tool:
                role=preview_role(p.get("text"), None, None)
                return dict(role=role,suggested=suggest(role["title"]))
            require(self.planning.acquire(blocking=False), "已有角色解析进行中")
            try:
                with self.store.lock:
                    require(self.transport and self.free_calls() and tool in self.store.available
                            and getattr(self, "preview", "") != "sample", "请开启调用或使用本地提取")
                    self.remaining -= 1
                    self.store.version = secrets.token_hex(16)
                role=preview_role(p.get("text"), tool, self.transport, self.closed)
                return dict(role=role,suggested=suggest(role["title"]))
            finally:
                self.planning.release()
        if p.get("op") == "trial":
            return self.store.trial(p.get("text"))
        with self.store.lock:
            observe = not remote and self.control.engines and p["op"] in ("ask", "reject")
            if observe:
                from fs_team_learning import items
                known = {x["id"] for x in items(self.store.db)}
            result = self.store.change(p, self.transport is not None, budget=self.remaining)
            if observe:
                self.control.inspect_new(known)
        self.wake.set()
        return dict(id=result)


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def answer(self, status, data, mime="application/json"):
        body = encode(data).encode() if mime == "application/json" else data
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        )
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self, write):
        s = self.server
        try:
            if self.headers.get_all("Host") != [s.authority]:
                return self.answer(403, {})
            if not write and self.path in ASSETS:
                name, mime = ASSETS[self.path]
                content = (UI / name).read_bytes()
                if self.path == "/":
                    content = content.replace(b"<!--symbols-->", (UI / "marks.svg").read_bytes())
                return self.answer(200, content, mime)
            token = self.headers.get("Authorization", "")
            if not token.isascii():
                return self.answer(403, {})
            remote = s.host.control.remote(token)
            owner = remote or secrets.compare_digest(token, "Bearer " + s.owner)
            if not owner and not secrets.compare_digest(token, "Bearer " + s.viewer):
                return self.answer(403, {})
            host = s.host
            if write:
                if (
                    not owner
                    or self.path != "/command"
                    or self.headers.get_all("Origin") != ["http://" + s.authority]
                ):
                    return self.answer(403, {})
                if self.headers.get_content_type() != "application/json" or self.headers.get(
                    "Transfer-Encoding"
                ):
                    return self.answer(415, {})
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 65536:
                    return self.answer(413, {})
                payload = json.loads(self.rfile.read(size))
                if remote:
                    with host.control.guard:
                        if not host.control.remote(token):
                            return self.answer(403, {})
                        result = host.command(payload, remote=True)
                    return self.answer(200, result)
                return self.answer(200, host.command(payload))
            if self.path.startswith("/archive/"):
                if remote:
                    return self.answer(403, {})
                seq = int(self.path[len("/archive/") :])
                return self.answer(200, dict(patch=host.store.archived_patch(seq)))
            if self.path == "/summary":
                return self.answer(200, dict(host.store.summary(), remaining=host.remaining))
            if self.path == "/state":
                with host.store.lock:
                    if self.headers.get("If-None-Match") == host.store.version:
                        self.send_response(304)
                        self.end_headers()
                        return
                    result = host.store.view()
                    if hasattr(host, "preview"):
                        result["preview"] = host.preview
                    if owner and not remote:
                        result["engines"]=dict(host.control.engines)
                    if remote or not owner:
                        result.pop("learning",None)
                        result.pop("duties", None)
                    allow_run = owner and (not remote or host.control.allow_run)
                    result.update(writable=owner, remote=remote, allowRun=allow_run,
                                  execute=bool(host.transport and allow_run), remaining=host.remaining,
                                  freeCalls=host.free_calls(),
                                  queued=host.store.db.execute("SELECT COUNT(*) FROM runs WHERE status='queued'").fetchone()[0])
                return self.answer(200, result)
            return self.answer(404, {})
        except (ValueError, TypeError, KeyError, RecursionError) as exc:
            self.answer(400, {"error": str(exc)[:200] if type(exc) is ValueError else "无效请求"})
        except (OSError, RuntimeError):
            self.answer(500, {"error": "无法完成本地操作"})

    def do_GET(self):
        self.handle_request(False)

    def do_POST(self):
        self.handle_request(True)


def serve(host, port=0):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.host = host
    server.authority = "127.0.0.1:" + str(server.server_port)
    server.owner = secrets.token_urlsafe(32)
    server.viewer = secrets.token_urlsafe(32)
    return server


@contextlib.contextmanager
def project_store(root):
    root = root.resolve()
    require(
        Path(os.fsdecode(git(root, "rev-parse", "--show-toplevel").rstrip(b"\n"))).resolve() == root,
        "请选择 Git 仓库根目录",
    )
    directory = config_dir() / "teams" / hashlib.sha256(os.fsencode(root)).hexdigest()
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(not directory.is_symlink())
    with os.fdopen(
        os.open(directory / "host.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600), "r+"
    ) as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("该项目已有工作台运行") from None
        store = Store(root, directory)
        try:
            yield store
        finally:
            store.db.close()


def main(args):
    parser = argparse.ArgumentParser(
        prog="relaycomb team", description="Local team workbench for a trusted Git project"
    )
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument(
        "--execute",
        action="store_true",
        help="Permit this session to send selected briefs and files to Claude Code and Antigravity",
    )
    parser.add_argument("--max-calls", type=int, help="Required session call limit with --execute")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument(
        "--no-open", action="store_true", help="Print private local access URL instead of opening it"
    )
    parser.add_argument(
        "--viewer-url",
        action="store_true",
        help="Also print a separate private read-only URL for this machine",
    )
    opts = parser.parse_args(args)
    if (
        opts.execute
        and not 1 <= (opts.max_calls or 0) <= 100
        or not opts.execute
        and opts.max_calls is not None
    ):
        parser.error("Specify both --execute and --max-calls 1..100 to enable calls")
    if not 0 <= opts.port <= 65535:
        parser.error("Invalid port")
    with project_store(opts.project) as store:
        host = Host(store, Transport() if opts.execute else None, opts.max_calls or 0)
        with serve(host, opts.port) as server:
            host.start()
            try:
                url = "http://" + server.authority + "/#"
                if opts.no_open or not webbrowser.open(url + server.owner):
                    print("Private operator URL:", url + server.owner, flush=True)
                if opts.viewer_url:
                    print("Private viewer URL:", url + server.viewer, flush=True)
                print("Team workbench · press Ctrl+C to stop", flush=True)
                server.serve_forever()
            finally:
                host.close()
    return 0
