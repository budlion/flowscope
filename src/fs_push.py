"""Optional, session-scoped APNs alerts. No tokens or task data on disk."""
from dataclasses import dataclass, field
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import threading
import time

_CURL = "/usr/bin/curl"
_HOSTS = {"sandbox": "api.sandbox.push.apple.com", "production": "api.push.apple.com"}
_COOLDOWN = 60


def _provider():
    """Opt in with a certificate, private key, exact app topic and APS environment."""
    host = _HOSTS.get(os.getenv("FLOWSCOPE_APNS_ENV"))
    topic = os.getenv("FLOWSCOPE_APNS_TOPIC", "")
    if not host or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]{0,254}", topic):
        return None
    cert = Path(os.getenv("FLOWSCOPE_APNS_CERT", ""))
    key = Path(os.getenv("FLOWSCOPE_APNS_KEY", ""))
    try:
        if not all(p.is_absolute() and p.is_file() and os.access(p, os.R_OK) for p in (cert, key)):
            return None
        if key.stat().st_mode & 0o077:
            return None
        result = subprocess.run([_CURL, "-q", "--version"], timeout=2, capture_output=True,
                                stdin=subprocess.DEVNULL, env={})
        if result.returncode or b"HTTP2" not in result.stdout.split():
            return None
    except (OSError, subprocess.SubprocessError):
        return None
    return host, topic, str(cert), str(key)


def _deliver(provider, token, body, *, bearer=None):
    host, topic, cert, key = provider
    payload = json.dumps(body, ensure_ascii=False)
    # Secrets go only to curl's stdin. No credentials in argv, logs or temp files.
    config = (f'url = "https://{host}/3/device/{token}"\n'
              f'data-binary = {json.dumps(payload, ensure_ascii=False)}\n')
    if bearer:
        config += f'header = "authorization: bearer {bearer}"\n'
        auth = []
        topic += ".push-type.liveactivity"
        kind = "liveactivity"
    else:
        auth = ["--cert", cert, "--key", key, "-H", "apns-collapse-id: flowscope-attention"]
        kind = "alert"
    result = subprocess.run(
        [_CURL, "-q", "--silent", "--http2", "--tlsv1.2", "--proto", "=https",
         "--connect-timeout", "2", "--max-time", "5", *auth,
         "-H", "Content-Type: application/json", "-H", "apns-push-type: " + kind,
         "-H", "apns-topic: " + topic, "-H", "apns-expiration: 0",
         "--output", os.devnull, "--write-out", "%{http_code}", "--config", "-"],
        input=config.encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        timeout=6, env={})
    return result.stdout if result.returncode == 0 else None


def _send(provider, token, count, reference=None):
    alert = {"title": "FlowScope", "body": f"有 {count} 个任务需要关注。点按查看。"}
    body = {"aps": {"alert": alert}}
    if reference:
        body["flowReference"] = reference
    return _deliver(provider, token, body)


def _activity_auth():
    """An operator-managed, rotating provider token. Never read a signing key."""
    path = os.getenv("FLOWSCOPE_ACTIVITY_JWT", "")
    if not os.path.isabs(path):
        return None
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_size > 4096:
                return None
            value = os.read(fd, 4097).strip().decode("ascii")
            if re.fullmatch(r"[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}", value):
                return value
        finally:
            os.close(fd)
    except (OSError, UnicodeError, ValueError):
        pass
    return None


def _send_activity(provider, token, counters):
    bearer = _activity_auth()
    if not bearer:
        return None
    stamp = counters["observedAt"]
    return _deliver(provider, token, {"aps": {"event": "update", "timestamp": stamp,
                    "stale-date": stamp + 90, "content-state": counters}}, bearer=bearer)


def _issue_paths(data):
    from monitor import issue_paths
    return [path for paths in issue_paths(data["nodes"], data["events"]).values() for path in paths]


def _issues(snapshot):
    """Bounded in-memory identities, never raw events, titles or user prompts."""
    states = {}
    for row in snapshot["rows"]:
        uid = row["id"]
        op = row.get("ops", {})
        data = snapshot["details"][uid]
        paths = _issue_paths(data)
        auto=op.get("automation",{})
        engineering = bool(op.get("waiting") or op.get("conflicts") or op.get("retries", 0) >= 5 or
                           auto.get("unmerged") or any("failure" in check.values() for check in
                           (op.get("github",{}),auto.get("checks",{}),auto.get("actions",{}))))
        affected = {path if len(path) <= 512 else "" for path in paths}
        if engineering:
            affected.add("")
        states[uid] = affected
    return states


@dataclass
class _Activity:
    token: str
    task: str
    due: float = 0


@dataclass
class _Subscription:
    token: str
    due: float = 0
    routes: bool = False
    references: dict = field(default_factory=dict)
    activity: _Activity | None = None


def _token(value):
    return isinstance(value, str) and bool(re.fullmatch(r"(?:[0-9a-f]{2}){1,256}", value))


class Notifications:
    """One bounded worker for all sessions. Network I/O never holds a relay lock."""
    def __init__(self):
        self._provider = _provider()
        self._lock = threading.Lock()
        self._subscriptions = {}
        self._previous = {}
        self._pending = {}
        self._worker = None
        self._closed = False

    @property
    def enabled(self):
        return self._provider is not None and not self._closed

    def subscribe(self, sid, data):
        if not sid or not isinstance(data, dict) or type(data.get("enabled")) is not bool:
            return 400
        if "activity" in data:
            return self._activity(sid, data)
        if (set(data) - {"routes"} != {"token", "enabled"} or
                type(data.get("routes", False)) is not bool or not _token(data["token"])):
            return 400
        token = data["token"]
        with self._lock:
            current = self._subscriptions.get(sid)
            if not data["enabled"]:
                if current and current.token == token:
                    self._drop(sid)
                return 200
            if self._closed or not self._provider:
                return 503
            if current and current.token == token:
                return 200
            if not current and len(self._subscriptions) >= 32:
                return 429
            # The same physical device may log back in before the old cookie expires.
            due = 0
            for other, sub in list(self._subscriptions.items()):
                if sub.token == token:
                    due = sub.due
                    self._drop(other)
            self._drop(sid)
            self._subscriptions[sid] = _Subscription(token, due, data.get("routes", False))
            return 200

    def resolve(self, sid, reference):
        if not isinstance(reference, str) or not re.fullmatch("[0-9a-f]{32}", reference):
            return 400, {}
        with self._lock:
            sub = self._subscriptions.get(sid)
            record = sub.references.get(reference) if sub else None
            if not record or time.monotonic() - record[0] >= 600:
                return 404, {}
            return 200, {"taskID": record[1], "node": record[2]}

    def _activity(self, sid, data):
        if (set(data) != {"activity", "taskID", "enabled"} or not _token(data["activity"]) or
                not isinstance(data["taskID"], str) or
                not re.fullmatch(r"sync\.[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_.-]{1,256}", data["taskID"])):
            return 400
        if data["enabled"] and not _activity_auth():
            return 503
        with self._lock:
            sub = self._subscriptions.get(sid)
            if not sub:
                return 409 if data["enabled"] else 200
            token = data["activity"]
            if data["enabled"]:
                if sub.token == token:
                    return 400
                sub.activity = _Activity(token, data["taskID"], sub.activity.due if sub.activity else 0)
            elif sub.activity and sub.activity.token == token and sub.activity.task == data["taskID"]:
                sub.activity = None
            else:
                return 200
            self._pending.pop((sid, True), None)
            return 200

    def _drop(self, sid):
        self._subscriptions.pop(sid, None)
        self._pending.pop((sid, False), None)
        self._pending.pop((sid, True), None)

    def remove(self, sid):
        with self._lock:
            self._drop(sid)

    def updated(self, device, snapshot, active):
        if not self._provider:
            return
        states = _issues(snapshot)
        with self._lock:
            if self._closed:
                return
            seq, prior = self._previous.get(device, (0, {}))
            if snapshot["seq"] <= seq:
                return
            if device not in self._previous and len(self._previous) >= 8:
                self._previous.pop(next(iter(self._previous)))
            self._previous[device] = (snapshot["seq"], states)
            # Initial, historical and unchanged problems do not cause alerts.
            # A different failing node on an already affected task still matters.
            changed = {uid: paths - prior[uid] for uid, paths in states.items()
                       if uid in prior and not paths.issubset(prior[uid])}
            now = time.monotonic()
            prefix = f"sync.{device}."
            for sid, sub in self._subscriptions.items():
                if changed and now >= sub.due:
                    target = ("", "") if sub.routes else None
                    if sub.routes and len(changed) == 1:
                        uid, paths = next(iter(changed.items()))
                        target = (prefix + uid, next(iter(paths)) if len(paths) == 1 else "")
                    self._pending[sid, False] = (sub, (len(changed), target), now, active)
                    sub.due = now + _COOLDOWN
                activity = sub.activity
                if not activity or now < activity.due or not activity.task.startswith(prefix):
                    continue
                uid = activity.task[len(prefix):]
                if uid not in states:
                    continue
                nodes = snapshot["details"][uid]["nodes"]
                counters = dict(active=sum(n["state"] in ("运行中", "已请求") for n in nodes),
                                completed=sum(n["state"] in ("完成", "已返回") for n in nodes),
                                attention=len(states[uid]), observedAt=int(time.time()))
                self._pending[sid, True] = (activity, counters, now, active)
                activity.due = now + _COOLDOWN
            if self._pending and self._worker is None:
                self._worker = threading.Thread(target=self._drain, name="FlowScope-APNs", daemon=True)
                try:
                    self._worker.start()
                except RuntimeError:
                    self._worker = None
                    self._pending.clear()

    def _drain(self):
        while True:
            with self._lock:
                if not self._pending:
                    self._worker = None
                    return
                key = next(iter(self._pending))
                sid, live = key
                target, data, queued, active = self._pending.pop(key)
            try:
                # active() acquires the session lock and may call remove().
                valid = active(sid)
                with self._lock:
                    sub = self._subscriptions.get(sid)
                    if not sub or (sub.activity if live else sub) is not target:
                        continue
                    if not valid:
                        self._drop(sid)
                        continue
                    if time.monotonic() - queued > 30:
                        continue
                    if not live:
                        count, route = data
                        args = [self._provider, sub.token, count]
                        if route:
                            reference = secrets.token_hex(16)
                            if len(sub.references) >= 10:
                                sub.references.pop(next(iter(sub.references)))
                            sub.references[reference] = (queued, *route)
                            args.append(reference)
                status = (_send_activity(self._provider, target.token, data) if live else _send(*args))
                if status == b"410":
                    with self._lock:
                        if self._subscriptions.get(sid) is sub:
                            if not live:
                                self._drop(sid)
                            elif sub.activity is target:
                                sub.activity = None
            except Exception:
                # Fail closed without printing session, token or certificate details.
                continue

    def close(self):
        with self._lock:
            self._closed = True
            self._subscriptions.clear()
            self._pending.clear()
            self._previous.clear()
            worker = self._worker
        if worker and worker is not threading.current_thread():
            worker.join(timeout=0.25)
