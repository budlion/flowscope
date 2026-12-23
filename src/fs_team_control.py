"""Project-local setup, capability checks and coordinator proposals."""

import secrets
import shutil
import threading
import uuid
import time

import fs_team_github as github
import fs_team_intent as intent
import fs_team_learning as learning
import fs_team_profiles as prof
import fs_team_skills as skills
from fs_team_store import require
from fs_team_worker import head

SPECIAL = {
    "learnEngine",
    "intent",
    "initialize",
    "actionsCheck",
    "actionsEnable",
    "learnModel",
    "shareStart",
    "shareStop",
}
REMOTE = {
    "intent",
    "initialize",
    "rolePreview",
    "ask",
    "auto",
    "run",
    "create",
    "stop",
    "choose",
    "retry",
    "agents",
    "assign",
    "template",
    "workflows",
    "trial",
    "resume",
}


def remote_allowed(p, allow_run=False):
    if not isinstance(p, dict) or p.get("op") not in REMOTE or p.get("picks"):
        return False
    if not allow_run and (
        p.get("auto") or p["op"] not in {"create", "intent", "initialize", "trial", "workflows"}
    ):
        return False
    if p["op"] == "create":
        return "goal" in p and not ({"core", "ui"} & set(p))
    if p["op"] in ("intent", "rolePreview"):
        return not p.get("tool")
    if p["op"] in ("assign", "template", "agents"):
        return bool(p.get("id"))
    return True


class Control:
    def __init__(self, host):
        self.host = host
        self.store = host.store
        self.github = github.Actions(self.store.root)
        self.share = None
        self.allow_run = False
        self.expires = 0
        self.engines = {}
        self.worker = None
        self.guard = threading.RLock()
        self.git_lock = threading.Lock()
        self.pending = None

    def remote(self, token):
        with self.guard:
            if time.monotonic() >= self.expires:
                self.share = None
                self.allow_run = False
            return bool(self.share and secrets.compare_digest(token, "Bearer " + self.share))

    def release(self):
        with self.store.lock:
            return prof.config(self.store.db)["templates"]["release"]

    def initialize(self, remote):
        s = self.store
        sample = getattr(self.host, "preview", None) == "sample"
        with s.lock:
            cfg = prof.config(s.db)
            defaults = s.defaults()
            spec = cfg["templates"]["release"]
        online = not remote and not sample and spec.get("kind") == "git"
        repo = github.local_repo(s.root) if online else ""
        base = head(s.root)
        flows = prof.workflows(s.root, base) if online else []
        checks = [dict(name="Git", status="ready", message="本机提交 " + base[:8])]
        labels = {"claude": "Claude Code", "agy": "Antigravity"}
        found = {k for k in labels if sample or shutil.which(k)}
        roster = []
        for role, t in cfg["templates"].items():
            skill = skills.for_role(role, t)
            roster.append(
                dict(
                    role=prof.GUIDES[role][0] if role in prof.GUIDES else t["name"],
                    skill=skills.SKILLS[skill]["name"],
                    workers="、".join(labels[x] for x in defaults[role]),
                )
            )
        missing = [labels[x] for x in labels if x not in found and any(x in v for v in defaults.values())]
        checks.append(
            dict(
                name="执行成员",
                status="blocked" if missing else "ready",
                message="未找到 " + "、".join(missing)
                if missing
                else "离线模拟"
                if sample
                else "本机已安装所选工具，登录状态在执行时验证",
            )
        )
        checks.append(
            dict(
                name="调用",
                status="ready" if self.host.transport else "skipped",
                message=f"剩余 {self.host.remaining} 次" if self.host.transport else "已关闭，可先登记需求",
            )
        )
        if online:
            msg = (
                "未找到有效的 GitHub origin"
                if not repo
                else (
                    "请先安装 GitHub CLI"
                    if not shutil.which("gh")
                    else "未发现已提交的工作流"
                    if not flows
                    else "缺少选定工作流"
                    if spec.get("target") and spec["target"] not in flows
                    else ""
                )
            )
            checks.append(
                dict(
                    name="GitHub Actions",
                    status="blocked" if msg else "ready",
                    message=msg or f"本地发现 {len(flows)} 个工作流，可检查线上状态",
                )
            )
        else:
            checks.append(
                dict(
                    name="GitHub Actions",
                    status="skipped",
                    message="仅在主机检查" if remote else "离线示例或非 Git 发布",
                )
            )
        return dict(
            project=s.root.name,
            checks=checks,
            git=online,
            repo=repo,
            target=spec.get("target", ""),
            workflows=flows,
            skills=roster,
        )

    def infer(self, p, ctx):
        tool = p.get("tool")
        h = self.host
        require(h.planning.acquire(blocking=False), "已有提炼任务，请稍后再试")
        try:
            with self.store.lock:
                require(
                    h.transport
                    and h.free_calls() > 0
                    and tool in self.store.available
                    and getattr(h, "preview", "") != "sample",
                    "请先开启可用工具或选择本地模式",
                )
                h.remaining -= 1
                self.store.version = secrets.token_hex(16)
            try:
                text, _ = h.transport.call(tool, "chat", ctx, uuid.uuid4().hex, lambda _: None, h.closed)
            except Exception:
                raise ValueError("工具未完成，请检查本机登录或使用本地模式") from None
            require(isinstance(text, str) and len(text) <= 4000, "模型返回无效")
            return text.strip()
        finally:
            h.planning.release()

    def inspect_new(self, known):
        # Serialize optional background extraction. Never feed in a chat history or other projects.
        with self.store.lock:
            if self.worker and self.worker.is_alive():
                return
            for item in reversed(learning.items(self.store.db)):
                role = item["role"]
                if item["id"] in known or item["status"] != "pending" or not self.engines.get(role):
                    continue
                tool = self.engines[role]

                def run():
                    try:
                        reply = self.command(dict(op="learnModel", key=item["id"], tool=tool))
                    except ValueError:
                        return  # Keep the locally extracted proposal on failure.
                    with self.store.tx():
                        if (
                            self.host.closed.is_set()
                            or self.engines.get(role) != tool
                            or item not in learning.items(self.store.db)
                        ):
                            return
                        learning.suggest(self.store.db, role, reply["text"], item["source"])

                self.worker = threading.Thread(target=run, daemon=True)
                self.worker.start()
                return

    def command(self, p, remote=False):
        op = p["op"]
        h = self.host
        if remote:
            require(remote_allowed(p, self.allow_run), "仅限本机项目负责人")
        if op in ("shareStart", "shareStop"):
            require(getattr(h, "preview", "") == "project", "仅允许托管本机项目")
            with self.guard:
                self.share = secrets.token_urlsafe(32) if op == "shareStart" else None
                self.allow_run = bool(self.share and p.get("allowRun") is True)
                self.expires = time.monotonic() + 8 * 3600 if self.share else 0
                return dict(token=self.share) if self.share else {}
        if op == "initialize":
            return self.initialize(remote)
        if op == "intent":
            return intent.draft(
                self.store,
                p,
                bool(h.transport and (not remote or self.allow_run)),
                (lambda ctx: self.infer(p, ctx)) if p.get("tool") else None,
                remaining=h.free_calls(),
            )
        if op == "learnEngine":
            role, tool = p.get("role"), p.get("tool")
            with self.store.tx():
                require(isinstance(role, str) and role in prof.config(self.store.db)["templates"])
                require(
                    tool == ""
                    or (
                        tool in self.store.available
                        and h.transport
                        and h.free_calls() > 0
                        and getattr(h, "preview", "") != "sample"
                    ),
                    "当前执行工具不可用",
                )
                if tool:
                    self.engines[role] = tool
                else:
                    self.engines.pop(role, None)
            return {}
        if op == "learnModel":
            with self.store.lock:
                item = next(
                    (
                        x
                        for x in learning.items(self.store.db)
                        if x["id"] == p.get("key") and x["status"] == "pending"
                    ),
                    None,
                )
            require(item, "请从待确认经验选择")
            result = self.infer(
                p,
                dict(
                    role="实践提炼",
                    description=item["text"],
                    question="保留否定和适用条件，提炼一条可验证做法。只返回一句中文，最多160字。",
                ),
            )
            require(0 < len(result) <= 160, "提炼结果过长，试试本地编辑")
            return dict(text=result)
        require(getattr(h, "preview", "") != "sample", "离线示例不连接 GitHub")
        with self.git_lock:
            spec = self.release()
            require(spec.get("kind") == "git", "当前项目没有选用 Git CI/CD")
            if op == "actionsCheck":
                self.pending = spec
                return self.github.check(spec["target"])
            require(op == "actionsEnable" and self.pending == spec, "发布配置已变，请重新核对")
            return self.github.enable(p.get("token"))
