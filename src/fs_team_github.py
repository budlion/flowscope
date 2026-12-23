"""Explicit, two-step GitHub Actions setup. A host owns one short-lived confirmation."""

from dataclasses import dataclass, replace
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import threading
import time
from urllib.parse import quote

from fs_team_worker import git


_REMOTE = re.compile(
    r"(?:https://github\.com/|git@github\.com:|ssh://git@github\.com(?::22)?/)"
    r"([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)/([a-z0-9_.-]{1,104})/?",
    re.IGNORECASE | re.ASCII,
)
_TARGET = re.compile(r"[\w. -]{1,150}\.ya?ml")
_TTL = 120


def _name(value):
    match = _REMOTE.fullmatch(value)
    if not match:
        return ""
    owner, name = match.groups()
    if name.lower().endswith(".git"):
        name = name[:-4]
    if not name.strip(".") or len(name) > 100 or "--" in owner or name.lower().endswith(".git"):
        return ""
    return owner + "/" + name


def local_repo(root):
    """Check the raw origin and effective fetch/push URLs without contacting a remote."""
    try:
        top = git(root, "rev-parse", "--show-toplevel").decode().removesuffix("\n")
        if Path(top).resolve() != Path(root).resolve():
            return ""
        raw = git(root, "config", "--local", "-z", "--get-all", "remote.origin.url")
        name = _name(raw.decode("ascii").removesuffix("\0"))
        if not name:
            return ""
        for args in ((), ("--push",)):
            urls = git(root, "remote", "get-url", *args, "--all", "origin")
            if _name(urls.decode("ascii").removesuffix("\n")).lower() != name.lower():
                return ""
        return name
    except (OSError, RuntimeError, ValueError):
        return ""


class _Problem(Exception):
    def __init__(self, message, status="blocked"):
        self.status = status
        self.message = message


def _api(path, *, put=False):
    """The API only receives constructed relative paths and fixed, typed settings."""
    executable = shutil.which("gh")
    if not executable or not os.path.isabs(executable):
        raise _Problem("请先安装 GitHub CLI 并登录 github.com。", "missing")
    args = [
        executable,
        "api",
        "--hostname",
        "github.com",
        "--include",
        "--method",
        "PUT" if put else "GET",
        "--header",
        "Accept: application/vnd.github+json",
        "--header",
        "X-GitHub-Api-Version: 2026-03-10",
        path,
    ]
    if put and path.endswith("/actions/permissions"):
        # Leave allowed_actions, pinning and selected actions untouched.
        args += ["--field", "enabled=true"]
    env = {
        k: os.environ[k]
        for k in (
            "HOME",
            "USER",
            "PATH",
            "LANG",
            "GH_CONFIG_DIR",
            "XDG_CONFIG_HOME",
            "GH_TOKEN",
            "GITHUB_TOKEN",
        )
        if k in os.environ
    }
    env.update(
        GH_PROMPT_DISABLED="1",
        GH_NO_UPDATE_NOTIFIER="1",
        GH_NO_EXTENSION_UPDATE_NOTIFIER="1",
        GIT_TERMINAL_PROMPT="0",
        NO_COLOR="1",
    )
    try:
        result = subprocess.run(
            args,
            cwd="/",
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise _Problem("无法连接 GitHub，请检查网络和 GitHub CLI 登录状态后重试。") from None
    headers, sep, body = result.stdout.replace(b"\r\n", b"\n").partition(b"\n\n")
    status = re.match(rb"HTTP/[\d.]+ (\d{3})\b", headers)
    code = int(status[1]) if status else 0
    if code == 404 and "/actions/workflows/" in path:
        raise _Problem("未找到所选工作流。请确认它已提交至默认分支，且当前账号有权读取。", "missing")
    if code in (403, 422):
        raise _Problem("GitHub 拒绝操作。请核对仓库管理权限、Actions 权限及组织策略。")
    if code == 404:
        raise _Problem("找不到仓库或无权访问。请检查 origin 和登录账号。", "missing")
    if 300 <= code < 400:
        raise _Problem("仓库地址已变更，请更新 origin 后重新检查。")
    if result.returncode or not sep or code != (204 if put else 200):
        raise _Problem("GitHub 未确认操作。请检查 GitHub CLI 登录状态、访问权限或网络。")
    if put:
        return
    try:
        value = json.loads(body)
        if isinstance(value, dict):
            return value
    except (ValueError, RecursionError):
        pass
    raise _Problem("无法核实 GitHub 返回的信息，请重新检查。")


def _identifier(data):
    value = data.get("id")
    if type(value) is not int or value <= 0:
        raise _Problem("无法确认 GitHub 身份，请重新检查。")
    return value


@dataclass(frozen=True)
class _State:
    repo: str
    target: str
    repository_id: int
    actor_id: int
    access: dict
    policy: dict
    selected: dict
    workflow: tuple = ()

    def with_workflow(self):
        if not self.target:
            return self
        item = _api(f"repos/{self.repo}/actions/workflows/{quote(self.target, safe='')}")
        if item.get("path") != ".github/workflows/" + self.target:
            raise _Problem("工作流路径与选择不符，请重新检查。")
        state = item.get("state")
        if state not in ("active", "disabled_manually"):
            raise _Problem("该工作流未被手动停用，无法在此启用。请到 GitHub 核对工作流状态。")
        if state == "disabled_manually" and not (
            self.access.get("push") is True or self.access.get("admin") is True
        ):
            raise _Problem("启用工作流需要当前账号有仓库写入权限。")
        return replace(self, workflow=(_identifier(item), state, item.get("updated_at")))


def _read(repo, target):
    metadata = _api("repos/" + repo)
    if str(metadata.get("full_name")).lower() != repo.lower():
        raise _Problem("GitHub 仓库与 origin 不符，请核对迁移或重命名后重新检查。")
    if metadata.get("archived") or metadata.get("disabled"):
        raise _Problem("仓库已归档或被停用，无法启用 Actions。")
    access = metadata.get("permissions")
    if not isinstance(access, dict):
        raise _Problem("无法核实此账号的仓库权限，请检查 GitHub CLI 登录状态。")
    repo_id = _identifier(metadata)
    actor_id = _identifier(_api("user"))
    path = f"repos/{repo}/actions/permissions"
    policy = _api(path)
    if type(policy.get("enabled")) is not bool:
        raise _Problem("无法核实仓库 Actions 设置。")
    if not policy["enabled"] and access.get("admin") is not True:
        raise _Problem("启用整个仓库的 Actions 需要仓库管理员权限。")
    selected = _api(path + "/selected-actions") if policy.get("allowed_actions") == "selected" else {}
    state = _State(repo, target, repo_id, actor_id, access, policy, selected)
    # A disabled repository can hide workflows. Recheck them after repository-level consent.
    return state.with_workflow() if policy["enabled"] else state


def _result(repo, target, status, message, changes=(), token=""):
    return dict(repo=repo, target=target, status=status, message=message, changes=list(changes), token=token)


class Actions:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self._lock = threading.Lock()
        self._pending = None

    def _present(self, state, prefix=""):
        repo, target = state.repo, state.target
        if not state.policy["enabled"]:
            message = "仓库已停用 Actions。"
            if target:
                message += "启用后将单独检查所选工作流。"
            change = f"为整个 {repo} 启用 GitHub Actions，保留原有策略。"
        elif state.workflow and state.workflow[1] == "disabled_manually":
            message = "所选工作流已被手动停用。"
            change = f"仅启用 {repo} 的 {target}。"
        else:
            message = "所选工作流已启用。" if target else "仓库已启用 GitHub Actions。"
            return _result(repo, target, "ready", prefix + message)
        token = secrets.token_urlsafe(32)
        self._pending = token, time.monotonic() + _TTL, state
        return _result(
            repo,
            target,
            "disabled",
            prefix + message,
            (change, "不会手动触发运行。后续事件或定时任务可能启动工作流。"),
            token,
        )

    def check(self, target=""):
        with self._lock:
            self._pending = None
            repo = local_repo(self.root)
            if not repo:
                return _result("", "", "missing", "请配置唯一且一致的 github.com 仓库 origin。")
            if not isinstance(target, str) or (target and not _TARGET.fullmatch(target)):
                return _result(repo, "", "blocked", "请从仓库中选择有效的工作流文件。")
            try:
                return self._present(_read(repo, target))
            except _Problem as exc:
                return _result(repo, target, exc.status, exc.message)

    def enable(self, token):
        with self._lock:
            pending = self._pending
            if (
                not pending
                or not isinstance(token, str)
                or not token.isascii()
                or not secrets.compare_digest(token, pending[0])
            ):
                return _result("", "", "blocked", "确认无效或已使用，请重新检查。")
            self._pending = None
            _, expires, state = pending
            repo, target = state.repo, state.target
            changed = "确认已过期，或仓库、账号、权限及工作流发生变化，请重新检查。"
            if time.monotonic() >= expires or local_repo(self.root) != repo:
                return _result(repo, target, "blocked", changed)
            updating_repo = not state.policy["enabled"]
            attempted = False
            try:
                if _read(repo, target) != state or local_repo(self.root) != repo or time.monotonic() >= expires:
                    raise _Problem(changed)
                endpoint = "permissions" if updating_repo else f"workflows/{state.workflow[0]}/enable"
                attempted = True
                _api(f"repos/{repo}/actions/{endpoint}", put=True)
                after = _read(repo, "" if updating_repo else target)
                expected = replace(state, policy={**state.policy, "enabled": True}, workflow=())
                if replace(after, target=target, workflow=()) != expected or local_repo(self.root) != repo:
                    raise _Problem("启用后的仓库或权限与预期不符。")
                if not updating_repo and after.workflow[:2] != (state.workflow[0], "active"):
                    raise _Problem("未确认所选工作流已启用。")
            except _Problem as exc:
                suffix = "请重新检查实际状态。" if attempted else ""
                return _result(repo, target, "blocked", exc.message + suffix)
            if not updating_repo:
                return self._present(after)
            prefix = "仓库 Actions 已启用。"
            if not target:
                return self._present(after)
            try:
                return self._present(expected.with_workflow(), prefix)
            except _Problem as exc:
                return _result(repo, target, exc.status, prefix + exc.message)
