"""Optional, session-scoped APNs alerts. No tokens or task data on disk."""
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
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


def _send(provider, token, count):
    host, topic, cert, key = provider
    alert = {"title": "FlowScope", "body": f"有 {count} 个任务需要关注。点按查看。"}
    payload = json.dumps({"aps": {"alert": alert}}, ensure_ascii=False)
    # Keep the device token out of argv, environment, curl diagnostics and files.
    config = (f'url = "https://{host}/3/device/{token}"\n'
              f'data-binary = {json.dumps(payload, ensure_ascii=False)}\n')
    result = subprocess.run(
        [_CURL, "-q", "--silent", "--http2", "--tlsv1.2", "--proto", "=https",
         "--connect-timeout", "2", "--max-time", "5", "--cert", cert, "--key", key,
         "-H", "Content-Type: application/json", "-H", "apns-push-type: alert",
         "-H", "apns-topic: " + topic, "-H", "apns-expiration: 0",
         "-H", "apns-collapse-id: flowscope-attention", "--output", os.devnull,
         "--write-out", "%{http_code}", "--config", "-"],
        input=config.encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        timeout=6, env={})
    return result.stdout if result.returncode == 0 else None


def _issues(snapshot):
    """Retain only task ids and flags from the relay's already validated snapshot."""
    import monitor
    states = {}
    for row in snapshot["rows"]:
        uid = row["id"]
        op = row.get("ops", {})
        states[uid] = bool(op.get("waiting") or op.get("conflicts") or op.get("retries", 0) >= 5 or
                           op.get("github", {}).get("ci") == "failure" or
                           op.get("github", {}).get("deployment") == "failure" or
                           monitor.issue_paths(snapshot["details"][uid]["nodes"],
                                               snapshot["details"][uid]["events"]))
    return states


@dataclass
class _Subscription:
    token: str
    due: float = 0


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
        if (not sid or not isinstance(data, dict) or set(data) != {"token", "enabled"} or
                type(data["enabled"]) is not bool or not isinstance(data["token"], str) or
                not re.fullmatch(r"(?:[0-9a-f]{2}){1,256}", data["token"])):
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
            self._subscriptions[sid] = _Subscription(token, due)
            return 200

    def _drop(self, sid):
        self._subscriptions.pop(sid, None)
        self._pending.pop(sid, None)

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
            count = sum(flag and prior.get(uid) is False for uid, flag in states.items())
            if not count:
                return
            now = time.monotonic()
            for sid, sub in self._subscriptions.items():
                if now >= sub.due:
                    self._pending[sid] = (sub, count, now, active)
                    sub.due = now + _COOLDOWN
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
                sid = next(iter(self._pending))
                sub, count, queued, active = self._pending.pop(sid)
            try:
                # active() acquires the session lock and may call remove().
                valid = active(sid)
                with self._lock:
                    if self._subscriptions.get(sid) is not sub:
                        continue
                    if not valid:
                        self._drop(sid)
                        continue
                    if time.monotonic() - queued > 30:
                        continue
                status = _send(self._provider, sub.token, count)
                if status == b"410":
                    with self._lock:
                        if self._subscriptions.get(sid) is sub:
                            self._drop(sid)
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
