"""Convert a coordinator brief to a preview. No interpreter or direct dispatch."""

import json
import re
import unicodedata

import fs_team_skills as skills
import fs_team_profiles as prof

_VIEW = re.compile(r"进度|进展|状态|查看|看一下|复查")
_START = re.compile(r"^(?:请|帮我|给我|我想|我需要|麻烦|现在|先|再|把|将|\s)+")
_AUTO = re.compile(
    r"(?:然后|并且|并|后|，|,|\s)*(?:立即|直接|马上|自动)?(?:开始|启动|自动)(?:自动)?(?:领取|执行|开发|运行)(?:这[个项]需求)?$"
)
_CONFIG = re.compile(
    r"配置|分配|切换|设为|换成|改为|使用|(?<!应)用(?!户|途|例|量|时|法|品|水|地|餐)|并行|指派|指定|交给"
)
_FORBID = re.compile(
    r"批准|审批通过|部署|下线|删除|重置|合并代码|修改权限|授权|运行命令|执行命令|上传|推送|(?:直接|立即|自动)发布"
)
_ALIASES = {
    "ui": ("界面", "前端"),
    "core": ("核心", "后端"),
    "qa": ("测试", "质量"),
    "pm": ("产品",),
    "design": ("设计",),
    "tech": ("技术",),
    "release": ("发布",),
}


def _creation(text):
    # Err on the side of registering only when dictation includes a negative clause.
    if re.search(r"不|否|别|暂缓|禁止|停止|暂停|取消|无需|先等|稍后|以后|不可|避免|勿", text):
        return dict(action="create", goal=text, auto=False)
    return dict(action="create", goal=_AUTO.sub("", text).rstrip(" ,。"), auto=bool(_AUTO.search(text)))


def parse(text, roles):
    text = unicodedata.normalize("NFKC", text).strip(" 。！!")
    raw = _START.sub("", text)
    match = re.match(
        r"^(?:创建|新建|登记|添加|增加)(?:一个|一条|个)?(?:新)?(?:需求|任务)[ ,:。]*(.+)", raw, re.S
    )
    if raw.startswith("@"):
        return dict(action="ask")
    if match:
        return _creation(match[1])
    if re.search(r"初始化|检查项目|检查.*(?:CI|工作流|Actions)|启用.*(?:Actions|CI)", raw, re.I):
        return dict(action="init")
    if raw in ("角色库", "打开角色库", "浏览角色库", "查看角色库", "技能库"):
        return dict(action="library")
    if _FORBID.search(raw) or re.search(r"不要|取消|别再|暂不|暂时不", raw):
        return dict(action="ask")
    if re.search(r"增加|添加|加入|新增|插入|加一|加个", raw) and re.search(
        r"角色|人员|成员|工程师|开发者|顾问|设计师|审查|专家|助手|经理|分析师|测试员|前加", raw
    ):
        return dict(action="role")
    if raw in (
        "开始执行",
        "自动执行",
        "开始自动执行",
        "开始开发",
        "启动自动领取",
        "继续执行",
        "恢复自动执行",
        "开始运行",
    ):
        return dict(action="auto", enabled=True)
    if re.fullmatch(r"(?:暂停|停止)(?:自动)?(?:执行|领取|运行)", raw):
        return dict(action="auto", enabled=False)
    candidates = [(raw.find(label), -len(label), k) for k, label in roles.items() if label in raw]
    if not candidates:
        candidates = [
            (raw.find(label), -len(label), k)
            for k, names in _ALIASES.items()
            if k in roles
            for label in names
            if label in raw
        ]
    role = min(candidates)[2] if candidates else ""
    if _VIEW.search(raw) and role and not _CONFIG.search(raw):
        return dict(action="show", step=role)
    if role and re.match("开始|运行|启动|执行", raw) and not _CONFIG.search(raw):
        return dict(action="run", step=role)
    if _CONFIG.search(raw):
        tools = [
            k
            for k, pattern in (("claude", r"claude|克劳德|克劳迪"), ("agy", r"anti[- ]?gravity|agy|反重力"))
            if re.search(pattern, raw, re.I)
        ]
        tail = re.split(r"配置|切换到|设为|换成|改为|分配|指定|使用|用", raw)
        skill = skills.suggest(" ".join(tail[1:]))
        if role == "design":
            for k, names in (
                ("apple", "苹果|apple|ios|macos"),
                ("material", "google|谷歌|material|安卓"),
                ("fluent", "fluent|微软|microsoft|windows"),
            ):
                if re.search(names, raw, re.I):
                    skill = k
        if tools or skill != "advisor":
            return dict(action="assign", step=role, tools=tools, skill="" if skill == "advisor" else skill)
    if re.match("实现|开发|增加|新增|优化|修复|支持|改进|制作|做一个|做个", raw):
        return _creation(raw)
    return dict(action="ask", step=role)


def model_context(text, roles):
    return dict(
        role="项目意图分类",
        description=text,
        roles=roles,
        skills={k: s["name"] for k, s in skills.SKILLS.items()},
        question=(
            "仅提取意图，返回 JSON。action 仅 create/assign/role/show/auto/run/init/library/ask。"
            "step 只能用 roles 键。assign 另给 tools 数组（claude 或 agy）和 skill 键。"
            "没有明确行动时选 ask，不得执行或批准任何操作。"
        ),
    )


def draft(store, p, execute, infer=None):
    text = p.get("text")
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 1200:
        raise ValueError("请用一句话描述目标，最多 1200 字")
    with store.lock:
        task = store.get(p["id"]) if isinstance(p.get("id"), str) else None
        cfg = task or prof.config(store.db)
        roles = {k: name for k, (name, _) in prof.GUIDES.items()}
        roles.update({row["id"]: row["title"] for row in cfg.get("extra", [])})
        selected = p.get("step") if p.get("step") in roles else "lead"
        version = store.policy()["version"]
        identity = {k: task[k] for k in ("id", "rev", "seq")} if task else {}
    result = parse(text, roles)
    if infer:
        try:
            suggestion = json.loads(infer(model_context(text, roles)))
            if not isinstance(suggestion, dict) or suggestion.get("action") not in (
                "create",
                "assign",
                "role",
                "show",
                "run",
                "init",
                "library",
                "ask",
                "auto",
            ):
                raise ValueError
            if result["action"] == "ask" and not _FORBID.search(text) and not text.startswith(("@", "＠")):
                if suggestion["action"] not in ("run", "auto"):
                    result = suggestion
        except (ValueError, TypeError, KeyError):
            raise ValueError("没有得到有效方案。请用本机解析或换一种说法。") from None

    def apply(summary, **body):
        return dict(action="apply", summary=summary, body=body)

    action = result["action"]
    step = result.get("step") or selected
    if not isinstance(step, str) or step not in roles:
        raise ValueError("请指定项目里已有的角色")
    if action == "create":
        goal = result.get("goal") if not infer and "goal" in result else text
        if infer:
            goal = parse(text, roles).get("goal", text)
        if not goal:
            raise ValueError("请补充要实现的内容")
        auto = execute and parse(text, roles).get("auto") is True
        info = "自动领取，使用本项目调用额度" if auto else "先登记，等待领取"
        return apply(f"新建需求 · {info}\n{goal}", op="create", goal=goal, flow=version, auto=auto)
    if action == "assign":
        tools = result.get("tools") or []
        skill = result.get("skill") or ""
        if (
            not isinstance(tools, list)
            or not all(k in ("claude", "agy") for k in tools)
            or len(set(tools)) != len(tools)
            or not isinstance(skill, str)
            or (skill and skill not in skills.SKILLS)
            or not (skill or tools)
        ):
            raise ValueError("请明确指定角色模板或执行成员")
        default = not task or bool(re.search("默认|以后|后续|整个项目", text))
        label = "新需求默认" if default else task["id"]
        choices = [skills.SKILLS[skill]["name"]] if skill else []
        choices += [{"claude": "Claude Code", "agy": "Antigravity"}[k] for k in tools]
        return apply(
            " · ".join([label, roles[step]] + choices) + (" · 并行" if len(tools) == 2 else ""),
            op="assign",
            step=step,
            tools=tools,
            skill=skill,
            **({} if default else identity),
        )
    if action in ("auto", "run"):
        if not task or not execute:
            raise ValueError("请先选择需求并在主机开启调用")
        if action == "auto":
            enabled = result.get("enabled") is True
            return apply(
                task["id"]
                + (" · 开启自动领取，使用本项目调用额度" if enabled else " · 暂停领取，运行中的工作继续"),
                op="auto",
                auto=enabled,
                **identity,
            )
        return apply(
            task["id"] + " · 启动" + roles[step] + "，使用本项目调用额度", op="run", step=step, **identity
        )
    if action == "role":
        return dict(action="role", text=text, skill=skills.suggest(text), summary="预览新增角色")
    return dict(
        action=action,
        step=step,
        text=text,
        summary={
            "init": "检查项目",
            "library": "浏览角色库",
            "show": "查看" + roles[step],
            "ask": "交给超级节点转达",
        }[action],
    )
