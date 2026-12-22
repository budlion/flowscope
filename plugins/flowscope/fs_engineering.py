"""Local git engineering telemetry for a trusted, current repository.

Read-only: no shell, no logging, no network unless github=True (which only
calls the fixed `gh` queries below), bounded subprocesses, stdlib only.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

__all__ = ["inspect_workspace", "local_resources", "confirm_revision"]

GIT_TIMEOUT, GH_TIMEOUT, TOOL_TIMEOUT = 15, 20, 5  # seconds per subprocess
MAX_OUT = 8 * 1024 * 1024        # bytes of subprocess output kept
MAX_FILES = 20000                # changed paths considered per worktree
MAX_WORKTREES = 16               # other worktrees inspected
CACHE_MAX_ENTRIES = 200_000      # directory entries visited in the cache scan
TAG_RE = re.compile(r"[\w.+/@-]{1,200}")
SHA_RE = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})")

# Hardened environment: no prompts, no optional index locks, no update checks,
# and no inherited GIT_DIR-style overrides that could redirect git elsewhere.
_ENV = {k: v for k, v in os.environ.items()
        if not k.startswith("GIT_") and k != "GH_REPO"}
_ENV.update(GIT_OPTIONAL_LOCKS="0", GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="", GIT_TERMINAL_PROMPT="0", LC_ALL="C",
            GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1",
            GH_NO_EXTENSION_UPDATE_NOTIFIER="1", GH_SPINNER_DISABLED="1",
            NO_COLOR="1")


def _run(cmd: list[str], cwd, timeout: int) -> tuple[int | None, bytes]:
    """Run an argv list (never a shell); return (returncode, bounded stdout)."""
    try:
        p = subprocess.run(cmd, cwd=cwd, env=_ENV, stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                           timeout=timeout, check=False)
    except (OSError, subprocess.SubprocessError, ValueError):
        return None, b""
    return (p.returncode,p.stdout) if len(p.stdout)<=MAX_OUT else (None,b"")


def _git(cwd, *args: str) -> tuple[int | None, bytes]:
    return _run(["git", "--no-optional-locks", "-c", "core.fsmonitor=false", *args],
                cwd, GIT_TIMEOUT)


def _gh_json(cwd, *args: str):
    rc, out = _run(["gh", *args], cwd, GH_TIMEOUT)
    if rc != 0:
        return None
    try:
        return json.loads(out)
    except (ValueError, RecursionError):
        return None


def _text(raw: bytes) -> str:
    return raw.decode("utf-8", "surrogateescape")


def _changed(top: Path) -> set[str] | None:
    """Changed tracked and untracked paths (relative to the worktree top)."""
    rc, out = _git(top, "status", "--porcelain=v1", "-z", "--untracked-files=all")
    if rc != 0:
        return None
    files: set[str] = set()
    parts, i = out.split(b"\0"), 0
    while i < len(parts) and len(files) < MAX_FILES:
        entry = parts[i]
        i += 1
        if len(entry) < 4:
            continue
        if entry[0:1] in b"RC" or entry[1:2] in b"RC":
            i += 1  # rename/copy records are followed by the original path
        files.add(_text(entry[3:]))
    return files


def _other_worktrees(top: Path) -> list[Path]:
    """Distinct, existing, non-bare worktrees other than `top` (resolved paths)."""
    rc, out = _git(top, "worktree", "list", "--porcelain")
    if rc != 0:
        return []
    seen, found = {top}, []
    for block in _text(out).split("\n\n"):
        lines = block.splitlines()
        if not lines or not lines[0].startswith("worktree ") or "bare" in lines:
            continue
        try:
            path = Path(lines[0][len("worktree "):]).resolve()
        except (OSError, RuntimeError):
            continue
        if path in seen or not path.is_dir():
            continue  # skips ourselves, symlink aliases of ourselves, duplicates
        seen.add(path)
        found.append(path)
        if len(found) >= MAX_WORKTREES:
            break
    return found


def _roll(states: list[str]) -> str:
    """Combine states conservatively; empty input stays 'unknown'."""
    for s in ("failure", "pending", "unknown"):
        if s in states:
            return s
    return "success" if states else "unknown"


def _run_state(r: dict) -> str:
    if r.get("status") != "completed":
        return ("pending" if r.get("status") in ("queued", "in_progress", "waiting", "pending", "requested")
                else "unknown")
    c = r.get("conclusion")
    if c == "success":
        return "success"
    return "failure" if c in ("failure", "timed_out", "startup_failure") else "unknown"


_DEPLOY = {"success": "success", "failure": "failure", "error": "failure",
           "pending": "pending", "queued": "pending", "in_progress": "pending"}


def _artifacts(cwd, repo, sha):
    """Only count non-expired artifacts explicitly linked to this commit."""
    page = _gh_json(cwd, "api", f"{repo}/actions/artifacts?per_page=100")
    if not isinstance(page, dict) or not isinstance(page.get("artifacts"), list):
        return None, False
    items, total = page["artifacts"], page.get("total_count")
    if type(total) is not int or total < len(items) or len(items) > 100:
        return None, False
    ids, partial = set(), total > len(items)
    for item in items:
        run = item.get("workflow_run") if isinstance(item, dict) else None
        if not isinstance(run, dict) or not isinstance(run.get("head_sha"), str) or not SHA_RE.fullmatch(run["head_sha"]):
            partial = True
            continue
        if run["head_sha"] != sha or item.get("expired") is True:
            continue
        if item.get("expired") is not False or type(item.get("id")) is not int or item["id"] < 1:
            partial = True
            continue
        ids.add(item["id"])
    return (len(ids), partial) if ids or not partial else (None, False)


def _github(cwd: Path, sha: str | None, actions=None, workflows=None) -> dict:
    """Query gh for the exact HEAD sha; anything unavailable stays None/unknown."""
    info = {"pr": None, "ci": "unknown", "release": None, "deployment": "unknown"}
    if not sha:
        return info
    repo = "repos/{owner}/{repo}"  # placeholders are filled in by gh itself

    prs = _gh_json(cwd, "api", f"{repo}/commits/{sha}/pulls")
    if isinstance(prs, list):
        hits = [p for p in prs if isinstance(p, dict)
                and type(p.get("number")) is int and 0 < p["number"] < 10**10
                and ((isinstance(p.get("head"), dict) and p["head"].get("sha") == sha)
                     or p.get("merge_commit_sha") == sha)]
        hits.sort(key=lambda p: (p.get("state") != "open", -p["number"]))
        info["pr"] = hits[0]["number"] if hits else None

    fields = "status,conclusion,headSha"
    if workflows:
        fields += ",workflowDatabaseId"
    runs = _gh_json(cwd, "run", "list", "--commit", sha, "--limit", "100", "--json", fields)
    if isinstance(runs, list):
        matching = [r for r in runs if isinstance(r, dict) and r.get("headSha") == sha]
        # A truncated page cannot prove that all checks passed.
        extra = ["unknown"] if len(runs) >= 100 or any(
            not isinstance(r, dict) or not isinstance(r.get("headSha"), str) for r in runs
        ) else []
        info["ci"] = _roll([_run_state(r) for r in matching] + extra)
        for key, workflow in (workflows or {}).items():
            actions[key] = _roll([_run_state(r) for r in matching
                                  if type(r.get("workflowDatabaseId")) is int
                                  and r["workflowDatabaseId"] == workflow] + extra)
    if actions is not None:
        actions["artifacts"], actions["partial"] = _artifacts(cwd, repo, sha)

    # Release: a local tag pointing at HEAD that has a published GitHub release.
    rc, out = _git(cwd, "tag", "--points-at", sha)
    tags = {t for t in _text(out).split() if TAG_RE.fullmatch(t)} if rc == 0 else None
    if tags:
        rels = _gh_json(cwd, "api", f"{repo}/releases?per_page=100")
        if isinstance(rels, list):
            found = any(isinstance(r, dict) and r.get("draft") is False
                        and isinstance(r.get("tag_name"), str) and r["tag_name"] in tags for r in rels)
            # A full page without a match may hide older releases: stay None.
            info["release"] = True if found else (False if len(rels) < 100 else None)

    deps = _gh_json(cwd, "api", f"{repo}/deployments?sha={sha}&per_page=20")
    if isinstance(deps, list):
        newest: dict[str, int] = {}  # deployments are newest first per environment
        incomplete = False
        for d in deps:
            if not isinstance(d, dict) or d.get("sha") != sha:
                continue
            if type(d.get("id")) is int and d["id"] > 0 and isinstance(d.get("environment"), str):
                newest.setdefault(d["environment"], d["id"])
            else:
                incomplete = True
        states = ["unknown"] if len(newest) > 10 or len(deps) >= 20 or incomplete else []
        for dep_id in list(newest.values())[:10]:
            st = _gh_json(cwd, "api", f"{repo}/deployments/{dep_id}/statuses?per_page=1")
            first = st[0] if isinstance(st, list) and st and isinstance(st[0], dict) else {}
            states.append(_DEPLOY.get(str(first.get("state")), "unknown"))
        info["deployment"] = _roll(states)
    return info


def _head(cwd):
    rc, out = _git(cwd, "rev-parse", "--verify", "HEAD^{commit}")
    head = _text(out).strip()
    return head if rc == 0 and SHA_RE.fullmatch(head) else None


def confirm_revision(cwd, revision):
    """Fail closed if a moving HEAD or ambiguous stored prefix could mix revisions."""
    if not SHA_RE.fullmatch(revision) or _head(cwd) != revision:
        raise ValueError("HEAD changed during inspection. Retry on a stable revision.")
    rc, out = _git(cwd, "rev-parse", "--verify", revision[:12] + "^{commit}")
    if rc != 0 or _text(out).strip() != revision:
        raise ValueError("Cannot identify the sampled revision by its short commit ID.")


def _unmerged(cwd):
    rc, out = _git(cwd, "ls-files", "--unmerged", "-z")
    if rc != 0:
        return None
    return len({entry.partition(b"\t")[2] for entry in out.split(b"\0") if entry})


def inspect_workspace(root: Path, *, github: bool = False, automatic=False, workflows=None) -> dict:
    """Summarise the git state of `root` without printing paths or names."""
    result: dict = {"commit": None, "pushed": None, "dirty": None, "conflicts": 0}
    sha = None
    cwd = Path(root)
    rc, out = _git(cwd, "rev-parse", "--show-toplevel") if cwd.is_dir() else (None, b"")
    if rc == 0 and out.strip():
        top = Path(_text(out).strip()).resolve()
        sha = _head(top)
        if sha:
            result["commit"] = sha[:12]
            # Local tracking ref only; exit 1 means "not an ancestor", else unknown.
            rc, _ = _git(top, "merge-base", "--is-ancestor", "HEAD", "@{upstream}")
            result["pushed"] = True if rc == 0 else (False if rc == 1 else None)
        mine = _changed(top)
        if mine is not None:
            result["dirty"] = bool(mine)
            if mine:  # clean trees cannot conflict, so skip scanning the others
                theirs: set[str] = set()
                for other in _other_worktrees(top):
                    theirs |= _changed(other) or set()
                result["conflicts"] = len(mine & theirs)
    actions = None
    if automatic and sha:
        # Private handoff. fs_ops verifies this after rechecking the task and
        # reading the report. Only the 12-digit prefix is persisted.
        result["_head"] = sha
        result["automation"] = {"unmerged": _unmerged(top)}
        if github:
            actions = {key: "unknown" for key in workflows or {}}
            result["automation"]["actions"] = actions
    if github:
        result["github"] = _github(cwd, sha, actions, workflows if automatic else None)
    if sha and not automatic:
        confirm_revision(top, sha)
    return result


def _home() -> Path | None:
    try:
        return Path.home()
    except (RuntimeError, KeyError):
        return None


def _int_out(cmd: list[str]) -> int | None:
    rc, out = _run(cmd, None, TOOL_TIMEOUT)
    try:
        return int(out.strip()) if rc == 0 else None
    except ValueError:
        return None


def _available_memory() -> int | None:
    try:
        with open("/proc/meminfo", encoding="ascii", errors="replace") as fh:
            m = re.search(r"^MemAvailable:\s+(\d+) kB", fh.read(), re.M)
        if m:
            return int(m.group(1)) * 1024
    except OSError:
        pass
    if sys.platform == "darwin":  # free + inactive + speculative pages
        rc, out = _run(["/usr/bin/vm_stat"], None, TOOL_TIMEOUT)
        text = _text(out)
        size = re.search(r"page size of (\d+) bytes", text)
        pages = [int(n) for k in ("free", "inactive", "speculative")
                 for n in re.findall(rf"^Pages {k}:\s+(\d+)", text, re.M)]
        if rc == 0 and size and pages:
            return sum(pages) * int(size.group(1))
    return None


def _cache_bytes(home: Path | None) -> int | None:
    """Disk usage under ~/.cache/flowscope/build, never following symlinks.

    Returns a lower bound if the entry limit is hit; None if absent/untrusted.
    """
    if home is None:
        return None
    base = home / ".cache" / "flowscope" / "build"
    if any(d.is_symlink() for d in (base,base.parent,base.parent.parent)) or not base.is_dir():
        return None
    stack, total, visited, links = [str(base)], 0, 0, set()
    while stack:
        try:
            with os.scandir(stack.pop()) as it:
                for e in it:
                    visited += 1
                    if visited > CACHE_MAX_ENTRIES:
                        return total
                    if e.is_symlink():
                        continue
                    if e.is_dir(follow_symlinks=False):
                        stack.append(e.path)
                    elif e.is_file(follow_symlinks=False):
                        st = e.stat(follow_symlinks=False)
                        if st.st_nlink > 1:  # count hard-linked files once
                            if (st.st_dev, st.st_ino) in links:
                                continue
                            links.add((st.st_dev, st.st_ino))
                        total += getattr(st, "st_blocks", 0) * 512 or st.st_size
        except OSError:
            continue  # unreadable directory: skip it
    return total


def local_resources() -> dict:
    """Machine resource snapshot; unavailable values are None."""
    home = _home()
    free = total = load1 = mem = None
    try:
        if home is not None:
            usage = shutil.disk_usage(home)
            free, total = usage.free, usage.total
    except OSError:
        pass
    try:
        load1 = os.getloadavg()[0]
    except (OSError, AttributeError):
        pass
    try:
        mem = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    except (ValueError, OSError, AttributeError):
        if sys.platform == "darwin":
            mem = _int_out(["/usr/sbin/sysctl", "-n", "hw.memsize"])
    return {"diskFreeBytes": free, "diskTotalBytes": total,
            "cpuCount": os.cpu_count(), "load1": load1,
            "memoryBytes": mem, "availableMemoryBytes": _available_memory(),
            "cacheBytes": _cache_bytes(home)}
