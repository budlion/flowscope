"""Build the Linux hub bundle from an explicit list. Never archive a live directory."""
from pathlib import Path
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    "docs/Migration.md", "docs/Migration.zh-CN.md",
    "LICENSE", "NOTICE", "SECURITY.md", "docs/Pairing.md", "docs/Pairing.zh-CN.md",
    "docs/Harness.md", "docs/Harness.zh-CN.md", "docs/Sync.md", "docs/Sync.zh-CN.md",
    "docs/Service.md", "docs/REMOTE.md", "docs/Push.md", "docs/Push.zh-CN.md", "docs/Operations.md", "docs/Operations.zh-CN.md",
    "deploy/.dockerignore", "deploy/Caddyfile", "deploy/Dockerfile", "deploy/UPGRADE.md",
    "deploy/compose.yaml", "deploy/compose.https.yaml", "deploy/hub",
    "src/fs_ops.py", "src/fs_engineering.py", "src/fs_relay.py", "src/fs_push.py", "src/fs_pair.py", "src/fs_server.py", "src/fs_sync.py", "src/fs_hosted.py",
    "src/monitor.py", "src/fs_harness.py", "src/fs_usage.py", "src/fs_extra.py", "src/index.html", "src/fs_history.py",
)


def package(target):
    # A module present in the tarball may still be dropped by Docker's allowlist.
    required = {name for name in FILES if name.startswith('src/')}
    included = {line[1:] for line in (ROOT/'deploy/.dockerignore').read_text().splitlines()
                if line.startswith('!src/') and line!='!src/'}
    if required != included:
        raise ValueError('Server package and Docker context differ: ' + ', '.join(sorted(required ^ included)))
    with tarfile.open(target, "x:gz") as archive:
        for item in FILES:
            path = ROOT / item
            if not path.is_file() or path.resolve() != path:
                raise ValueError("Invalid server input " + item)
            name = item if item.startswith("src/") else path.name
            with path.open("rb") as stream:
                info = tarfile.TarInfo("RelayComb-Server/" + name)
                # BuildKit sync can reuse a same-size file when its mtime also matches,
                # even on a no-cache build. Git archives carry the commit timestamp.
                stat = path.stat()
                info.size = stat.st_size
                info.mtime = int(stat.st_mtime)
                info.mode = 0o755 if name == "hub" else 0o644
                archive.addfile(info, stream)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 scripts/package-server.py OUTPUT.tar.gz")
    package(Path(sys.argv[1]))
