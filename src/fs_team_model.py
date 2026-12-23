"""Pure domain helpers for the full-stack team workflow model.

The module has no I/O and no state. It parses a review policy phrase, exposes
the stage dependency graph for that policy, answers scheduling questions about
the graph, and validates the file lanes assigned to the core and UI writers.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable

__all__ = [
    "PARALLEL",
    "SERIAL",
    "affected",
    "dependencies",
    "dry_run",
    "parse_policy",
    "ready",
    "validate_paths",
]

PARALLEL = "parallel"
SERIAL = "serial"

# Listed in topological order: every prerequisite appears before its dependants.
# This is the serial graph; the parallel graph drops the qa -> review edge.
_SERIAL_GRAPH: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("pm", ()),
    ("design", ("pm",)),
    ("approve", ("pm", "design")),
    ("tech", ("approve",)),
    ("core", ("tech",)),
    ("handoff", ("design", "approve", "tech")),
    ("ui", ("handoff",)),
    ("integrate", ("core", "ui")),
    ("qa", ("integrate",)),
    ("review", ("integrate", "qa")),
    ("release", ("qa", "review")),
)


# --------------------------------------------------------------------------
# Review policy
# --------------------------------------------------------------------------

_QA_WORDS = ("qa", "quality", "质量")

_PARALLEL_TEMPLATES = (
    "设计和{qa}并行复核",
    "设计和{qa}并行",
    "设计与{qa}并行复核",
    "设计与{qa}并行",
    "设计和{qa}同时复核",
    "{qa}和设计并行复核",
    "{qa}和设计并行",
    "design and {qa} review in parallel",
    "design and {qa} reviews in parallel",
    "design and {qa} in parallel",
    "{qa} and design review in parallel",
    "{qa} and design in parallel",
    "parallel design and {qa} review",
    "review design and {qa} in parallel",
)

_SERIAL_TEMPLATES = (
    "{qa}通过后设计复核",
    "{qa}通过后再设计复核",
    "{qa}通过之后设计复核",
    "先{qa}后设计复核",
    "设计和{qa}串行复核",
    "设计和{qa}串行",
    "设计和{qa}顺序复核",
    "design review after {qa} passes",
    "design review after {qa}",
    "{qa} passes before design review",
    "{qa} before design review",
    "{qa} first then design review",
    "{qa} then design review",
    "after {qa} passes design review",
    "design and {qa} review sequentially",
    "design and {qa} review in sequence",
    "sequential design and {qa} review",
)

# Used only to explain why an unrecognised clause was rejected.
_UNSUPPORTED_REQUESTS = (
    (
        "an approval bypass",
        ("bypass", "skip", "without approval", "no approval", "跳过", "绕过", "免审", "无需审批", "不用审批"),
    ),
    ("a release", ("release", "ship", "deploy", "publish", "发布", "上线", "发版")),
    ("a loop", ("loop", "repeat", "retry", "until", "循环", "重复", "反复", "重试", "直到")),
)

_SENTENCE_BREAK = re.compile(r"[;；。.\r\n]+")
_COMMA = re.compile(r"[,，]+")
_CJK_GAP = re.compile(r"(?<=[\u3400-\u4dbf\u4e00-\u9fff]) | (?=[\u3400-\u4dbf\u4e00-\u9fff])")


def _clause_key(clause: str) -> str:
    """Collapse whitespace and drop the spaces that surround CJK characters."""
    return _CJK_GAP.sub("", " ".join(clause.split()))


def _build_phrases() -> dict[str, str]:
    phrases: dict[str, str] = {}
    for mode, templates in ((PARALLEL, _PARALLEL_TEMPLATES), (SERIAL, _SERIAL_TEMPLATES)):
        for template in templates:
            for word in _QA_WORDS:
                phrases[_clause_key(template.format(qa=word))] = mode
    return phrases


_PHRASES = _build_phrases()


def _unknown_clause(clause: str) -> ValueError:
    for label, keywords in _UNSUPPORTED_REQUESTS:
        if any(keyword in clause for keyword in keywords):
            return ValueError(f"review policy cannot request {label}: {clause!r}")
    return ValueError(f"unknown review policy clause: {clause!r}")


def _sentence_modes(sentence: str) -> list[str]:
    """Match every comma-separated part of a sentence against the phrase table.

    A phrase may itself contain commas ("QA first, then design review"), so
    the longest run of parts that forms a known phrase is consumed first.
    """
    parts = [part for part in (_clause_key(raw) for raw in _COMMA.split(sentence)) if part]
    modes: list[str] = []
    start = 0
    while start < len(parts):
        for end in range(len(parts), start, -1):
            mode = _PHRASES.get(_clause_key(" ".join(parts[start:end])))
            if mode is not None:
                modes.append(mode)
                start = end
                break
        else:
            raise _unknown_clause(parts[start])
    return modes


def parse_policy(text: str) -> str:
    """Return ``"parallel"`` or ``"serial"`` for a design and QA review policy.

    Only whole, known phrases are accepted. Clauses may be separated by
    commas, semicolons, full stops or new lines, and every clause must name
    the same policy. Anything else raises ``ValueError``.
    """
    if not isinstance(text, str):
        raise ValueError("review policy must be a string")
    folded = unicodedata.normalize("NFKC", text).casefold()
    modes: list[str] = []
    for sentence in _SENTENCE_BREAK.split(folded):
        modes.extend(_sentence_modes(sentence))
    if not modes:
        raise ValueError("review policy is empty")
    if len(set(modes)) > 1:
        raise ValueError("review policy mixes parallel and serial clauses")
    return modes[0]


# --------------------------------------------------------------------------
# Stage graph
# --------------------------------------------------------------------------


def _check_mode(mode: str) -> None:
    if not isinstance(mode, str) or mode not in (PARALLEL, SERIAL):
        raise ValueError(f"unknown review mode: {mode!r}")


def dependencies(mode: str) -> dict[str, list[str]]:
    """Return the direct prerequisites of every stage, in topological order."""
    _check_mode(mode)
    graph = {stage: list(parents) for stage, parents in _SERIAL_GRAPH}
    if mode == PARALLEL:
        graph["review"].remove("qa")
    return graph


def _ancestors(graph: dict[str, list[str]]) -> dict[str, frozenset[str]]:
    """Return every direct and transitive prerequisite of each stage."""
    closure: dict[str, frozenset[str]] = {}
    for stage, parents in graph.items():
        found = set(parents)
        for parent in parents:
            found |= closure[parent]
        closure[stage] = frozenset(found)
    return closure


def _stage_set(graph: dict[str, list[str]], names: Iterable[str], label: str) -> set[str]:
    if isinstance(names, (str, bytes)):
        raise ValueError(f"{label} must be an iterable of stage names, not a single string")
    stages: set[str] = set()
    for name in names:
        if not isinstance(name, str) or name not in graph:
            raise ValueError(f"unknown stage in {label}: {name!r}")
        stages.add(name)
    return stages


def ready(mode: str, done: Iterable[str]) -> list[str]:
    """Return the unfinished stages that can start now, in stage order.

    A stage can start only when all of its direct and transitive
    prerequisites are in ``done``.
    """
    graph = dependencies(mode)
    completed = _stage_set(graph, done, "done")
    ancestors = _ancestors(graph)
    return [stage for stage in graph if stage not in completed and ancestors[stage] <= completed]


def affected(mode: str, changed: Iterable[str]) -> set[str]:
    """Return the changed stages together with every stage downstream of them."""
    graph = dependencies(mode)
    changed_stages = _stage_set(graph, changed, "changed")
    ancestors = _ancestors(graph)
    return {stage for stage in graph if stage in changed_stages or ancestors[stage] & changed_stages}


def dry_run(mode: str) -> list[list[str]]:
    """Return the stages in topological layers, without running anything.

    Each layer holds the stages that become ready once all earlier layers are
    complete. The walk is bounded by the number of stages, so it always stops.
    """
    graph = dependencies(mode)
    done: list[str] = []
    layers: list[list[str]] = []
    for _ in graph:
        layer = ready(mode, done)
        if not layer:
            break
        layers.append(layer)
        done.extend(layer)
    if len(done) != len(graph):
        raise RuntimeError("stage graph cannot be completed")
    return layers


# --------------------------------------------------------------------------
# File lanes
# --------------------------------------------------------------------------

_FORBIDDEN_PATH_CHARS = frozenset('\\:*?"<>|')
_GIT_NAMES = frozenset({".git", "git~1"})
_SECRET_NAMES = frozenset({".npmrc", ".pypirc", ".netrc", ".htpasswd", ".ssh", ".aws", ".gnupg"})
_SECRET_STEMS = frozenset(
    {
        "secret",
        "secrets",
        "credential",
        "credentials",
        "password",
        "passwords",
        "passwd",
        "id_rsa",
        "id_dsa",
        "id_ecdsa",
        "id_ed25519",
    }
)
_SECRET_SUFFIXES = (".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".kdbx")


def _alias_key(path: str) -> str:
    """Fold case and Unicode compatibility forms so aliases compare equal."""
    folded = unicodedata.normalize("NFKC", path).casefold()
    return unicodedata.normalize("NFKC", folded)


def _check_structure(candidate: str, shown: str) -> None:
    if candidate.startswith("/"):
        raise ValueError(f"absolute path is not allowed: {shown!r}")
    if candidate.startswith(("~", "-")):
        raise ValueError(f"path must not start with '~' or '-': {shown!r}")
    for char in candidate:
        category = unicodedata.category(char)
        if category[0] == "C" or (category[0] == "Z" and char != " "):
            raise ValueError(f"path contains a control or invisible character: {shown!r}")
        if char in _FORBIDDEN_PATH_CHARS:
            raise ValueError(f"path contains an unsafe character {char!r}: {shown!r}")
    for segment in candidate.split("/"):
        if not segment:
            raise ValueError(f"path has an empty segment or names a directory: {shown!r}")
        if segment in (".", ".."):
            raise ValueError(f"directory traversal is not allowed: {shown!r}")
        if segment != segment.strip() or segment.endswith("."):
            raise ValueError(f"path segment has a leading or trailing space or dot: {shown!r}")


def _is_secret(name: str) -> bool:
    if name in _SECRET_NAMES:
        return True
    if name == ".env" or name.startswith(".env.") or name.endswith(".env"):
        return True
    if name.endswith(_SECRET_SUFFIXES):
        return True
    return name.lstrip(".").split(".", 1)[0] in _SECRET_STEMS


def _checked_key(lane: str, path: object) -> str:
    """Validate one path on its own and return its alias key."""
    if not isinstance(path, str):
        raise ValueError(f"{lane} lane entries must be strings, got {path!r}")
    if not path:
        raise ValueError(f"{lane} lane contains an empty path")
    _check_structure(path, path)
    key = _alias_key(path)
    if key.count("/") != path.count("/"):
        raise ValueError(f"path contains a look-alike path separator: {path!r}")
    _check_structure(key, path)
    for segment in key.split("/"):
        if segment in _GIT_NAMES:
            raise ValueError(f"git metadata path is not allowed: {path!r}")
        if _is_secret(segment):
            raise ValueError(f"secret or credential path is not allowed: {path!r}")
    return key


def validate_paths(core: list[str], ui: list[str]) -> None:
    """Validate the repository-relative files assigned to the core and UI lanes.

    Raises ``ValueError`` for an empty lane, an unsafe path, a secret, a path
    inside ``.git``, a file listed twice (exactly or through a case or Unicode
    alias), or a file that is also used as a parent directory.
    """
    lanes = (("core", core), ("ui", ui))
    for lane, paths in lanes:
        if not isinstance(paths, (list, tuple)):
            raise ValueError(f"{lane} lane must be a list of file names")
        if not paths:
            raise ValueError(f"{lane} lane needs at least one file")

    seen: dict[str, tuple[str, str]] = {}
    for lane, paths in lanes:
        for path in paths:
            key = _checked_key(lane, path)
            if key in seen:
                other_lane, other = seen[key]
                if other == path:
                    raise ValueError(f"{path!r} is listed more than once ({other_lane} and {lane})")
                raise ValueError(f"{path!r} ({lane}) is a case or Unicode alias of {other!r} ({other_lane})")
            seen[key] = (lane, path)

    for key, (lane, path) in seen.items():
        segments = key.split("/")
        for depth in range(1, len(segments)):
            parent = seen.get("/".join(segments[:depth]))
            if parent is not None:
                raise ValueError(
                    f"{parent[1]!r} ({parent[0]}) cannot be both a file and a parent directory of {path!r} ({lane})"
                )
