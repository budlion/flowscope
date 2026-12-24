"""Project-local durable workflow. Only the host can attest launch or delivery."""

import contextlib
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import threading
import time
import uuid

from fs_team_model import dependencies, dry_run, parse_policy, ready, validate_paths
import fs_team_profiles as prof
import fs_team_learning as learning
import fs_team_skills as skills
from fs_team_scope import plan
from fs_team_worker import TOOLS, StageOutputError, checked_diff, head, output_for, source

ACTIVE = ("reserved", "running", "stopping", "unknown")
DEVELOPMENT = ("core", "ui")
ROLES = ("pm", "design", "tech", "core", "ui", "qa")
MODEL_STEPS = ("pm", "design", "tech", "core", "handoff", "ui")
REVIEW = ("qa", "review")
SUPPORTED = tuple(sorted(set(TOOLS.values())))
UNFINISHED = ("failed", "cancelled", "stale")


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


def team(p, valid=prof.GUIDES):
    step, names = p.get("step"), p.get("tools")
    require(
        isinstance(step, str)
        and step in valid
        and isinstance(names, list)
        and 1 <= len(names) <= 2
        and all(isinstance(n, str) and n in SUPPORTED for n in names)
        and len(set(names)) == len(names),
        "每个节点选择 1–2 个不同的可用工具",
    )
    return step, names


def assigned(t, step):
    """Records created before per-node agents keep the built-in tool."""
    return (t.get("agents") or {}).get(step) or [TOOLS.get(step, "claude")]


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
    deliveries = {x["id"]: t["done"][x["id"]]["text"][:3000] for x in t.get("extra", [])
                  if x["before"] == stage and x["id"] in t["done"]}
    if deliveries:
        data["role_deliveries"] = deliveries
    if stage.startswith("role_"):
        data["role"] = t["templates"][stage]["name"]
        data["before"] = next(x["before"] for x in t["extra"] if x["id"] == stage)
        if data["before"] == "integrate":
            # An integration advisor reviews the accepted lane summaries, never file contents.
            data["materials"].update({lane: t["done"][lane]["text"][:1200] for lane in DEVELOPMENT})
        elif t["candidate"]:
            data["candidate"] = t["candidate"]
            data["patch"] = t["done"]["integrate"]["patch"]
    if t.get("goal"):
        data["goal"] = t["goal"]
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
    speakers = [m.get("speaker", m["role"]) for m in messages if m["group"] == current["group"]]
    history = []
    for m in messages:
        if m == current:
            break
        if m["rev"] != current["rev"]:
            continue
        if m["group"] == current["group"]:
            history.append(dict(role=m["role"], speaker=m.get("speaker", m["role"]), question=m["question"], answer=m.get("answer")))
        elif (
            len(members) == 1 and not m.get("meeting") and m["role"] == current["role"]
            and m.get("member") == current.get("member") and m.get("answer")
        ):
            history.append(dict(role=m["role"], speaker=m.get("speaker", m["role"]), question=m["question"], answer=m["answer"]))
    return dict(members=members, speakers=speakers, history=history[-max(len(members), len(ROLES)):])


def invalidate(t, stages):
    stages = list(stages) + [x["id"] for x in t.get("extra", []) if x["before"] in stages]
    for k in stages:
        t["done"].pop(k, None)
        t["problems"].pop(k, None)
        t.get("batch", {}).pop(k, None)
        t.get("choices", {}).pop(k, None)
    if "integrate" in stages:
        t["candidate"] = ""
        t["opinions"] = {}


def allowed(t):
    if t["id"] == prof.TEAM:
        return []
    steps = ready(t["mode"], [k for k in t["done"] if not k.startswith("role_")])
    if t["draft"]:
        steps = [k for k in steps if k not in ("integrate", "qa", "review", "release")]
        steps.extend(k for k in ("impact", "art") if k not in t["draft"])
    # Custom workers gate their named stage only, preserving other parallel lanes.
    pending = {}
    for x in t.get("extra", []):
        if x["id"] not in t["done"]:
            pending.setdefault(x["before"], []).append(x["id"])
    return [node for step in steps for node in pending.get(step, [step])]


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
            CREATE TABLE IF NOT EXISTS agents(step TEXT PRIMARY KEY, tools TEXT NOT NULL);
        """)
        with self.db:
            prof.config(self.db)
        self.available = set(SUPPORTED)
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
                    if not t["done"].get("release"):
                        t["resumeAuto"] = True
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

    def defaults(self):
        out = {**{k: [v] for k, v in TOOLS.items()}, **prof.config(self.db)["advisors"]}
        if len(self.available) == 1:
            out = {k: sorted(self.available) for k in out}
        for r in self.db.execute("SELECT step,tools FROM agents").fetchall():
            if r["step"] in out:
                out[r["step"]] = json.loads(r["tools"])
        return out

    def launch(self, t, step, names=None, directive=None):
        """One job per assigned tool. Siblings stay tracked until every one has settled."""
        names = names or assigned(t, step)
        t.setdefault("choices", {}).pop(step, None)
        batch = t.setdefault("batch", {})
        batch.pop(step, None)
        if len(names) == 1:
            self.queue(t, step, tool=names[0] if directive else None, directive=directive)
        else:
            batch[step] = {tool: self.queue(t, step, tool=tool, directive=directive) for tool in names}

    def settle(self, t, step):
        """Publish candidates only after every sibling stopped. Results stay in runs."""
        batch = t.get("batch", {}).get(step)
        if not batch or self.live(t["id"], step):
            return
        found = []
        for tool, run in batch.items():
            r = self.db.execute("SELECT status,result FROM runs WHERE id=?", (run,)).fetchone()
            if r and r["status"] == "returned":
                result = json.loads(r["result"])
                found.append(dict(id=run, tool=tool, text=result["text"], hash=fingerprint(result)))
        t.setdefault("choices", {})[step] = found
        if len(found) == len(batch):
            t["problems"].pop(step, None)
        else:
            t["problems"].setdefault(step, "部分执行未完成，可重试该工具或选用已返回结果")

    def accept(self, t, stage, rev, result):
        if stage in ("impact", "art"):
            t["draft"][stage] = result
        elif stage in REVIEW:
            t["opinions"][stage] = result["text"]
        else:
            result["revision"] = rev
            t["done"][stage] = result
            t.get("rework", {}).pop(stage, None)
        t["problems"].pop(stage, None)

    def flow(self, t, src, dest, label, text, member=None):
        if not text:
            return
        event = dict(id=uuid.uuid4().hex, rev=t["rev"], at=int(time.time()), label=label,
                     text=" ".join(text.split())[:180], member=member, to=dest)
        event["from"] = src
        t["flows"] = (t.get("flows", []) + [event])[-60:]

    def queue(self, t, stage, role=None, question=None, tool=None, directive=None):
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
        paired = tool is not None
        tool = tool or assigned(t, role or stage)[0]
        member = (role or stage) + "." + tool
        # Project-wide guidance is frozen per call, including private chats and paired runs.
        profile = prof.config(self.db)
        ctx["worker"] = profile["people"][member]
        duty = profile.get("duties", {}).get(member)
        if duty:
            ctx["member_duty"] = duty
        if directive:
            ctx["task_instruction"] = directive
            self.flow(t, "lead", stage, "派发", directive, member)
        if stage == "chat":
            self.flow(t, "lead", role, "代问", question, member)
        else:
            parents = dependencies(t["mode"]).get(ctx.get("before", stage), [])
            sources = [k for k in parents if k in ctx["materials"]]
            for k in sources:
                self.flow(t, k, stage, "交接", ctx["materials"][k], member)
            for k, value in ctx.get("role_deliveries", {}).items():
                self.flow(t, k, stage, "交接", value, member)
            if stage in REVIEW:
                self.flow(t, "integrate", stage, "复核", "候选 " + t["candidate"][:12] + " · " + t["title"], member)
            elif stage == "ui":
                self.flow(t, "handoff", stage, "签收", t["done"]["handoff"]["text"], member)
            elif stage == "tech":
                self.flow(t, "approve", stage, "通过", t["done"]["approve"]["text"], member)
            elif not directive and not sources and not ctx.get("role_deliveries"):
                self.flow(t, "lead", stage, "派发", t["title"], member)
        target = role or stage
        template = t.get("templates", {}).get(target, {})
        ctx["role_skill"] = skills.briefing(skills.for_role(target,template))
        guidance = learning.active(self.db,target)
        if guidance:
            ctx["reviewed_practices"] = guidance
        ctx["node_template"] = prof.instructions(t, role or stage, tool)
        seat = "chat" if stage == "chat" else "change" if stage in ("impact", "art") and not paired else tool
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
                (step in (*MODEL_STEPS, "impact", "art") or step.startswith("role_"))
                and not self.live(t["id"], step)
                and step not in t["problems"]
                and step not in t.get("batch", {})
            ):
                if set(assigned(t, step)) <= self.available:
                    self.launch(t, step)
                else:
                    t["problems"][step] = "未找到所选工具，请调整节点成员。"

    def create(self, p):
        policy = self.policy()
        require(p.get("flow") == policy["version"])
        n = self.db.execute("SELECT COUNT(*) FROM tasks WHERE id!=?", (prof.TEAM,)).fetchone()[0] + 1
        base = head(self.root)
        paths = {k: p.get(k) for k in DEVELOPMENT}
        if "goal" in p:
            goal = clean(p["goal"])
            require(not any(k in p for k in DEVELOPMENT))
            require(isinstance(p.get("picks", {}), dict))
            if p.get("picks") and any(p["picks"].values()):
                require(p.get("base") == base, "项目提交已变化，请重新选择文件")
            paths = plan(self.root, base, "T-" + str(n), goal, p.get("picks"))
            p = dict(p, title=goal.splitlines()[0][:60], items=p.get("items") or [goal[:300]])
        require(
            all(
                isinstance(v, list) and 1 <= len(v) <= 10 and all(isinstance(i, str) for i in v)
                for v in paths.values()
            ),
            "每个分支选择 1–10 个文件",
        )
        validate_paths(paths["core"], paths["ui"])
        before = source(self.root, base, paths["core"] + paths["ui"])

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
            agents=self.defaults(),
            templates=prof.config(self.db)["templates"],
            extra=prof.config(self.db).get("extra", []),
            goal=p.get("goal", "").strip(),
            batch={},
            choices={},
        )
        platform = skills.infer_platform(t["goal"])
        if platform:
            for node, chosen in (("ui", platform), ("design", skills.PLATFORM[platform])):
                if t["templates"][node] == prof.template(node):
                    t["templates"][node]["skill"] = chosen
        self.schedule(t)
        self.log(t, "超级节点已登记需求", dict(items=t["items"], base=base, flow=t["flow"]))
        return t["id"]

    def project_chat(self):
        row = self.db.execute("SELECT data FROM tasks WHERE id=?", (prof.TEAM,)).fetchone()
        t = json.loads(row[0]) if row else dict(
            id=prof.TEAM, title="项目讨论", base=head(self.root), rev=1, seq=0, items=[], done={},
            draft=None, problems={}, messages=[], before={}, auto=False, candidate="", opinions={}
        )
        settings = prof.config(self.db)
        return dict(t, agents=self.defaults(), templates=settings["templates"], extra=settings.get("extra", []))

    def change(self, p, execute, budget=None):
        op = p.get("op")
        request = clean(p.get("request"), 80)
        with self.tx():
            prior = self.db.execute("SELECT result FROM requests WHERE id=?", (request,)).fetchone()
            if prior:
                return json.loads(prior[0])
            require(execute or not p.get("auto"), "请在本机明确开启执行")
            if op == "learn":
                role, src = clean(p.get("role"), 50), clean(p.get("source"), 40)
                scope = self.get(src) if src != prof.TEAM else prof.config(self.db)
                require(role in prof.GUIDES or role in scope.get("templates", {}))
                require(learning.suggest(self.db, role, clean(p.get("text"),160),src),
                        "请填写 4–160 字不重复的做法，移除敏感信息、链接与命令。每个角色最多 30 条。")
                result = "learn"
            elif op == "learnReview":
                require(learning.decide(self.db,p.get("key"),p.get("action")), "这条经验已发生变化")
                result = "learnReview"
            elif op == "assign" and p.get("id") is None:
                self.assign(None,p)
                result = "assign"
            elif op == "retireRole":
                require(p.get("id") is None, "停用只适用于项目默认流程，已有需求保留原角色。")
                prof.retire_role(self.db, clean(p.get("step"), 50))
                result = "retireRole"
            elif op == "addRole":
                tools = team(dict(step="lead", tools=p.get("tools")))[1]
                row, spec = prof.add_role(self.db, p.get("role"), tools,p.get("skill"))
                result = row["id"]
                if p.get("id"):
                    t = self.get(clean(p["id"], 30))
                    before = row["before"]
                    require(t["id"] != prof.TEAM and t["seq"] == p.get("seq") and t["rev"] == p.get("rev")
                            and before not in t["done"] and not self.live(t["id"], before)
                            and before not in t.get("batch", {}) and before not in t["opinions"]
                            and not t.get("draft") and not t["auto"],
                            "该步骤已启动或处于自动模式，请仅应用于后续需求。")
                    # Older tasks can include advisors that are no longer project defaults.
                    prof.check_slot(t.get("extra", []), row["title"])
                    t.setdefault("extra", []).append(row)
                    t.setdefault("templates", {})[result] = spec
                    t.setdefault("agents", {})[result] = tools
                    self.log(t, "增加角色 · " + row["title"])
            elif op == "rename":
                prof.rename(self.db, p.get("member"), p.get("name"))
                result = "rename"
            elif op == "duty":
                require(p.get("id") is None, "成员职责适用于整个项目。")
                prof.set_duty(self.db, p.get("member"), p.get("duty"), p.get("previous"), p.get("addressed"))
                result = "duty"
            elif op == "template" and p.get("id") is None:
                prof.patch_template(self.db, None, p.get("step"), p.get("template"), self.root, head(self.root))
                result = "template"
            elif op == "create":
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
            elif op == "agents" and p.get("id") is None:
                step, names = team(p, prof.config(self.db)["templates"])
                self.db.execute("INSERT OR REPLACE INTO agents VALUES(?,?)", (step, encode(names)))
                result = "agents"
            else:
                if p.get("id") == prof.TEAM:
                    require(op in ("ask", "stop", "resume", "reconcile"))
                    t = self.project_chat()
                else:
                    t = self.get(clean(p.get("id"), 30))
                require(
                    t["rev"] == p.get("rev") and (op == "ask" or t["seq"] == p.get("seq")),
                    "任务已更新，请核对最新版本",
                )
                if t["id"] != prof.TEAM:
                    t.setdefault("templates", {k: prof.template(k) for k in prof.GUIDES})
                self.edit(t, p, execute)
                if execute:
                    self.schedule(t)
                self.db.execute("UPDATE tasks SET data=? WHERE id=?", (encode(t), t["id"]))
                result = t["id"]
            if budget is not None and op in ("run", "ask", "resume", "retry"):
                queued = self.db.execute("SELECT count(*) FROM runs WHERE status='queued'").fetchone()[0]
                require(queued <= budget, "剩余额度不足，未新增调用。请在主机增加额度。")
            self.db.execute("INSERT INTO requests VALUES(?,?)", (request, encode(result)))
            return result

    def assign(self, t, p):
        node = p.get("step")
        templates = (t or prof.config(self.db))["templates"]
        require(isinstance(node,str) and node in templates and (p.get("skill") or p.get("tools")))
        if p.get("skill"):
            spec = dict(templates[node],skill=p["skill"])
            if t:
                self.edit(t,dict(op="template",step=node,template=spec),False)
            else:
                prof.patch_template(self.db,None,node,spec,self.root,head(self.root))
        if p.get("tools"):
            _, tools = team(p, templates)
            if t:
                self.edit(t,dict(op="agents",step=node,tools=tools),False)
            else:
                self.db.execute("INSERT OR REPLACE INTO agents VALUES(?,?)", (node, encode(tools)))

    def edit(self, t, p, execute):
        op, step = p.get("op"), p.get("step")
        if step is not None:
            require(isinstance(step, str))
        done, key = t["done"], t["id"]
        options = allowed(t)
        if op in ("ask", "run") and "addressed" in p:
            # Resolve and pin display names in the same transaction as queueing.
            recipients = prof.recipients(t, p)
            people = prof.config(self.db)["people"]
            require(p["addressed"] == [people[m] for m in recipients],
                    "成员名字已变更，请重新确认收件人")
        if op == "assign":
            self.assign(t,p)
        elif op == "auto":
            require(execute)
            t.pop("resumeAuto", None)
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
            members = prof.recipients(t, p)
            require(execute, "请先开启调用")
            question = clean(p.get("text"), 900)
            group = uuid.uuid4().hex
            independent = p.get("parallel") is True
            if independent:
                require(len(members) == 2 and len({m.split(".")[0] for m in members}) == 1,
                        "并行征询需要同一节点的两名不同成员")
            addressed = {m.split(".")[0] for m in members}
            if len(addressed) == 1:
                learning.observe(self.db, next(iter(addressed)), re.sub(r"^[@＠][\w-]+\s*", "", question), key)
            for member in members:
                role, tool = member.split(".")
                require(tool in self.available, "未找到所选成员的工具")
                run = self.queue(t, "chat", role, question, tool)
                if independent:
                    self.db.execute("UPDATE runs SET seat=? WHERE id=?", (tool, run))
                t["messages"].append(
                    dict(
                        group=uuid.uuid4().hex if independent else group,
                        parallel=independent,
                        meeting=len(members) > 1,
                        role=role,
                        member=member,
                        speaker=prof.config(self.db)["people"][member],
                        question=question,
                        id=run,
                        rev=t["rev"],
                    )
                )
            self.log(t, "超级节点并行征询" if independent else
                     "超级节点召集讨论" if len(members) > 1 else "超级节点代问", members)
        elif op == "run":
            require(execute and step in options and (step in TOOLS or step.startswith("role_")) and not self.live(key, step))
            names, directive = assigned(t, step), None
            if any(k in p for k in ("members", "addressed", "directive")):
                require("addressed" in p and "members" in p, "请确认派发成员")
                require(all(m.split(".")[0] == step for m in recipients), "每次只能派发给一个节点")
                directive = clean(p.get("directive"), 900)
                names = [m.split(".")[1] for m in recipients]
            require(set(names) <= self.available, "请先选择已安装的工具")
            require(step not in t["opinions"])
            require(not t.get("choices", {}).get(step), "请先选用候选结果或重试未完成的工具")
            t["problems"].pop(step, None)
            self.launch(t, step, names, directive)
            self.log(t, "等待席位 · " + step)
        elif op == "template":
            require(not self.live(key, step) and step not in t.get("batch", {}) and step not in (t["draft"] or {}))
            prof.patch_template(self.db, t, step, p.get("template"), self.root, t["base"])
            self.log(t, "调整节点模板 · " + step)
        elif op == "agents":
            step, names = team(p, t.get("templates", prof.GUIDES))
            require(
                not self.live(key, step)
                and step not in done
                and step not in t["opinions"]
                and step not in (t["draft"] or {})
                and step not in t.get("batch", {}),
                "该节点已有运行或结果，无法调整工具",
            )
            t["agents"] = {**{k: [v] for k, v in TOOLS.items()}, **t.get("agents", {}), step: names}
            self.log(t, "调整节点工具 · " + step, names)
        elif op == "choose":
            batch = t.get("batch", {}).get(step, {})
            entry = next((c for c in t.get("choices", {}).get(step, []) if c["id"] == p.get("run")), None)
            require(entry and step in options and not self.live(key, step), "候选尚未全部返回或已失效")
            r = self.db.execute(
                "SELECT * FROM runs WHERE id=? AND task=? AND stage=? AND status='returned'",
                (entry["id"], key, step),
            ).fetchone()
            require(r and batch.get(r["tool"]) == r["id"], "候选尚未全部返回或已失效")
            result = json.loads(r["result"])
            require(
                fingerprint(result) == entry["hash"]
                and r["base"] == t["base"]
                and self.on_baseline(t["base"])
                and (r["rev"] == t["rev"] or (step == "core" and r["id"] in t.get("carried", [])))
                and (step not in REVIEW or json.loads(r["input"])["candidate"] == t["candidate"]),
                "候选已过期，请重新运行",
            )
            self.accept(t, step, r["rev"], result)
            t["batch"].pop(step, None)
            t["choices"].pop(step, None)
            self.log(t, "已选用候选 · " + step + " · " + r["tool"], r["id"])
        elif op == "retry":
            batch = t.get("batch", {}).get(step, {})
            tool = p.get("tool")
            require(execute and step in options and isinstance(tool, str) and tool in batch)
            old = self.db.execute("SELECT status FROM runs WHERE id=?", (batch[tool],)).fetchone()
            require(tool in self.available, "未找到所选工具")
            require(old and old["status"] in UNFINISHED, "仅可重试未成功的工具")
            t["choices"].pop(step, None)
            t["problems"].pop(step, None)
            batch[tool] = self.queue(t, step, tool=tool)
            self.log(t, "重试 · " + step + " · " + tool, batch[tool])
        elif op == "approve":
            require("approve" in options)
            done["approve"] = {"text": "r" + str(t["rev"]) + " 已批准"}
            for step in ("pm", "design"):
                self.flow(t, step, "approve", "评审通过", done[step]["text"])
            self.log(t, "用户批准方案，未授权发布", t["items"])
        elif op == "revise":
            require("approve" in options and not self.live(key, "design"))
            new = checks(p.get("items"))
            self.log(t, "退回修改", dict(items=t["items"], done=done))
            t.update(rev=t["rev"] + 1, items=new, feedback=clean(p.get("text")), done={}, problems={})
            t.update(batch={}, choices={})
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
                siblings = t.get("batch", {}).get("core", {})
                t["carried"] = [r["id"] for r in self.live(key, "core")] + list(siblings.values()) if keep else []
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
            invalidate(t, ["impact", "art"])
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
            for lane in DEVELOPMENT:
                self.flow(t, lane, "integrate", "集成", done[lane]["text"])
            self.log(t, "已组装候选 " + done["integrate"]["text"], t["candidate"])
        elif op in ("pass", "reject"):
            require(self.on_baseline(t["base"]), "Git 基线已改变")
            require(
                step in REVIEW
                and step in options
                and t["candidate"]
                and t["candidate"] == p.get("candidate")
            )
            require(not self.live(key, step) and (op == "reject" or not t.get("choices", {}).get(step)), "请先完成复核并选择候选")
            evidence = dict(
                text=clean(p.get("text")), candidate=t["candidate"], reviewer=clean(p.get("reviewer"), 80)
            )
            if op == "pass":
                other = "qa" if step == "review" else "review"
                require(
                    prof.name_key(done.get(other, {}).get("reviewer", "")) != prof.name_key(evidence["reviewer"]),
                    f"{prof.GUIDES[other][0]}已有同名复核人。请由另一位复核人提供独立证据。",
                )
                done[step] = evidence
                self.flow(t, step, "release", "验收通过", evidence["text"])
                self.log(t, "登记人工复核通过 · " + step, evidence)
            else:
                lane = p.get("lane")
                require(lane in DEVELOPMENT and all(r["stage"] == "chat" for r in self.live(key)))
                learning.observe(self.db, lane, clean(p.get("instruction")),key)
                self.flow(t, step, lane, "退回", clean(p.get("instruction")))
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
            prof.check_workflow(self.root, t["base"], t["templates"]["release"])
            done["release"] = {"text": clean(p.get("text"), 300)}
            done["release"]["handoff"] = prof.handoff(t)
            self.flow(t, "release", "lead", "决定已记录", done["release"]["text"])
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
                            and m.get("member") == current.get("member")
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
                if t.get("batch", {}).get(r["stage"], {}).get(r["tool"]) == r["id"]:
                    self.settle(t, r["stage"])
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
            member = t.get("batch", {}).get(stage, {}).get(r["tool"]) == run
            kept = stage == "core" and (t["carry"] == run or run in t.get("carried", []))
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
                or (r["rev"] != t["rev"] and not kept)
                or (stage in REVIEW and ctx["candidate"] != t["candidate"])
            ):
                state = "stale"
            else:
                try:
                    result = output_for(stage, text, ctx)
                    if stage in DEVELOPMENT and all(
                        t["before"][k] == v for k, v in result["files"].items()
                    ):
                        raise StageOutputError("文件已全部还原至原始基线，请核对返工要求并保留有效改动后重试。")
                except StageOutputError as exc:
                    error = str(exc)
                    state = "failed"
                except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
                    error = "无法校验工具输出，请核对本阶段的输出要求后重试。"
                    state = "failed"
            if state == "returned":
                if stage == "chat":
                    for msg in t["messages"]:
                        if msg["id"] == run:
                            msg["answer"] = result["text"]
                elif not member:
                    self.accept(t, stage, r["rev"], result)
                # A sibling's result waits in runs until all have settled and the user chooses.
            elif state != "stale" and stage != "chat":
                result = {}
                t["problems"][stage] = error or "已取消"
            self.db.execute(
                "UPDATE runs SET status=?,ended=?,session=?,result=? WHERE id=?",
                (state, int(time.time()), session, encode(result), run),
            )
            if member:
                self.settle(t, stage)
            if state == "returned":
                if stage == "chat":
                    msg = next(m for m in t["messages"] if m["id"] == run)
                    self.flow(t, msg["role"], "lead", "回复", result["text"], msg.get("member"))
                else:
                    self.flow(t, stage, "lead", "候选返回" if member else "已返回", result["text"], stage + "." + r["tool"])
            self.schedule(t)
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
            return state

    def summary(self):
        """Only counts cross project windows. Cache until the next transaction."""
        with self.lock:
            if getattr(self, "_count_version", None) != self.version:
                counts = dict(self.db.execute(
                    "SELECT status,COUNT(*) FROM runs WHERE ended IS NULL GROUP BY status"
                ).fetchall())
                total = waiting = 0
                busy = {r[0] for r in self.db.execute(
                    "SELECT DISTINCT task FROM runs WHERE ended IS NULL AND stage!='chat'"
                )}
                for row in self.db.execute("SELECT id,data FROM tasks WHERE id!=?", (prof.TEAM,)):
                    total += 1
                    task = json.loads(row["data"])
                    if ("release" not in task["done"] and
                            (row["id"] not in busy or task["problems"] or task.get("choices"))):
                        waiting += 1
                self._counts = dict(
                    total=total, waiting=waiting, queued=counts.get("queued", 0),
                    running=sum(counts.get(k, 0) for k in ("running", "reserved", "stopping")),
                    paused=counts.get("paused", 0) + counts.get("unknown", 0),
                )
                self._count_version = self.version
            return dict(self._counts)

    def view(self):
        with self.lock:
            tasks = []
            settings = prof.config(self.db)
            discussion = dict(id=prof.TEAM, rev=1, seq=0, messages=[])
            for row in self.db.execute("SELECT data FROM tasks ORDER BY rowid DESC"):
                t = json.loads(row[0])
                if t["id"] == prof.TEAM:
                    discussion = {k: t[k] for k in ("id", "rev", "seq", "messages", "flows") if k in t}
                    continue
                t["ready"] = allowed(t)
                t["templates"] = {**{k: prof.template(k) for k in prof.GUIDES}, **t.get("templates", {})}
                t.pop("before")
                t["agents"] = {**{k: [TOOLS.get(k, "claude")] for k in prof.GUIDES}, **t.get("agents", {})}
                t["choices"] = {
                    k: [dict(id=c["id"], tool=c["tool"], text=c["text"]) for c in v]
                    for k, v in t.get("choices", {}).items()
                }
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
                project=self.root.name,
                learning=learning.items(self.db),
                skills=skills.catalog(),
                defaults=self.defaults(),
                extra=settings.get("extra", []),
                retired=settings.get("retired", []),
                people=settings["people"], templates=settings["templates"], discussion=discussion,
                duties=settings.get("duties", {}),
                available=sorted(self.available),
                tasks=tasks,
                policy=self.policy(),
                runs=runs,
                version=self.version,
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
