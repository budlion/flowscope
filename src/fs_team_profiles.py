"""Project identities and template snapshots. Templates are never shell commands."""
import json
import re
import secrets
import uuid
from fs_team_roles import name_key, validate
import fs_team_skills as skills
from fs_team_worker import TOOLS, git

GUIDES = {
    "lead": ("超级节点", "分配任务，协调交接，通过名字或角色召集讨论。"),
    "pm": ("产品经理", "明确用户目标、验收条件和失败后的恢复路径。"),
    "design": ("设计师", "给出界面层级、交互状态、动效和无障碍说明。"),
    "approve": ("方案批准", "核对需求和设计，由项目负责人批准或退回。"),
    "tech": ("技术负责人", "定义接口与两路开发边界，给出验证方法。"),
    "handoff": ("界面交接", "逐条签收需求、设计与接口，检查版本一致性。"),
    "core": ("核心开发", "实现核心逻辑，按约定提交完整文件和变更摘要。"),
    "ui": ("界面开发", "根据已签收的设计和接口交付界面文件。"),
    "integrate": ("集成候选", "检查两路补丁，生成可验收的候选。"),
    "qa": ("质量验收", "定位边界缺陷，提供独立验收建议和复现步骤。"),
    "review": ("设计复核", "核对候选的布局、动效和操作反馈，记录差异。"),
    "release": ("发布", "核对候选、复核证据和回退方案，准备 Git CI/CD 发布交接。"),
    "impact": ("影响核对", "检查变更对接口和核心实现的影响。"),
    "art": ("设计修订", "根据变更范围更新交互方案。"),
}
PEOPLE = ("Ada Alex Alice Aria Ben Blake Cora Chloe Cole Dean Eden Ella Emma Evan Finn Flora "
          "Grace Hugo Iris Jade Jay Joel Kai Lana Leo Liam Lily Lucas Maya Mia Milo Nina Noah "
          "Owen Paige Quinn Ray Reed Robin Sam Sean Sky Tess Theo Toby Vera Zoe").split()
MODES = ("git", "local", "custom")
TOOLS_AVAILABLE = ("claude", "agy")
TEAM = "@team"


def template(step):
    label, text = GUIDES[step]
    return dict(name=label, instructions=text, kind="git" if step == "release" else "role", target="")


def config(db):
    db.execute("CREATE TABLE IF NOT EXISTS team_profile(slot INTEGER PRIMARY KEY, data TEXT NOT NULL)")
    row = db.execute("SELECT data FROM team_profile WHERE slot=1").fetchone()
    if row:
        return json.loads(row[0])
    names = secrets.SystemRandom().sample(PEOPLE, len(GUIDES) * 2)
    people = {role + "." + tool: names.pop() for role in GUIDES for tool in TOOLS_AVAILABLE}
    settings = dict(people=people, templates={k: template(k) for k in GUIDES},
                    advisors={k: ["claude"] for k in GUIDES if k not in TOOLS})
    save(db, settings)
    return settings


def save(db, settings):
    db.execute("INSERT OR REPLACE INTO team_profile VALUES(1,?)", (json.dumps(settings),))


def rename(db, member, name):
    settings = config(db)
    if (not isinstance(member, str) or member not in settings["people"]
            or not isinstance(name, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,23}", name)):
        raise ValueError("请用英文字母开头，可包含数字、短横线或下划线，最多 24 个字符。")
    if member.partition(".")[0] not in settings["templates"]:
        raise ValueError("该角色已停用，保留原成员姓名。")
    if any(key != member and name_key(value) == name_key(name) for key, value in settings["people"].items()):
        raise ValueError("这个名字已有成员使用，请换一个。")
    if any(name_key(row["title"]) == name_key(name)
           for rows in ("extra", "retired") for row in settings.get(rows, [])):
        raise ValueError("这个名字已有角色使用，请换一个。")
    settings["people"][member] = name
    save(db, settings)


def set_duty(db, member, duty, previous, addressed):
    """Compare the preview with the live profile under the store's write transaction."""
    settings = config(db)
    if not isinstance(member, str) or member not in settings["people"]:
        raise ValueError("请选择项目中的成员。")
    if member.partition(".")[0] not in settings["templates"]:
        raise ValueError("该角色已停用，保留原成员职责。")
    duties = settings.setdefault("duties", {})
    if addressed != settings["people"][member] or previous != duties.get(member, ""):
        raise ValueError("成员名字或职责已更新，请重新核对后保存。")
    if not isinstance(duty, str) or len(duty) > 600 or re.search(r"[\x00\ud800-\udfff]", duty):
        raise ValueError("成员职责最多 600 字，不能包含无效字符。")
    if duty.strip():
        duties[member] = duty.strip()
    else:
        duties.pop(member, None)
    save(db, settings)


def patch_template(db, task, step, data, root, base):
    settings = config(db)
    if not isinstance(step, str) or step not in (task or settings)["templates"] or not isinstance(data, dict):
        raise ValueError("请选择节点")
    if task and (step in task["done"] or step in task.get("choices", {}) or step in task["opinions"]):
        raise ValueError("本节点已有交付，请为新需求修改默认模板")
    values = {}
    for key, limit in (("name", 36), ("instructions", 1200), ("target", 160)):
        value = data.get(key, "")
        if not isinstance(value, str) or len(value.strip()) > limit or "\0" in value:
            raise ValueError("模板内容过长或包含无效字符")
        values[key] = value.strip()
    if not values["name"] or not values["instructions"]:
        raise ValueError("请填写模板名和交付要求")
    values["kind"] = data.get("kind", "role")
    if values["kind"] not in (MODES if step == "release" else ("role",)):
        raise ValueError("请选择已支持的节点类型")
    if values["kind"] == "git" and values["target"] and not re.fullmatch(r"[\w. -]{1,150}\.ya?ml", values["target"]):
        raise ValueError("请从已提交的工作流中选择")
    if "skill" in data:
        skills.briefing(data["skill"])
        values["skill"] = data["skill"]
    check_workflow(root, base, values)
    if task:
        task.setdefault("templates", {})[step] = values
    else:
        settings["templates"][step] = values
        save(db, settings)


def check_workflow(root, base, values):
    if values["kind"] == "git" and values["target"] and values["target"] not in workflows(root, base):
        raise ValueError("当前提交缺少指定工作流，请重新选择")


def workflows(root, base):
    listing = git(root, "ls-tree", "-z", base, ".github/workflows/")
    files = []
    for entry in listing.split(b"\0"):
        if entry.startswith((b"100644 blob ", b"100755 blob ")):
            name = entry.split(b"\t", 1)[1].decode("utf-8", "replace").split("/")[-1]
            if re.fullmatch(r"[\w. -]{1,150}\.ya?ml", name):
                files.append(name)
    return files


def instructions(task, role, tool):
    templates = task.get("templates", {})
    # Only user-authored instructions travel. No project paths or staff directory.
    return {k: templates[k]["instructions"] for k in dict.fromkeys(("lead", role))
            if k in templates and (k not in GUIDES or templates[k]["instructions"] != GUIDES[k][1])}


def routed(task, role):
    return task.get("agents", {}).get(role) or [TOOLS.get(role, "claude")]


def recipients(task, payload):
    roles_allowed = set(GUIDES).union(x["id"] for x in task.get("extra", []))
    targets = payload.get("members")
    if targets is None:
        roles = payload.get("roles")
        if not isinstance(roles, list) or any(not isinstance(k, str) or k not in roles_allowed for k in roles):
            raise ValueError("请选择角色")
        targets = [k + "." + routed(task, k)[0] for k in roles]
    if not isinstance(targets, list) or not 1 <= len(targets) <= len(roles_allowed) * 2:
        raise ValueError("请选择收件成员")
    for member in targets:
        if not isinstance(member, str):
            raise ValueError("无效的成员")
        role, _, tool = member.partition(".")
        if role not in roles_allowed or tool not in routed(task, role):
            raise ValueError("人员配置已更新，请重新选择")
    if len(set(targets)) != len(targets):
        raise ValueError("同一成员只能选择一次")
    return targets


def handoff(task):
    spec = task.get("templates", {}).get("release", template("release"))
    evidence = {step: task["done"][step] for step in ("qa", "review")}
    # This checks the recorded names only. It cannot authenticate the reviewers.
    if name_key(evidence["qa"]["reviewer"]) == name_key(evidence["review"]["reviewer"]):
        raise ValueError("两项复核记录同名。请由另一位复核人提供独立证据。")
    advisors = [dict(row, summary=task["done"][row["id"]]["text"][:300])
                for row in task.get("extra", []) if row["before"] in ("integrate", "release")
                and row["id"] in task["done"]]
    return dict(template=spec, task=task["id"], revision=task["rev"], title=task["title"],
                base=task["base"], candidate=task["candidate"], decision=task["done"]["release"]["text"],
                evidence=evidence, distinctReviewers=True, advisors=advisors,
                state="manual_handoff", published=False)


def retire_role(db, key):
    """Only change the project defaults. Old jobs resolve people by their original IDs."""
    settings = config(db)
    row = next((r for r in settings.get("extra", []) if r["id"] == key), None)
    if row is None:
        raise ValueError("只能停用当前项目仍在使用的自定义角色。")
    settings["extra"].remove(row)
    settings.setdefault("retired", []).append(row)
    del settings["templates"][key], settings["advisors"][key]
    db.execute("DELETE FROM agents WHERE step=?", (key,))
    save(db, settings)


def check_slot(extra, title):
    if len(extra) >= 8:
        raise ValueError("最多同时使用 8 个自定义角色，请先在项目中停用不再需要的角色。")
    names = {name_key(v[0]) for v in GUIDES.values()} | {name_key(x["title"]) for x in extra}
    if name_key(title) in names:
        raise ValueError("已有同名角色，请使用不同的角色名。")


def _staff(settings):
    # Historical members stay addressable. Suffix names after exhausting the initial pool.
    reserved = {name_key(name) for name in settings["people"].values()}
    reserved.update(name_key(r["title"]) for rows in ("extra", "retired") for r in settings.get(rows, []))
    names = []
    suffix = 1
    while len(names) < len(TOOLS_AVAILABLE):
        for base in PEOPLE:
            name = base if suffix == 1 else f"{base}_{suffix}"
            if name_key(name) not in reserved:
                names.append(name)
        suffix += 1
    return secrets.SystemRandom().sample(names, len(TOOLS_AVAILABLE))


def add_role(db, spec, tools, skill=None):
    settings = config(db)
    spec = validate(spec)
    extra = settings.setdefault("extra", [])
    check_slot(extra, spec["title"])
    if name_key(spec["title"]) in {name_key(name) for name in settings["people"].values()}:
        raise ValueError("这个名字已有成员使用，请换一个角色名。")
    key = "role_" + uuid.uuid4().hex[:12]
    row = dict(id=key, title=spec["title"], before=spec["before"])
    extra.append(row)
    settings["templates"][key] = dict(name=spec["title"], instructions=spec["instructions"], kind="role", target="")
    if skill:
        skills.briefing(skill)
        settings["templates"][key]["skill"] = skill
    for tool, name in zip(TOOLS_AVAILABLE, _staff(settings)):
        settings["people"][key + "." + tool] = name
    settings["advisors"][key] = tools
    save(db, settings)
    return row, settings["templates"][key]
