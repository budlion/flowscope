"""Project-local durable workflow. Only the host can attest launch or delivery."""

import contextlib
import hashlib
import json
from pathlib import Path
import sqlite3
import threading
import time
import uuid

from fs_team_model import dependencies, dry_run, parse_policy, ready, validate_paths
from fs_team_worker import TOOLS, checked_diff, head, output_for, source

ACTIVE = ("reserved", "running", "stopping", "unknown")
DEVELOPMENT = ("core", "ui")
ROLES = ("pm", "design", "tech", "core", "ui", "qa")
MODEL_STEPS = ("pm", "design", "tech", "core", "handoff", "ui")
REVIEW = ("qa", "review")


def require(ok, reason="当前条件已改变，请刷新后核对"):
    if not ok:
        raise ValueError(reason)


def clean(value, limit=3000):
    require(
        isinstance(value, str) and value.strip() and len(value) <= limit and "\0" not in value,
        "缺少有效内容或内容过长",
    )
    return value.strip()


def checks(items):
    require(isinstance(items, list) and 1 <= len(items) <= 24, "需要 1–24 条验收要求")
    out = [clean(x, 300) for x in items]
    require(len(set(out)) == len(out), "验收要求重复")
    return out


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def fingerprint(value):
    return hashlib.sha256(encode(value).encode()).hexdigest()


def obligations(t):
    done = t["done"]
    return dict(
        revision=str(t["rev"]),
        requirements=t["items"],
        design=fingerprint(done["design"]),
        interface=fingerprint(done["tech"]),
    )


def snapshot(t, stage, role=None, question=None):
    data = dict(
        title=t["title"],
        revision=t["rev"],
        requirements=t["items"],
        materials={k: v["text"] for k, v in t["done"].items() if k in ("pm", "design", "tech")},
    )
    if stage == "pm" and t.get("feedback"):
        data["feedback"] = t["feedback"]
    if stage == "chat":
        data.update(role=role, question=question, completed=list(t["done"]))
    elif stage in ("impact", "art"):
        data["change"] = t["draft"]["text"]
        data["proposed_requirements"] = t["draft"]["items"]
    elif stage in DEVELOPMENT:
        if stage in t.get("rework", {}):
            data.update(t["rework"][stage])
        else:
            data["files"] = {k: t["before"][k] for k in t["paths"][stage]}
    elif stage == "handoff":
        data["receipt"] = obligations(t)
    elif stage in REVIEW:
        data["candidate"] = t["candidate"]
        data["patch"] = t["done"]["integrate"]["patch"]
    elif stage == "tech":
        data["file_ownership"] = t["paths"]
    return data


def chat_history(t, run):
    """Add only prior replies within this meeting or this role's private thread."""
    messages = t["messages"]
    current = next(m for m in messages if m["id"] == run)
    members = [m["role"] for m in messages if m["group"] == current["group"]]
    history = []
    for m in messages:
        if m == current:
            break
        if m["rev"] != current["rev"]:
            continue
        if m["group"] == current["group"]:
            history.append(dict(role=m["role"], question=m["question"], answer=m.get("answer")))
        elif (
            len(members) == 1 and not m.get("meeting") and m["role"] == current["role"] and m.get("answer")
        ):
            history.append(dict(role=m["role"], question=m["question"], answer=m["answer"]))
    return dict(members=members, history=history[-len(ROLES) :])


def invalidate(t, stages):
    for k in stages:
        t["done"].pop(k, None)
        t["problems"].pop(k, None)
    if "integrate" in stages:
        t["candidate"] = ""
        t["opinions"] = {}


def allowed(t):
    steps = ready(t["mode"], list(t["done"]))
    if t["draft"]:
        steps = [k for k in steps if k not in ("integrate", "qa", "review", "release")]
        steps.extend(k for k in ("impact", "art") if k not in t["draft"])
    return steps


class Store:
    def __init__(self, root, directory):
        self.root = Path(root).resolve()
        self.path = directory / "team.sqlite3"
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        require(not directory.is_symlink() and not self.path.is_symlink(), "工作台目录不可为链接")
        self.lock = threading.RLock()
        self.db = sqlite3.connect(self.path, check_same_thread=False)
        self.path.chmod(0o600)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS policy(version INTEGER PRIMARY KEY, mode TEXT, words TEXT);
            INSERT OR IGNORE INTO policy VALUES(1,'serial','质量通过后设计复核');
            CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, task TEXT, rev INTEGER,
                at INTEGER, text TEXT, detail TEXT);
            CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, task TEXT, stage TEXT, rev INTEGER,
                base TEXT, tool TEXT, seat TEXT, status TEXT, pid INTEGER, session TEXT,
                queued INTEGER, started INTEGER, ended INTEGER, input TEXT, result TEXT);
            CREATE INDEX IF NOT EXISTS by_task ON runs(task,status);
            CREATE UNIQUE INDEX IF NOT EXISTS seats ON runs(seat)
                WHERE status IN ('reserved','running','stopping','unknown');
            CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, result TEXT);
        """)
        self.version = uuid.uuid4().hex

    @contextlib.contextmanager
    def tx(self):
        with self.lock:
            with self.db:
                self.db.execute("BEGIN IMMEDIATE")
                yield
            self.version = uuid.uuid4().hex

    def recover(self):
        with self.tx():
            for r in self.db.execute(
                "SELECT * FROM runs WHERE status IN ('reserved','running','stopping')"
            ).fetchall():
                self.db.execute("UPDATE runs SET status='unknown' WHERE id=?", (r["id"],))
                self.log(self.get(r["task"]), "启动记录待核实，保留席位", r["id"])
            self.db.execute("UPDATE runs SET status='paused' WHERE status='queued'")
            for row in self.db.execute("SELECT data FROM tasks").fetchall():
                t = json.loads(row[0])
                if t["auto"]:
                    t["auto"] = False
                    self.log(t, "重启后暂停自动领取")

    def get(self, key):
        row = self.db.execute("SELECT data FROM tasks WHERE id=?", (key,)).fetchone()
        require(row, "未找到需求")
        return json.loads(row[0])

    def log(self, t, text, detail=None):
        self.db.execute(
            "INSERT INTO events(task,rev,at,text,detail) VALUES(?,?,?,?,?)",
            (t["id"], t["rev"], int(time.time()), text, encode(detail)),
        )
        t["seq"] = self.db.execute("SELECT last_insert_rowid()").fetchone()[0]
        self.db.execute("INSERT OR REPLACE INTO tasks VALUES(?,?)", (t["id"], encode(t)))

    def policy(self):
        return dict(self.db.execute("SELECT * FROM policy ORDER BY version DESC LIMIT 1").fetchone())

    def live(self, key, stage=None):
        return [
            r
            for r in self.db.execute(
                "SELECT id,stage,status FROM runs WHERE task=? AND status IN ('queued','paused','reserved','running','stopping','unknown')",
                (key,),
            )
            if stage is None or r["stage"] == stage
        ]

    def queue(self, t, stage, role=None, question=None):
        ctx = snapshot(t, stage, role, question)
        if stage == "chat":
            # Freeze the role's progress at send time, even if the reply lands in a later revision.
            ctx["progress"] = {
                "in_flight": {r["stage"]: r["status"] for r in self.live(t["id"]) if r["stage"] != "chat"},
                "needs_attention": list(t["problems"]),
                "available": allowed(t),
                "candidate": t["candidate"],
                "change_pending": bool(t["draft"]),
            }
        tool = TOOLS[role or stage]
        seat = "chat" if stage == "chat" else "change" if stage in ("impact", "art") else tool
        run = uuid.uuid4().hex
        self.db.execute(
            """INSERT INTO runs(id,task,stage,rev,base,tool,seat,status,queued,input)
                        VALUES(?,?,?,?,?,?,?,'queued',?,?)""",
            (run, t["id"], stage, t["rev"], t["base"], tool, seat, int(time.time()), encode(ctx)),
        )
        return run

    def schedule(self, t):
        if not t["auto"]:
            return
        for step in allowed(t):
            if (
                step in (*MODEL_STEPS, "impact", "art")
                and not self.live(t["id"], step)
                and step not in t["problems"]
            ):
                self.queue(t, step)

    def create(self, p):
        policy = self.policy()
        require(p.get("flow") == policy["version"])
        paths = {k: p.get(k) for k in DEVELOPMENT}
        require(
            all(
                isinstance(v, list) and 1 <= len(v) <= 10 and all(isinstance(i, str) for i in v)
                for v in paths.values()
            ),
            "每个分支选择 1–10 个文件",
        )
        validate_paths(paths["core"], paths["ui"])
        base = head(self.root)
        before = source(self.root, base, paths["core"] + paths["ui"])
        n = self.db.execute("SELECT COUNT(*) FROM tasks").fetchone()[0] + 1
        t = dict(
            id="T-" + str(n),
            title=clean(p.get("title"), 120),
            items=checks(p.get("items")),
            flow=policy["version"],
            mode=policy["mode"],
            base=base,
            paths=paths,
            before=before,
            done={},
            draft=None,
            problems={},
            messages=[],
            candidate="",
            opinions={},
            round=0,
            rev=1,
            auto=p.get("auto") is True,
            carry=None,
            feedback="",
        )
        self.schedule(t)
        self.log(t, "超级节点已登记需求", dict(items=t["items"], base=base, flow=t["flow"]))
        return t["id"]

    def change(self, p, execute):
        op = p.get("op")
        request = clean(p.get("request"), 80)
        with self.tx():
            prior = self.db.execute("SELECT result FROM requests WHERE id=?", (request,)).fetchone()
            if prior:
                return json.loads(prior[0])
            require(execute or not p.get("auto"), "请在本机明确开启执行")
            if op == "create":
                result = self.create(p)
            elif op == "policy":
                words = clean(p.get("text"), 240)
                mode = parse_policy(words)
                current = self.policy()
                require(mode != current["mode"] and p.get("flow") == current["version"])
                require(
                    p.get("trial") == fingerprint([words, current["version"], dry_run(mode)]),
                    "请先试跑本次规则",
                )
                self.db.execute("INSERT INTO policy VALUES(?,?,?)", (current["version"] + 1, mode, words))
                result = "policy"
            else:
                t = self.get(clean(p.get("id"), 30))
                require(
                    t["rev"] == p.get("rev") and (op == "ask" or t["seq"] == p.get("seq")),
                    "任务已更新，请核对最新版本",
                )
                self.edit(t, p, execute)
                if execute:
                    self.schedule(t)
                self.db.execute("UPDATE tasks SET data=? WHERE id=?", (encode(t), t["id"]))
                result = t["id"]
            self.db.execute("INSERT INTO requests VALUES(?,?)", (request, encode(result)))
            return result

    def edit(self, t, p, execute):
        op, step = p.get("op"), p.get("step")
        if step is not None:
            require(isinstance(step, str))
        done, key = t["done"], t["id"]
        options = allowed(t)
        if op == "auto":
            require(execute)
            t["auto"] = p.get("auto") is True
            if not t["auto"]:
                self.db.execute(
                    "UPDATE runs SET status='paused' WHERE task=? AND status='queued' AND stage!='chat'",
                    (key,),
                )
            else:
                self.db.execute(
                    "UPDATE runs SET status='queued' WHERE task=? AND status='paused' AND stage!='chat'",
                    (key,),
                )
            self.log(t, "已允许自动领取" if t["auto"] else "暂停新领取，运行中任务继续")
        elif op == "ask":
            members = p.get("roles")
            require(execute and isinstance(members, list) and 1 <= len(members) <= len(ROLES))
            require(all(k in ROLES for k in members) and len(set(members)) == len(members))
            question = clean(p.get("text"), 900)
            group = uuid.uuid4().hex
            for role in members:
                run = self.queue(t, "chat", role, question)
                t["messages"].append(
                    dict(
                        group=group,
                        meeting=len(members) > 1,
                        role=role,
                        question=question,
                        id=run,
                        rev=t["rev"],
                    )
                )
            self.log(t, "超级节点召集讨论" if len(members) > 1 else "超级节点代问", members)
        elif op == "run":
            require(execute and step in options and step in TOOLS and not self.live(key, step))
            require(step not in t["opinions"])
            t["problems"].pop(step, None)
            self.queue(t, step)
            self.log(t, "等待席位 · " + step)
        elif op == "approve":
            require("approve" in options)
            done["approve"] = {"text": "r" + str(t["rev"]) + " 已批准"}
            self.log(t, "用户批准方案，未授权发布", t["items"])
        elif op == "revise":
            require("approve" in options and not self.live(key, "design"))
            new = checks(p.get("items"))
            self.log(t, "退回修改", dict(items=t["items"], done=done))
            t.update(rev=t["rev"] + 1, items=new, feedback=clean(p.get("text")), done={}, problems={})
            self.log(t, "修订需求，重新准备方案", new)
        elif op == "proposal":
            require("tech" in done and not t["draft"] and not t["candidate"])
            t["draft"] = {"text": clean(p.get("text")), "items": checks(p.get("items"))}
            self.log(t, "变更待核对，当前版本继续", t["draft"])
        elif op in ("defer", "adopt"):
            draft = t["draft"]
            require(
                draft and not self.live(key, "impact") and not self.live(key, "art"),
                "先等变更核对返回或取消核对",
            )
            if op == "adopt":
                require("impact" in draft and "art" in draft)
                keep = draft["impact"]["compatible"] and p.get("keep") is True
                require(
                    all(r["stage"] in (("chat", "core") if keep else ("chat",)) for r in self.live(key)),
                    "请先停止受影响的旧工作并核实返回",
                )
                self.log(t, "存档旧方案与交付记录", dict(items=t["items"], done=done))
                t["carry"] = next((r["id"] for r in self.live(key, "core")), None) if keep else None
                t["rev"] += 1
                t["items"] = draft["items"]
                invalidate(
                    t, ["ui", "handoff", "integrate", "qa", "review"] + ([] if keep else ["core", "tech"])
                )
                done.update(
                    pm={"text": done["pm"]["text"] + "\n\n用户批准的修订\n" + draft["text"]},
                    design=draft["art"],
                    approve={"text": "批准修订方案"},
                )
                t["feedback"] = ""
                t["rework"] = {k: v for k, v in t.get("rework", {}).items() if keep and k == "core"}
                self.log(
                    t, "批准修订，界面重新交接" + ("，核准复用核心" if keep else "，重新核对接口"), draft
                )
            else:
                self.log(t, "搁置提案，保留当前版本", draft)
            t["draft"] = None
            for k in ("impact", "art"):
                t["problems"].pop(k, None)
        elif op == "integrate":
            require(
                "integrate" in options and head(self.root) == t["base"],
                "前置未完成、存在提案或 Git 基线已变更",
            )
            after = {k: v for lane in DEVELOPMENT for k, v in done[lane]["files"].items()}
            patch = checked_diff(t["before"], after)
            require(patch, "没有可集成变更")
            t["round"] += 1
            t["candidate"] = fingerprint([t["base"], t["rev"], t["round"], patch])
            done["integrate"] = {"text": "c" + str(t["round"]), "patch": patch}
            self.log(t, "已组装候选 " + done["integrate"]["text"], t["candidate"])
        elif op in ("pass", "reject"):
            require(self.on_baseline(t["base"]), "Git 基线已改变")
            require(
                step in REVIEW
                and step in options
                and t["candidate"]
                and t["candidate"] == p.get("candidate")
            )
            require(not self.live(key, step), "复核任务尚未返回")
            evidence = dict(
                text=clean(p.get("text")), candidate=t["candidate"], reviewer=clean(p.get("reviewer"), 80)
            )
            if op == "pass":
                other = "qa" if step == "review" else "review"
                require(
                    done.get(other, {}).get("reviewer", "").casefold() != evidence["reviewer"].casefold(),
                    "请由另一位复核人提供独立证据",
                )
                done[step] = evidence
                self.log(t, "登记人工复核通过 · " + step, evidence)
            else:
                lane = p.get("lane")
                require(lane in DEVELOPMENT and all(r["stage"] == "chat" for r in self.live(key)))
                self.log(t, "退回 " + lane, dict(evidence=evidence, done=done))
                t.setdefault("rework", {})[lane] = dict(
                    files=done[lane]["files"],
                    candidate=t["candidate"],
                    feedback=clean(p.get("instruction")),
                )
                invalidate(t, [lane, "integrate", "qa", "review"])
        elif op == "decision":
            require(
                "release" in options
                and p.get("candidate") == t["candidate"]
                and head(self.root) == t["base"]
            )
            done["release"] = {"text": clean(p.get("text"), 300)}
            self.log(t, "记录用户决定，未触发发布", done["release"])
        elif op in ("stop", "reconcile", "resume"):
            r = self.db.execute(
                "SELECT * FROM runs WHERE id=? AND task=?", (clean(p.get("run"), 40), key)
            ).fetchone()
            require(r)
            state = r["status"]
            if op == "reconcile":
                require(state == "unknown" and p.get("confirmed") is True)
                state = "cancelled"
            elif op == "resume":
                require(execute and state == "paused")
                if r["stage"] == "chat":
                    prior = {x["id"] for x in self.live(key, "chat") if x["status"] == "paused"}
                    current = next(m for m in t["messages"] if m["id"] == r["id"])
                    for m in t["messages"]:
                        if m == current:
                            break
                        same = m["group"] == current["group"] or (
                            not current.get("meeting")
                            and not m.get("meeting")
                            and m["role"] == current["role"]
                            and m["rev"] == current["rev"]
                        )
                        require(
                            not same or m["id"] not in prior, "请先恢复或取消同一讨论中尚未处理的前序发言"
                        )
                state = "queued"
            else:
                require(state in ("queued", "paused", "running", "reserved"))
                state = "stopping" if state in ACTIVE else "cancelled"
            self.db.execute(
                "UPDATE runs SET status=?,ended=? WHERE id=?",
                (state, int(time.time()) if state == "cancelled" else None, r["id"]),
            )
            if state == "cancelled" and r["stage"] != "chat":
                t["problems"][r["stage"]] = "已取消，等待明确重试"
            self.log(t, "处置执行记录 · " + state, r["id"])
        else:
            raise ValueError("未知操作")

    def reserve(self):
        with self.lock:
            item = self.db.execute("""SELECT * FROM runs WHERE status='queued' AND seat NOT IN
                (SELECT seat FROM runs WHERE status IN ('reserved','running','stopping','unknown'))
                ORDER BY rowid LIMIT 1""").fetchone()
            if not item:
                return None
            with self.tx():
                t = self.get(item["task"])
                item = dict(item)
                if item["stage"] == "chat":
                    ctx = json.loads(item["input"])
                    ctx.update(chat_history(t, item["id"]))
                    item["input"] = encode(ctx)
                self.db.execute(
                    "UPDATE runs SET status='reserved',input=? WHERE id=?", (item["input"], item["id"])
                )
                self.log(t, "已领取，等待启动记录 · " + item["stage"], item["id"])
                return dict(item)

    def on_baseline(self, base):
        try:
            return head(self.root) == base
        except (ValueError, OSError, TimeoutError):
            return False

    def started(self, run, pid):
        with self.tx():
            r = self.db.execute("SELECT * FROM runs WHERE id=?", (run,)).fetchone()
            require(r and r["status"] == "reserved")
            self.db.execute(
                "UPDATE runs SET status='running',pid=?,started=? WHERE id=?", (pid, int(time.time()), run)
            )
            self.log(self.get(r["task"]), "已启动 · " + r["tool"] + " · " + r["stage"], run)

    def finish(self, run, text="", session="", error=""):
        with self.tx():
            r = self.db.execute("SELECT * FROM runs WHERE id=?", (run,)).fetchone()
            if not r or r["status"] not in ("running", "reserved", "stopping"):
                return False
            t = self.get(r["task"])
            stage = r["stage"]
            ctx = json.loads(r["input"])
            state = "returned"
            result = {}
            if r["status"] == "stopping":
                state = "cancelled"
            elif error or r["status"] != "running":
                state = "failed"
            elif stage != "chat" and not self.on_baseline(r["base"]):
                state = "stale"
                t["problems"][stage] = "Git 基线发生变化，结果已隔离。请恢复原提交或建立新需求。"
            elif stage != "chat" and (
                stage not in allowed(t)
                or r["base"] != t["base"]
                or (r["rev"] != t["rev"] and not (stage == "core" and t["carry"] == run))
                or (stage in REVIEW and ctx["candidate"] != t["candidate"])
            ):
                state = "stale"
            else:
                try:
                    result = output_for(stage, text, ctx)
                    if stage in DEVELOPMENT and all(
                        t["before"][k] == v for k, v in result["files"].items()
                    ):
                        raise ValueError("Branch reverted to original files")
                except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
                    error = "输出格式、文件范围或签收不符"
                    state = "failed"
            if state == "returned":
                if stage == "chat":
                    for msg in t["messages"]:
                        if msg["id"] == run:
                            msg["answer"] = result["text"]
                elif stage in ("impact", "art"):
                    t["draft"][stage] = result
                elif stage in REVIEW:
                    t["opinions"][stage] = result["text"]
                else:
                    result["revision"] = r["rev"]
                    t["done"][stage] = result
                    t.get("rework", {}).pop(stage, None)
                t["problems"].pop(stage, None)
            elif state != "stale" and stage != "chat":
                result = {}
                t["problems"][stage] = error or "已取消"
            self.db.execute(
                "UPDATE runs SET status=?,ended=?,session=?,result=? WHERE id=?",
                (state, int(time.time()), session, encode(result), run),
            )
            self.log(
                t,
                {
                    "returned": "已返回",
                    "failed": "调用失败",
                    "cancelled": "已取消",
                    "stale": "过期，已隔离",
                }[state]
                + " · "
                + stage
                + " · r"
                + str(r["rev"]),
                {"id": run, "error": error},
            )
            self.schedule(t)
            return state

    def view(self):
        with self.lock:
            tasks = []
            for row in self.db.execute("SELECT data FROM tasks ORDER BY rowid DESC"):
                t = json.loads(row[0])
                t["ready"] = allowed(t)
                t.pop("before")
                t["rework"] = {
                    k: dict(candidate=v["candidate"], feedback=v["feedback"])
                    for k, v in t.get("rework", {}).items()
                }
                for key in DEVELOPMENT:
                    if key in t["done"]:
                        t["done"][key].pop("files", None)
                t["events"] = []
                for e in self.db.execute(
                    "SELECT * FROM events WHERE task=? ORDER BY seq DESC LIMIT 100", (t["id"],)
                ):
                    event = dict(e)
                    info = json.loads(event.pop("detail"))
                    if isinstance(info, dict):
                        evidence = info.get("evidence", info)
                        event["note"] = evidence.get("text") or "\n".join(info.get("items", []))
                        event["reviewer"] = evidence.get("reviewer")
                        archived = info.get("done", {}).get("integrate")
                        if archived:
                            event["archived"] = archived["text"]
                    t["events"].append(event)
                tasks.append(t)
            runs = [
                dict(r)
                for r in self.db.execute("""SELECT id,task,rev,stage,tool,seat,status,queued,
                started,ended,session,pid FROM runs WHERE ended IS NULL OR id IN
                (SELECT id FROM runs ORDER BY rowid DESC LIMIT 150) ORDER BY rowid DESC""")
            ]
            return dict(
                project=self.root.name, tasks=tasks, policy=self.policy(), runs=runs, version=self.version
            )

    def archived_patch(self, seq):
        with self.lock:
            e = self.db.execute("SELECT detail FROM events WHERE seq=?", (seq,)).fetchone()
            require(e)
            return json.loads(e[0])["done"]["integrate"]["patch"]

    def trial(self, words):
        with self.lock:
            words = clean(words, 240)
            mode = parse_policy(words)
            order = dry_run(mode)
            version = self.policy()["version"]
            return dict(
                mode=mode,
                order=order,
                graph=dependencies(mode),
                flow=version,
                trial=fingerprint([words, version, order]),
            )
