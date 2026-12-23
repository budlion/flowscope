"""Read DSH session files and Antigravity headless streams. Never run a CLI."""
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import stat
from types import SimpleNamespace


_GENERATION = re.compile(r"session(?:\.v([1-9]\d{0,7}))?\.jsonl(?:\.zstd)?$")
_LIMIT = 8_000_000


def _sources(runtime):
    config = Path(os.getenv("RELAYCOMB_CONFIG_DIR") or Path.home()/".config/relaycomb")
    if runtime in ("all", "dsh"):
        # An isolated test or alternate collector home must not silently pull
        # in the signed-in user's default DSH sessions.
        home = os.getenv("DSH_HOME")
        if not home and not any(os.getenv(k) for k in
                                ("CODEX_HOME", "CLAUDE_CONFIG_DIR", "RELAYCOMB_CONFIG_DIR")):
            home = Path.home()/".dsh"
        if home and not (Path(home)/'sessions').is_symlink():
            latest = {}
            root = Path(home)/"sessions"
            for p in root.glob("*/*/session*.jsonl*"):
                match = _GENERATION.fullmatch(p.name)
                if not match or p.parent.is_symlink() or p.parent.parent.is_symlink():
                    continue
                version = int(match[1] or 0)
                if version > latest.get(p.parent, (-1,))[0]:
                    latest[p.parent] = version, p
            for version, path in latest.values():
                yield "dsh", path, version
    for name in ("dsh", "antigravity"):
        if runtime in ("all", name):
            directory = config/"imports"/name
            if directory.parent.is_symlink() or directory.is_symlink():
                continue
            for p in sorted(directory.glob("*.jsonl")):
                yield name, p, None


def _stamp(ms, fallback):
    if type(ms) in (int, float):
        return datetime.fromtimestamp(ms/1000, timezone.utc).isoformat(timespec="milliseconds")
    return fallback


class _Log:
    def __init__(self, runtime, path, version):
        self.runtime, self.path, self.version = runtime, path, version
        self.file_id = None
        self.pos = 0
        self.mtime_ns = None
        self.tail = bytearray()
        self.oversized = False
        self.decoder = None
        self.frame = []
        self.frame_size = 0
        self.session = self.cwd = ""
        self.turns = []
        self.current = None
        self.cli_pending, self.cli_sessions = {}, {}
        self.seen = set()
        self.seed = False
        self.seq = -1

    def _chunks(self, fp):
        if self.path.suffix != ".zstd":
            while chunk := fp.read(65536):
                yield chunk
            return
        # DSH writes consecutive independent frames. Keep only an incomplete
        # decoder across polls, never a decompressed copy of the session.
        from compression import zstd
        while chunk := fp.read(65536):
            while True:
                if self.decoder is None:
                    options = {zstd.DecompressionParameter.window_log_max: 26}
                    self.decoder = zstd.ZstdDecompressor(options=options)
                try:
                    block = self.decoder.decompress(chunk, 65536)
                    self.frame_size += len(block)
                    if self.frame_size > 64 * 1024 * 1024:
                        raise ValueError("Oversized DSH frame")
                    if block:
                        self.frame.append(block)
                except zstd.ZstdError as exc:
                    raise ValueError("Invalid DSH frame") from exc
                if self.decoder.eof:
                    # Only commit complete frames. A truncated checksum must
                    # not make a tool invocation visible between appends.
                    yield from self.frame
                    self.frame.clear()
                    self.frame_size = 0
                    chunk, self.decoder = self.decoder.unused_data, None
                    if not chunk:
                        break
                elif self.decoder.needs_input:
                    break
                else:
                    chunk = b""

    def update(self):
        info = self.path.stat()
        identity = (info.st_dev, info.st_ino)
        if self.file_id == identity and self.pos == info.st_size and self.mtime_ns == info.st_mtime_ns:
            return False
        if self.file_id != identity or info.st_size <= self.pos:
            self.__init__(self.runtime, self.path, self.version)
        self.file_id, self.mtime_ns = identity, info.st_mtime_ns
        # AGY's stream lacks timestamps. Use the writer's file modification
        # time without estimating tool durations.
        fallback = _stamp(info.st_mtime * 1000, "")
        flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
        with os.fdopen(os.open(self.path, flags), "rb") as fp:
            actual = os.fstat(fp.fileno())
            if not stat.S_ISREG(actual.st_mode) or (actual.st_dev, actual.st_ino) != identity:
                raise ValueError("Session file changed")
            fp.seek(self.pos)
            for chunk in self._chunks(fp):
                parts = chunk.split(b"\n")
                for index, part in enumerate(parts):
                    if not self.oversized and len(self.tail) + len(part) <= _LIMIT:
                        self.tail += part
                    else:
                        self.oversized = True
                    if index == len(parts)-1:
                        break
                    line = None if self.oversized else self.tail
                    self.tail, self.oversized = bytearray(), False
                    if line:
                        try:
                            record = json.loads(line)
                            if not isinstance(record, dict):
                                continue
                            if self.runtime == "dsh":
                                self._dsh(record, fallback)
                            else:
                                self._agy(record, fallback)
                        except (ValueError, TypeError, AttributeError, KeyError, OverflowError, RecursionError):
                            continue
            self.pos = fp.tell()
        return True

    def _start(self, number, stamp):
        if self.current:
            self.current["state"] = "静默"
        self.current = dict(start=stamp, last=stamp, state="运行中", events=[], title="",
                            key=str(number), session=self.session, cwd=self.cwd)
        self.turns.append(self.current)
        self.seen.clear()
        self.cli_pending.clear()
        self._emit("启动", "开始执行", stamp)

    def _emit(self, kind, text, stamp):
        turn = self.current
        turn["last"] = stamp
        turn["events"].append(dict(time=stamp, kind=kind, src="/root", dst="", text=text))

    def _finish(self, state, stamp):
        self.current["state"] = state
        if state != "静默":
            self._emit(state, state, stamp)
        self.current = None

    def _tool(self, name, args, key, stamp):
        import monitor
        target = monitor.cli_request(self, self.current, name, args, key, stamp)
        self._emit("工具", target or monitor.clip(name)[:60], stamp)

    def _dsh(self, record, fallback):
        import monitor
        kind = record.get("type")
        if kind == "session":
            if self.session or (self.version is not None and record.get("version") != self.version):
                return
            if not isinstance(record.get("id"), str):
                return
            self.session = record["id"]
            self.cwd = record.get("cwd") if isinstance(record.get("cwd"), str) else ""
            self.seed = bool(record.get("isSeeded"))
            return
        if not self.session:
            return
        data, seq = record.get("data"), record.get("seq")
        if kind == "session/end-seed" and isinstance(data, dict) and data.get("inherited") is True:
            self.seed = False
            self.turns.clear()
            self.current = None
            return
        if self.seed:
            return
        if not isinstance(data, dict) or type(seq) is not int or seq <= self.seq:
            return
        stamp = _stamp(record.get("time"), fallback)
        estimated = type(record.get("time")) not in (int, float)
        self.seq = seq
        if kind == "turn/start" and type(data.get("turn")) is int:
            self._start(data["turn"], stamp)
            self.current["estimated"] = estimated
            return
        if not self.current or ("turn" in data and str(data["turn"]) != self.current["key"]):
            return
        if estimated:
            self.current["estimated"] = True
        if kind == "user/message" and not self.current["title"]:
            content = data.get("content")
            if isinstance(content, list):
                content = " ".join(x["text"] for x in content if isinstance(x, dict) and x.get("type")=="text")
            if isinstance(content, str):
                self.current["title"] = monitor.clip(" ".join(content.split()))[:130]
        elif kind == "tool/call" and isinstance(data.get("name"), str):
            key = data.get("callId")
            if isinstance(key, str) and key not in self.seen:
                self.seen.add(key)
                self._tool(data["name"], data.get("arguments"), key, stamp)
        elif kind == "tool/result":
            msg = data["message"]
            monitor.cli_result(self, msg["toolCallId"], stamp, {}, bool(msg.get("isError")),
                               stdout=msg.get("content"))
        elif kind == "turn/end":
            reason = data["reason"].get("kind")
            self._finish({"completed": "完成", "error": "失败", "aborted": "中断",
                          "interrupted": "中断", "blocked": "中断"}.get(reason, "静默"), stamp)

    def _agy(self, record, stamp):
        import monitor
        kind = record.get("event")
        body = record.get(kind)
        if not isinstance(body, dict):
            return
        # Collectors may put an ISO timestamp on each imported event. File
        # modification time is useful for display but cannot prove containment.
        event_time = monitor.instant(record.get("timestamp") or body.get("timestamp"))
        estimated = event_time is None
        if not estimated:
            stamp = datetime.fromtimestamp(event_time,timezone.utc).isoformat(timespec="microseconds")
        if kind == "init" and isinstance(record.get("conversation_id"), str) and record["conversation_id"]:
            if body.get("conversation_id",record["conversation_id"]) != record["conversation_id"]:
                return
            self.session = record["conversation_id"]
            self.cwd = body.get("cwd") if isinstance(body.get("cwd"), str) else ""
            self._start(len(self.turns)+1, stamp)
            self.current["estimated"] = estimated
            return
        if not self.session or body.get("conversation_id") != self.session:
            return
        if self.current and estimated:
            self.current["estimated"] = True
        if kind == "result" and self.current:
            self._finish({"SUCCESS":"完成", "ERROR":"失败", "CANCELLED":"中断"}.get(body.get("status"), "静默"), stamp)
        if kind != "step_update" or type(body.get("step_index")) is not int:
            return
        step = body.get("step_type")
        if step == "user_input" and not self.current:
            self._start(len(self.turns)+1, stamp)
            self.current["estimated"] = estimated
        if not self.current:
            return
        key = str(body["step_index"])
        if step == "tool":
            info = body.get("tool_info") or {}
            name = body.get("tool_name") or info.get("name")
            if not isinstance(name, str) or info.get("name", name) != name:
                return
            params = info.get("parameters") or {}
            command = params.get("CommandLine") if name=="run_command" else None
            if key not in self.seen and (command or body.get("state") == "DONE"):
                self.seen.add(key)
                self._tool(name, {"command": command, "cwd": params.get("Cwd") or params.get("cwd")}, key, stamp)
            if body.get("state") == "DONE":
                monitor.cli_result(self, key, stamp, {}, "error" in info, stdout=info.get("output"))
        elif step == "agent_response" and body.get("state") == "DONE" and key not in self.seen:
            self.seen.add(key)
            self._emit("进展", "回复已生成", stamp)


class Extra:
    def __init__(self, *, antigravity_only=False):
        self.logs = {}
        self.antigravity_only = antigravity_only

    def scan(self, runtime):
        dirty = False
        seen = set()
        if self.antigravity_only:
            runtime = 'antigravity' if runtime in ('all','antigravity') else None
        for name, path, version in _sources(runtime):
            try:
                if path.is_symlink() or not path.is_file():
                    continue
                log = self.logs.get(path) or _Log(name, path, version)
                dirty = log.update() or dirty
                seen.add(path)
                self.logs[path] = log
            except (OSError, ValueError, ImportError):
                continue
        for path in self.logs.keys() - seen:
            del self.logs[path]
            dirty = True
        return dirty

    def groups(self):
        emitted = set()
        for log in self.logs.values():
            for turn in log.turns:
                session, cwd = turn["session"], turn["cwd"]
                identity = [log.runtime, session, turn["key"]]
                if log.runtime == "antigravity":
                    identity.append(str(log.path))
                uid = log.runtime + "_" + sha256(json.dumps(identity).encode()).hexdigest()[:32]
                if uid in emitted:
                    continue
                emitted.add(uid)
                name = "DSH" if log.runtime == "dsh" else "Antigravity"
                row = dict(id=uid, runtime=log.runtime, project=Path(cwd).name or name, cwd=cwd,
                           title=turn["title"] or f"{name} · 任务 {turn['key']}", start=turn["start"],
                           last=turn["last"], count=1+len(turn.get("cli", ())), active=turn["state"]=="运行中")
                root = SimpleNamespace(pathName="/root", nick="", role="", session=session)
                yield row, [(root, turn)]
