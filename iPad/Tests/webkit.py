"""Exercise the shared iOS WebKit rules with a temporary server on macOS."""
import http.client
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

base = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(base.parent / "src"))
import fs_server

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    executable = root / "probe"
    subprocess.run(["xcrun", "--sdk", "macosx", "swiftc", base / "App/OriginRules.swift",
                    base / "App/CloudProfile.swift", base / "App/Server.swift", base / "App/Pairing.swift",
                    base / "App/MobileSignal.swift", base / "App/CanvasRecovery.swift",
                    base / "Tests/WebKitSmoke.swift",
                    "-o", executable], check=True)
    reader, writer = fs_server.provision(root, "fixture", "Example", init=True)
    with fs_server.SyncServer(root / "server.sqlite3", 0, allow_renaming=True, allow_continuity=True) as relay:
        worker = threading.Thread(target=relay.serve_forever, daemon=True)
        worker.start()
        try:
            row = dict(id="demo", runtime="codex", title="示例任务", project="", active=True,
                       cwd="", start="", last="", count=2)
            agent = dict(path="/root", tools=0, state="运行中", start="", last="", nick="", model="")
            review = dict(agent, path="/root/review", nick="示例审查", state="失败")
            packet = dict(device="fixture", seq=1, rows=[row],
                          details={"demo": dict(nodes=[agent, review], events=[])})
            hub = http.client.HTTPConnection(*relay.server_address, timeout=3)
            hub.request("POST", "/v1/snapshots", json.dumps(packet), {
                "Authorization": "Bearer " + json.loads(writer.read_text())["token"],
                "Content-Type": "application/json"})
            if hub.getresponse().status != 200:
                raise RuntimeError("Failed to seed test snapshot")
            hub.close()
            subprocess.run([executable, str(relay.server_port), base.parent / "Demo.html"],
                           input=json.loads(reader.read_text())["token"] + "\n",
                           text=True, check=True, timeout=60)
        finally:
            relay.shutdown()
            worker.join()
