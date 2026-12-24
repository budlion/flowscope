"""Mac preview entry point. stdin is a lifetime pipe owned by the native window."""
import contextlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fs_team import Host, project_store, serve
from fs_team_worker import GIT, Transport, head


class Sample:
    """Synthetic replies are only available for the disposable sample repository."""

    def call(self, tool, stage, context, run_id, started, stop):
        started(os.getpid())
        if stop.wait(0.7):
            raise InterruptedError
        if stage == "handoff":
            result = json.dumps({"received": context["receipt"]})
        elif stage in ("core", "ui"):
            files = {
                name: (text or "") + "\n模拟交付 · " + context["title"] + "\n"
                for name, text in context["files"].items()
            }
            result = json.dumps({"summary": "模拟交付，已生成示例文本。", "files": files})
        elif stage == "impact":
            result = '{"compatible":true,"reason":"模拟评估 · 沿用阅读记录的结构。"}'
        else:
            notes = {
                "pm": "从上次位置继续阅读。没有历史记录时打开第一章，阅读进度保存在本机。",
                "design": "书架顶部展示最近阅读的书目、章节和进度。首次打开时隐藏进度，保留开始阅读入口。",
                "tech": "阅读记录使用书目、章节、偏移量三个字段。核心负责读写，界面负责进度展示。",
                "review": "检查长标题、键盘焦点和减少动态效果。请记录实际走查结果。",
                "qa": "建议覆盖首次阅读、恢复进度和已删除章节。请补充实际测试结果。",
                "art": "保留原来的阅读入口，补齐加载和空白状态。",
                "chat": "我会围绕「" + context["title"] + "」核对首次使用和进度恢复。可将结论转为变更提案。",
            }
            result = "模拟回复 · " + (notes[stage] if stage in notes else context["role"] + "已核对模拟需求。")
        return result, "sample"


def sample_project(parent):
    root = parent / "离线示例 · 书架"
    root.mkdir()
    for args in (["init", "-q", "--template="], ["commit", "--allow-empty", "-qm", "Sample"]):
        subprocess.run(
            [GIT, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Sample",
             "-c", "user.email=sample@example.invalid", *args],
            cwd=root, env={"PATH": os.environ["PATH"], "HOME": str(parent),
                           "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull},
            stdin=subprocess.DEVNULL, capture_output=True, timeout=10, check=True,
        )
    return root


def seed(store):
    for key, title, items in (
        ("resume", "继续上次阅读", ["打开上次章节", "首次阅读从第一章开始"]),
        ("shelf", "书架显示阅读进度", ["书目展示阅读百分比", "未读书目保留开始阅读入口"]),
    ):
        store.change(dict(op="create", request=key, flow=1, title=title, items=items,
                          core=[key + ".txt"], ui=[key + "-view.txt"], auto=True), True)


def launch(project=None, mode="0"):
    if not GIT:
        raise FileNotFoundError
    if mode not in ("0", "--execute") or (not project and mode != "0"):
        raise ValueError
    with contextlib.ExitStack() as stack:
        if project:
            root = Path(project)
            head(root)
            transport = Transport() if mode == "--execute" else None
            if transport and not any(transport.bins.values()):
                print("tools", flush=True)
                return
        else:
            parent = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix="relaycomb-sample-")))
            os.environ["RELAYCOMB_CONFIG_DIR"] = str(parent / "config")
            root, transport = sample_project(parent), Sample()
        store = stack.enter_context(project_store(root))
        if project and transport is None:
            installed = {k for k, v in Transport().bins.items() if v}
            if installed:
                store.available = installed
        host = Host(store, transport)
        host.preview = "project" if project else "sample"
        server = stack.enter_context(serve(host))
        host.start()
        stack.callback(host.close)
        if not project:
            seed(store)
            host.wake.set()
        thread = threading.Thread(target=server.serve_forever, args=(0.15,), daemon=True)
        thread.start()
        stack.callback(server.shutdown)
        print("http://" + server.authority + "/#" + server.owner, flush=True)
        sys.stdin.buffer.read(1)  # EOF also stops the host if the Mac app crashes.


if __name__ == "__main__":
    os.umask(0o077)
    try:
        if len(sys.argv) not in (1, 3):
            raise ValueError
        launch(*sys.argv[1:])
    except (FileNotFoundError, subprocess.SubprocessError):
        print("git", flush=True)
    except ValueError:
        print("project", flush=True)
    except Exception:
        print("startup", flush=True)
