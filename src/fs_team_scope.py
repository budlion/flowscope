"""Plan new work from tree metadata. Only an explicit selection may reuse a blob."""
from collections import Counter
from pathlib import Path
import re
import unicodedata

from fs_team_model import validate_paths
from fs_team_worker import LIMIT, git


SOURCE = set("py js mjs ts tsx jsx vue svelte html css scss swift m mm java kt kts dart rs go rb php c cpp h cs lua gd".split())
FRONT = {"tsx", "jsx", "vue", "svelte", "html", "css", "scss"}
UI_DIRS = {"ui", "web", "frontend", "client", "components", "views", "screens", "pages"}
CORE_DIRS = {"api", "server", "backend", "core", "services", "models", "domain"}
SKIP = {"node_modules", "vendor", "build", "dist", "out", "coverage", "target", "pods", "generated", "__pycache__"}
SENSITIVE = re.compile(
    r"secret|credential|passw(or)?d|apikey|api[_-]key|private[_-]?key|id_(rsa|dsa|ecdsa|ed25519)|"
    r"(?:^|[./_-])(?:key|keys|tokens?|env|keystore|private|vault)(?:[./_-]|$)", re.I
)


def _index(root, base, sizes):
    if not isinstance(base, str) or not re.fullmatch(r"[0-9a-f]{40}(?:[0-9a-f]{24})?", base):
        raise ValueError("需要完整的 Git 提交编号")
    # Do not even request object sizes when deriving a pair of new files.
    listing = git(root, "ls-tree", "-rlz" if sizes else "-rz", "--full-tree", base)
    names, files = set(), {}
    for record in listing.split(b"\0"):
        if not record:
            continue
        header, raw = record.split(b"\t", 1)
        name = raw.decode("utf-8", "replace")
        names.add(_alias(name))
        fields = header.split()
        if fields[0] not in (b"100644", b"100755") or fields[1] != b"blob":
            continue
        size = int(fields[3]) if sizes else 0
        if size > LIMIT or not re.fullmatch(r"[\w./-]{1,180}", name) or name.startswith(("-", "/")):
            continue
        parts = _alias(name).split("/")
        if any(p.startswith(".") or p in SKIP for p in parts) or SENSITIVE.search("/".join(parts)):
            continue
        if Path(name).suffix[1:].lower() not in SOURCE or ".min." in name:
            continue
        files[name] = size
    return names, files


def _alias(name):
    return unicodedata.normalize("NFKC", name).casefold()


def _safe(root, name, new=False):
    path = root
    for part in name.split("/")[:-1]:
        path /= part
        if path.is_symlink() or (path.exists() and not path.is_dir()):
            return False
    leaf = root / name
    return not leaf.is_symlink() and (not leaf.exists() if new else leaf.is_file())


def catalog(root: Path, base: str, query="") -> list[str]:
    """Search committed source names locally. No worktree or blob contents are read."""
    if not isinstance(query, str) or len(query) > 180:
        raise ValueError("文件搜索最多 180 字")
    needle = _alias(query.strip())
    _, files = _index(root, base, True)
    matches = []
    for name in files:
        if needle in _alias(name) and _safe(root, name):
            matches.append(name)
            if len(matches) == 60:
                break
    return matches


def _layout(files, lane):
    # Prefer the project's actual lane directory and language over global popularity.
    counts = Counter()
    for name in files:
        path = Path(name)
        ext = path.suffix[1:].lower()
        parts = {p.casefold() for p in path.parts[:-1]}
        if parts & {"test", "tests", "fixtures", "examples"} or ext in ("h", "css", "scss", "kts"):
            continue
        if ext in FRONT and lane == "core":
            # For a UI-only project, still generate a module in that stack.
            affinity = -1
            ext = "ts" if ext == "tsx" else "js"
        elif parts & (UI_DIRS if lane == "ui" else CORE_DIRS):
            affinity = 3
        elif lane == "ui" and ext in FRONT:
            affinity = 2
        elif parts & (CORE_DIRS if lane == "ui" else UI_DIRS):
            affinity = 0
        else:
            affinity = 1
        folder = str(path.parent) if len(path.parts) > 1 else "src"
        counts[affinity, folder, ext] += 1
    if counts:
        _, folder, ext = max(counts, key=lambda x: (x[0], counts[x], -len(x[1])))
        return folder, ext
    return "src", "py" if lane == "core" else "js"


def _fresh(root, names, files, lane, key, goal):
    folder, ext = _layout(files, lane)
    # Avoid copying arbitrary user text or identifiers into a portable filename.
    label = next((word for pattern, word in (
        ("搜索|查找|search", "Search"), ("登录|登陆|login", "Login"),
        ("阅读|书架|read", "Reader"), ("通知|notify", "Notification"),
        ("主题|外观|theme", "Theme"), ("导出|export", "Export"),
        ("同步|sync", "Sync"), ("游戏|game", "Game"), ("设置|setting", "Settings"),
    ) if re.search(pattern, goal, re.I)), "Feature")
    stem = key.replace("-", "") + label + ("Core" if lane == "core" else "View")
    for parent in dict.fromkeys([folder, "src", "features", "relaycomb"]):
        parts = parent.split("/")
        if any(_alias("/".join(parts[:i+1])) in names for i in range(len(parts))):
            continue
        for index in range(1, 21):
            name = f"{parent}/{stem}{index if index > 1 else ''}.{ext}"
            if len(name) > 180 or _alias(name) in names or not _safe(root, name, new=True):
                continue
            prefix = _alias(name) + "/"
            if not any(other.startswith(prefix) for other in names):
                return name
    raise ValueError("无法自动分配安全的新文件，请从项目中选择文件")


def plan(root: Path, base: str, key: str, goal: str, picks=None) -> dict:
    """Return two disjoint scopes. The caller must still validate selected text via source()."""
    if not isinstance(key, str) or not re.fullmatch(r"T-[0-9]{1,16}", key) or not isinstance(goal, str):
        raise ValueError("需求编号或目标无效")
    if picks is None:
        picks = {}
    if not isinstance(picks, dict) or picks.keys() - {"core", "ui"}:
        raise ValueError("请选择核心或界面文件")
    selected = {k: picks.get(k, []) for k in ("core", "ui")}
    if any(not isinstance(v, list) or len(v) > 10 for v in selected.values()):
        raise ValueError("每个节点最多选择 10 个文件")
    names, files = _index(root, base, any(selected.values()))
    total = 0
    for lane, paths in selected.items():
        for path in paths:
            if not isinstance(path, str) or path not in files or not _safe(root, path):
                raise ValueError("请选择当前提交中可用的源码文件")
            total += files[path]
        if not paths:
            selected[lane] = [_fresh(root, names, files, lane, key, goal)]
    if total > LIMIT:
        raise ValueError("所选文件合计不得超过 48,000 字节")
    validate_paths(selected["core"], selected["ui"])
    return selected
