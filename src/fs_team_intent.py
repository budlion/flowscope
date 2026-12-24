"""Convert a coordinator brief to a preview. No interpreter or direct dispatch."""

import json
import re
import unicodedata

import fs_team_skills as skills
import fs_team_profiles as prof

_VIEW = re.compile(r"进度|进展|状态|查看|看一下|复查")
_START = re.compile(r"^(?:请|帮我|给我|我想|我需要|麻烦|现在|先|再|把|将|\s)+")
_TAIL = r"(?:这[个项条]需求|这[个项条]任务|它)?$"
# Explicit start phrases may follow the brief directly. A bare "并执行" must follow a pause,
# otherwise "上传并执行" inside a requirement body would be read as a command.
_AUTO = re.compile(
    r"(?:然后|随后|接着|之后|并且|并|后|[,;、。]|\s)*"
    r"(?:(?:立即|直接|马上|自动)?(?:开始|启动|自动)(?:自动)?(?:领取|执行|开发|运行)|(?:立即|马上)(?:执行|运行|领取))"
    + _TAIL
    + r"|(?:[,;、。]|\s)+(?:然后|随后|接着|之后|并且|并)(?:执行|运行|领取)"
    + _TAIL
)
_GO = r"并(?:立即|直接|马上|自动)?(?:开始|启动)?(?:执行|运行|领取)"
_CREATE = re.compile(
    rf"^(?:创建|新建|登记|添加|增加)(?P<pre>{_GO})?(?:一个|一条|一项|个)?(?:新)?(?:需求|任务)(?P<post>{_GO})?"
    r"[ ,:;。、]*(?P<goal>.+)",
    re.S,
)
_LEAD = re.compile("实现|开发|增加|新增|优化|修复|支持|改进|制作|做一个|做个")
_CONFIG = re.compile(
    r"配置|分配|切换|设为|换成|改为|改用|换用|使用|(?<!应)用(?!户|途|例|量|时|法|品|水|地|餐)|并行|指派|指定|交给"
)
_TOOLS = (("claude", r"claude|克劳德|克劳迪"), ("agy", r"anti[- ]?gravity|agy|反重力"))
# Commands that this parser never turns into an action.
_FORBID = re.compile(
    r"批准|审批|approve|部署|下线|删除|重置|合并代码|修改权限|授权|运行命令|执行命令|上传|推送"
    r"|(?:直接|立即|自动|马上|现在就)(?:发布|上线|发版)",
    re.I,
)
# Inside a requirement body 上传/删除 are ordinary words. Only these stop an automatic start.
_SENSITIVE = re.compile(
    r"批准|审批通过|approve|(?:直接|立即|自动|马上|现在就)(?:发布|上线|发版|部署|合并|推送)|修改权限|(?:运行|执行)命令",
    re.I,
)
_NEG_BODY = re.compile(r"不|否|别|暂缓|禁止|停止|暂停|取消|无需|先等|稍后|以后|不可|避免|勿|算了|等等|等一下")
_NEG = re.compile(
    r"不要|不用|不必|不想|不能|不可|不准|不许|无需|(?<![类分区识级特个性鉴辨])别|勿|取消|暂不|暂时不|暂缓|先不|禁止"
    r"|算了|等一下|等等|稍后再|以后再|回头再"
)
_ASKING = re.compile(
    r"\?|吗\s*$|要不要|能不能|可不可以|该不该|是不是(?:要|该)|是否(?:要|该|需要|开始|执行|启动)"
)
_DOUBT = re.compile(
    r"\?|吗|呢\s*$|是否|要不要|能不能|可不可以|是不是|该不该|还是|或者|或许|也许|可能|大概|好像|要么|怎么|如何|为什么|哪个|哪位"
)
_CORRECT = re.compile(r"不是|说的是|我是说|应该是|搞错|弄错|说错|错了|纠正|更正")
_UI_NODE = re.compile(r"(?<![a-z0-9_])ui\s*节点", re.I)
_ALIASES = {
    "ui": ("界面", "前端"),
    "core": ("核心", "后端"),
    "qa": ("测试", "质量"),
    "pm": ("产品",),
    "design": ("设计",),
    "tech": ("技术",),
    "release": ("发布",),
}


def _creation(text, auto=False):
    # Err on the side of registering only: a negative, a question or a sensitive step keeps it inert.
    if _NEG_BODY.search(text) or _ASKING.search(text) or _SENSITIVE.search(text):
        return dict(action="create", goal=text, auto=False)
    goal = _AUTO.sub("", text).strip(" ,;:、。")
    return dict(action="create", goal=goal, auto=auto or bool(_AUTO.search(text)))


def _hold(reason, step=""):
    return dict(action="ask", step=step, hold=reason)


def parse(text, roles):
    text = unicodedata.normalize("NFKC", text).strip().strip(" 。!,;、")
    raw = _START.sub("", text)
    if raw.startswith("@"):
        return dict(action="ask", hold="mention")
    match = _CREATE.match(raw)
    if match:
        return _creation(match["goal"], bool(match["pre"] or match["post"]))
    candidates = [(raw.find(label), -len(label), k) for k, label in roles.items() if label in raw]
    if not candidates:
        candidates = [
            (raw.find(label), -len(label), k)
            for k, names in _ALIASES.items()
            if k in roles
            for label in names
            if label in raw
        ]
        # Dictation may space or case the acronym differently. Keep the original brief intact.
        if "ui" in roles and (ui := _UI_NODE.search(raw)):
            candidates.append((ui.start(), -len(ui[0]), "ui"))
    role = min(candidates)[2] if candidates else ""
    tools = [k for k, pattern in _TOOLS if re.search(pattern, raw, re.I)]
    adding = bool(
        re.search(r"增加|添加|加入|新增|插入|加一|加个", raw)
        and re.search(r"角色|人员|成员|工程师|开发者|顾问|设计师|审查|专家|助手|经理|分析师|测试员|前加", raw)
    )
    if _LEAD.match(raw) and not adding and not tools:
        # A requirement stated as a brief. Its body may mention 上传 or 删除 without being a command.
        return _creation(raw)
    if _CORRECT.search(raw):
        return _hold("correct", role)
    if _FORBID.search(raw):
        return _hold("forbid")
    if _NEG.search(raw):
        return _hold("negative")
    viewing = bool(_VIEW.search(raw) and role and not _CONFIG.search(raw))
    if _DOUBT.search(raw):
        # A question may still open a read-only view. It never starts or changes anything.
        return dict(action="show", step=role) if viewing and not adding else _hold("doubt", role)
    if re.search(r"初始化|检查项目|检查.*(?:CI|工作流|Actions)|启用.*(?:Actions|CI)", raw, re.I):
        return dict(action="init")
    if raw in ("角色库", "打开角色库", "浏览角色库", "查看角色库", "技能库"):
        return dict(action="library")
    if adding:
        return dict(action="role")
    if raw == "自动执行" or re.fullmatch(
        r"(?:开始|启动|继续|恢复)(?:自动)?(?:执行|领取|开发|运行)(?:这[个项条]需求|吧)?", raw
    ):
        return dict(action="auto", enabled=True)
    if re.fullmatch(r"(?:暂停|停止)(?:自动)?(?:执行|领取|运行)", raw):
        return dict(action="auto", enabled=False)
    if viewing:
        return dict(action="show", step=role)
    if role and re.match("开始|运行|启动|执行", raw) and not _CONFIG.search(raw):
        return dict(action="run", step=role)
    # Resolve "配置设计师节点" before inferring a skill from the node's own name.
    picker = re.fullmatch(r"(?:打开|修改|编辑)?(?:配置|设置|调整)\s*(.{1,40})", raw)
    if picker and not tools:
        node = re.sub(r"的?成员$", "", picker[1]).strip()
        target = re.sub(r"节点$", "", node).strip()
        if target in ("", "当前", "这个", "角色", "当前角色"):
            return dict(action="configure")
        if role == "ui" and _UI_NODE.fullmatch(node):
            return dict(action="configure", step=role)
        if role and any(label in (node, target) for label in (roles[role], *_ALIASES.get(role, ()))):
            return dict(action="configure", step=role)
    if _CONFIG.search(raw):
        tail = re.split(r"配置|切换到|设为|换成|改为|改用|换用|分配|指定|使用|用", raw)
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


_TOOL_NAMES = {"claude": "Claude Code", "agy": "Antigravity"}
_ENABLE = "在主机开启调用后，选中这个需求说「开始执行」即可领取。"
_REASONS = {
    "mention": "按 @ 转达给指定成员，不改动配置。",
    "correct": "听起来是在纠正角色，未改动任何配置，请确认后再说一次。",
    "forbid": "批准、发布、删除、上传等操作不能用一句话直接执行，请在对应页面由负责人确认。",
    "negative": "包含否定或暂缓，未执行任何操作。",
    "doubt": "听起来是疑问或有多种理解，未执行任何操作。",
}


def _members(tools):
    names = "、".join(_TOOL_NAMES.get(k, str(k)) for k in tools) or "未指定"
    return names + ("（并行）" if len(tools) > 1 else "")


def draft(store, p, execute, infer=None, *, remaining=None):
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
        defaults = store.defaults()
        project = prof.config(store.db).get("templates") or {}
    local = parse(text, roles)
    result = local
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
            # A held brief (negative, question, correction, mention, sensitive) stays with the lead.
            if result["action"] == "ask" and not result.get("hold") and not text.startswith(("@", "＠")):
                if suggestion["action"] not in ("run", "auto"):
                    result = suggestion
        except (ValueError, TypeError, KeyError):
            raise ValueError("没有得到有效方案。请用本机解析或换一种说法。") from None

    # A one-off model preview may have spent the last free call.
    if infer and remaining is not None:
        remaining = max(0, remaining - 1)

    def apply(lines, detail, **body):
        return dict(action="apply", summary="\n".join(lines), detail=detail, body=body)

    action = result["action"]
    step = result.get("step") or selected
    if not isinstance(step, str) or step not in roles:
        raise ValueError("请指定项目里已有的角色")
    if action == "create":
        goal = local.get("goal", text)
        if not goal:
            raise ValueError("请补充要实现的内容")
        wanted = local.get("auto") is True
        auto = bool(execute and wanted and remaining != 0)
        scope = "本项目 · 新需求"
        if auto:
            info, quota, note = "自动领取，使用本项目调用额度", "占用本项目调用额度（领取后每一步各计一次）", ""
        elif wanted:
            info, quota = "仅登记，不自动执行", "不占用调用额度"
            note = (
                "本次额度不足，改为仅登记。请主机补充额度。"
                if execute
                else "主机未开启调用，已改为仅登记。" + _ENABLE
            )
        else:
            info, quota, note = "先登记，等待领取", "不占用调用额度", ""
        lines = [f"新建需求 · {info}", goal, "作用域：" + scope, "额度：" + quota] + ([note] if note else [])
        return apply(
            lines,
            dict(scope=scope, quota=auto, requested=wanted, note=note),
            op="create",
            goal=goal,
            flow=version,
            auto=auto,
        )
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
        choices += [_TOOL_NAMES[k] for k in tools]
        source = project if default else (task.get("templates") or {})
        old = source.get(step) or {}
        old_skill = old.get("skill") if old.get("skill") in skills.SKILLS else ""
        old_name = skills.SKILLS[old_skill]["name"] if old_skill else old.get("name") or roles[step]
        old_tools = list(
            (None if default else (task.get("agents") or {}).get(step)) or defaults.get(step) or []
        )
        new_name = skills.SKILLS[skill]["name"] if skill else old_name
        new_tools = tools or old_tools
        scope = "本项目新需求默认，不影响已有需求" if default else "仅需求 " + task["id"]
        quota = "保存配置不占用调用额度" + ("；并行执行时每位成员各占用一次" if len(new_tools) > 1 else "")
        lines = [
            " · ".join([label, roles[step]] + choices) + (" · 并行" if len(tools) == 2 else ""),
            "作用域：" + scope,
            f"模板：{old_name} → {new_name}" + ("" if skill else "（不变）"),
            f"成员：{_members(old_tools)} → {_members(new_tools)}" + ("" if tools else "（不变）"),
            "额度：" + quota,
        ]
        return apply(
            lines,
            dict(
                scope=scope,
                quota=False,
                before=dict(skill=old_skill, name=old_name, tools=old_tools),
                after=dict(skill=skill or old_skill, name=new_name, tools=new_tools),
            ),
            op="assign",
            step=step,
            tools=tools,
            skill=skill,
            **({} if default else identity),
        )
    if action in ("auto", "run"):
        if not task:
            raise ValueError("请先选择一个需求，再说开始执行")
        if not execute:
            raise ValueError("主机未开启调用，暂时不能执行。请先在主机开启调用后重试，现在可以先登记需求")
        if remaining == 0 and (action == "run" or result.get("enabled") is True):
            raise ValueError("没有可用调用额度，请主机调整额度后继续")
        scope = "仅需求 " + task["id"]
        if action == "auto":
            enabled = result.get("enabled") is True
            head = " · 开启自动领取，使用本项目调用额度" if enabled else " · 暂停领取，运行中的工作继续"
            quota = "领取后每一步占用本项目调用额度" if enabled else "不占用调用额度"
            return apply(
                [task["id"] + head, "作用域：" + scope, "额度：" + quota],
                dict(scope=scope, quota=enabled),
                op="auto",
                auto=enabled,
                **identity,
            )
        return apply(
            [
                task["id"] + " · 启动" + roles[step] + "，使用本项目调用额度",
                "作用域：" + scope + " · " + roles[step],
                "额度：占用本项目调用额度",
            ],
            dict(scope=scope, quota=True),
            op="run",
            step=step,
            **identity,
        )
    if action == "role":
        return dict(action="role", text=text, skill=skills.suggest(text), summary="预览新增角色")
    out = dict(
        action=action,
        step=step,
        text=text,
        summary={
            "init": "检查项目",
            "library": "浏览角色库",
            "show": "查看" + roles[step],
            "configure": "选择成员 · " + roles[step],
            "ask": "交给超级节点转达",
        }[action],
    )
    if action == "ask" and result.get("hold"):
        out.update(hold=result["hold"], note=_REASONS.get(result["hold"], ""))
    return out
