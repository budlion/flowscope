"""Opt-in CLI integration smoke. Never run from unittest discovery or in CI."""

import argparse
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from fs_team import Host, Store, Transport


def fixture(folder):
    root = folder / "demo"
    root.mkdir()

    def git(*args):
        subprocess.run(
            ["git", "-C", str(root), "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", *args],
            check=True,
            capture_output=True,
        )

    git("init", "-q")
    (root / "count.py").write_text("def label(n):\n    return str(n)\n")
    (root / "index.html").write_text("<p>0</p>\n")
    git("add", "--", "count.py", "index.html")
    git("-c", "user.email=fixture@example.invalid", "-c", "user.name=Fixture", "commit", "-m", "fixture")
    return root


def smoke():
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        root = fixture(folder)
        store = Store(root, folder / "private")
        host = Host(store, Transport(150), 6)
        host.start()

        def command(op, t=None, **kw):
            if t:
                kw.update(id=t["id"], rev=t["rev"], seq=t["seq"])
            return host.command(dict(op=op, request=uuid.uuid4().hex, **kw))

        def wait(stage):
            until = time.monotonic() + 350
            last = None
            while time.monotonic() < until:
                snapshot = store.view()
                states = [(r["stage"], r["tool"], r["status"]) for r in snapshot["runs"]]
                if states != last:
                    print(states, flush=True)
                    last = states
                task = snapshot["tasks"][0]
                if task["problems"]:
                    raise RuntimeError(task["problems"])
                if stage in task["ready"]:
                    return task
                time.sleep(0.5)
            raise TimeoutError(stage)

        try:
            command(
                "create",
                title="Show a task count. Tiny synthetic fixture only. Keep each response under 100 words.",
                items=[
                    'label(0) must return "0 tasks" in count.py',
                    "index.html should show 0 tasks in a p tag",
                ],
                core=["count.py"],
                ui=["index.html"],
                flow=1,
                auto=True,
            )
            command("approve", wait("approve"))
            command("integrate", wait("integrate"))
            t = wait("qa")
            patch = t["done"]["integrate"]["patch"]
            subprocess.run(
                ["git", "-C", str(root), "apply", "--check", "-"], input=patch.encode(), check=True
            )
            assert all(
                r["started"] and r["session"] and r["status"] == "returned" for r in store.view()["runs"]
            )
            assert "0 tasks" in patch and "count.py" in patch and "index.html" in patch
            print("Verified both CLI transports and candidate patch. No application or release.")
        finally:
            host.close()
            store.db.close()


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--allow-six-calls", action="store_true", required=True)
    p.parse_args()
    smoke()
