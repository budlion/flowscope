"""Exercise Android's Java handoff against an isolated hub and a synthetic owner."""
import json
from contextlib import closing
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "src"))
import fs_pair
import fs_server

origin = "https://relay.example.org"
with tempfile.TemporaryDirectory() as work:
    work = Path(work)
    source = root / "android/app/src/main/java/app/relaycomb/android"
    fixture = work / "Submission.java"
    fixture.write_text("""
package app.relaycomb.android;
public class Submission {
    public static void main(String[] args) throws Exception {
        PairInvitation invite = PairInvitation.parse(new java.io.BufferedReader(
            new java.io.InputStreamReader(System.in)).readLine());
        String root = invite.server.rootUrl();
        System.out.print(invite.submission(root, root));
    }
}
""")
    subprocess.run(["javac", "-d", work, source / "ServerAddress.java",
                    source / "PairInvitation.java", fixture], check=True)
    fs_server.provision(work, "fixture", "Fixture", init=True)
    database = work / "server.sqlite3"
    with fs_server.SyncServer(database, 0, origin) as server, closing(fs_server.connect(database)) as db:
        owner = json.loads(fs_pair.issue_owner(db, work, origin).read_bytes())["managementKey"]
        def manage(action, **args):
            status, body = server.pairing.run(db, action, args, fs_pair.digest(owner))
            assert status == 200, (action, status)
            return body

        code = manage("create")["code"]
        script = subprocess.check_output(
            ["java", "-cp", work, "app.relaycomb.android.Submission"],
            input=f"relaycomb://pair?host=relay.example.org&port=443&code={code}\n", text=True)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            with subprocess.Popen(["node", root / "tests/android-pairing.cjs", sys.argv[1]],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as child:
                try:
                    child.stdin.write(json.dumps([server.server_port, script]) + "\n")
                    child.stdin.close()
                    check = child.stdout.readline().strip()
                    watch = manage("watch", code=code)
                    assert watch["web"] and len(check) == 6 and check == watch["check"]
                    manage("approve", code=code, check=check)
                    assert child.wait(timeout=20) == 0
                    assert len(manage("devices")["devices"]) == 1
                finally:
                    if child.poll() is None:
                        child.kill()
        finally:
            server.shutdown()
            worker.join()
print("PASS Android invitation, approval, session restore, toolbar, logout and single use")
