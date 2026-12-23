"""fs_team_skills: 团队角色技能表（纯数据与纯函数，无 I/O、无外部调用）。"""

import re

_RAW = {
    "apple": (
        "Apple 设计师",
        "面向 macOS 与 iOS 的原生导航、层级与反馈",
        "遵循 HIG 选择平台控件，内容延伸到透明工具栏下|根据减少动态及透明度偏好调整材质和动效|验证动态字体、全键盘与 VoiceOver",
        "SF Symbols|Accessibility Inspector",
        "窗口与触控布局、材质层级和无障碍复核表",
    ),
    "material": (
        "Google 设计师",
        "依据 Material 3 定义 Android 和大屏体验",
        "为动态配色制定语义令牌与对比度规则|按窗口尺寸切换导航和分栏并避让铰链|补齐按压反馈、返回手势与 TalkBack 顺序",
        "Material Theme Builder|Compose Preview",
        "主题令牌与折叠状态交互规格",
    ),
    "fluent": (
        "微软设计师",
        "以 Fluent 2 设计高密度 Windows 和跨设备工作流",
        "区分侧栏导航、命令栏与上下文操作|为不同窗口尺寸和 DPI 给出重排规则|验证键盘顺序、焦点可见与高对比模式",
        "Fluent UI|Accessibility Insights",
        "命令层级、布局断点与键盘验收矩阵",
    ),
    "lead": (
        "项目统筹",
        "拆解目标、分配角色并把控整体进度与风险",
        "先明确验收标准再分工|每个任务只设一位负责人|阻塞问题当天升级",
        "Jira|Linear",
        "任务分解与进度简报",
    ),
    "pm": (
        "产品需求",
        "澄清用户问题并定义范围、优先级与验收标准",
        "用用户场景描述需求|明确写出不做的范围|验收标准必须可验证",
        "Notion|Jira",
        "需求说明与验收标准",
    ),
    "design": (
        "交互设计",
        "设计信息架构、关键流程与界面状态",
        "先画主流程再补异常状态|复用现有设计规范|标注空态与错误态",
        "Figma|Sketch",
        "交互稿与状态说明",
    ),
    "approve": (
        "设计确认",
        "核对方案是否满足需求并给出明确的通过或退回结论",
        "逐条对照验收标准|结论只写通过或退回|退回必须附具体原因",
        "Notion|Figma",
        "确认结论与待改清单",
    ),
    "tech": (
        "技术评审",
        "评估实现方案的架构、依赖、风险与工作量",
        "至少比较两种可行方案|明确接口与数据边界|记录风险与回滚办法",
        "Mermaid|Swagger",
        "技术方案与风险清单",
    ),
    "handoff": (
        "任务交接",
        "把已确认的设计与方案转化为可直接执行的开发任务",
        "写明每项任务的输入与输出|标注前后置依赖|附上验收用例",
        "Jira|Notion",
        "交接清单",
    ),
    "core": (
        "核心逻辑",
        "实现与界面无关的领域模型、算法与数据处理",
        "核心逻辑保持纯函数|先写单元测试再实现|显式处理边界输入",
        "pytest|mypy",
        "核心模块与单元测试",
    ),
    "ui": (
        "界面实现",
        "按交互稿实现界面、状态切换与可访问性",
        "界面与业务逻辑分离|覆盖加载、空态与错误态|支持键盘操作与读屏",
        "Figma|Storybook",
        "界面代码与状态截图",
    ),
    "integrate": (
        "集成联调",
        "连接各模块并验证端到端数据流与接口契约",
        "先核对接口契约再联调|用合成数据跑通主流程|记录每处不一致",
        "Postman|Docker",
        "联调记录与问题清单",
    ),
    "qa": (
        "质量测试",
        "设计并执行测试用例，验证功能、回归与边界行为",
        "用例覆盖正常、异常与边界|缺陷附最小复现步骤|修复后必须回归",
        "pytest|Playwright",
        "测试报告与缺陷清单",
    ),
    "review": (
        "代码评审",
        "审查变更的正确性、可读性与可维护性",
        "先看正确性再看风格|每条意见指向具体位置|区分必改与建议",
        "GitHub|SonarQube",
        "评审意见清单",
    ),
    "release": (
        "发布准备",
        "整理版本内容、检查发布条件并准备回滚方案，发布须人工批准",
        "发布前逐项核对检查清单|变更说明面向用户书写|回滚步骤需事先演练",
        "GitHub Actions|Sentry",
        "发布清单与变更说明",
    ),
    "impact": (
        "影响分析",
        "识别变更波及的模块、用户与数据并评估风险等级",
        "列出全部受影响的调用方|评估数据兼容性|按风险等级排序",
        "Sourcegraph|Mermaid",
        "影响范围报告",
    ),
    "art": (
        "美术资源",
        "制作图标、插画与视觉素材并保证风格一致",
        "遵循统一色板与栅格|按各平台尺寸规范导出|资源命名保持一致",
        "Figma|Blender",
        "美术资源包与规范",
    ),
    "ios": (
        "iOS 开发",
        "按苹果人机界面指南实现并适配 iPhone 与 iPad",
        "优先使用系统原生控件|适配动态字体与深色模式|耗时任务不占用主线程",
        "Xcode|Instruments",
        "iOS 构建与适配说明",
    ),
    "macos": (
        "macOS 开发",
        "实现符合桌面习惯的菜单、快捷键、多窗口与沙盒权限",
        "提供完整菜单栏与快捷键|支持窗口缩放与多窗口|按最小权限申请沙盒能力",
        "Xcode|Instruments",
        "macOS 构建与适配说明",
    ),
    "windows": (
        "Windows 开发",
        "实现符合 Windows 规范的界面、安装与系统集成",
        "适配高分屏缩放|遵循 Fluent 设计规范|验证安装、升级与卸载",
        "Visual Studio|WinDbg",
        "Windows 构建与适配说明",
    ),
    "android": (
        "Android 开发",
        "适配多种屏幕、系统版本与生命周期并遵循 Material 规范",
        "正确处理生命周期与配置变更|仅在需要时申请运行时权限|覆盖主流屏幕与系统版本",
        "Android Studio|Logcat",
        "Android 构建与适配说明",
    ),
    "backend": (
        "后端服务",
        "设计并实现接口、数据模型与服务端逻辑",
        "接口保持幂等并做版本管理|严格校验所有输入|数据库变更可回滚",
        "PostgreSQL|Postman",
        "接口实现与接口文档",
    ),
    "frontend": (
        "前端开发",
        "实现 Web 界面、状态管理与接口对接",
        "组件保持小而可复用|处理加载与错误状态|关注首屏性能与可访问性",
        "React|Chrome DevTools",
        "前端页面与组件",
    ),
    "security": (
        "安全审查",
        "识别认证、授权、数据与依赖方面的安全风险并给出修复建议",
        "默认不信任任何外部输入|密钥不写入代码与日志|遵循最小权限原则",
        "Semgrep|OWASP ZAP",
        "安全风险清单与修复建议",
    ),
    "devops": (
        "运维交付",
        "维护构建、部署流水线与运行监控",
        "构建过程可重复|配置与代码分离|关键指标设置告警",
        "Docker|Grafana",
        "流水线配置与运维手册",
    ),
    "advisor": (
        "通用顾问",
        "在角色不明确时澄清问题并提供中立的分析与建议",
        "先复述并确认问题|给出可选方案及取舍|明说不确定之处",
        "Notion|Miro",
        "分析结论与建议",
    ),
}

SKILLS = {
    k: {
        "name": v[0],
        "definition": v[1],
        "practices": v[2].split("|"),
        "tools": v[3].split("|"),
        "deliverable": v[4],
    }
    for k, v in _RAW.items()
}

# 顺序即优先级：平台在前，通用角色在后。
_RULES = (
    ("apple", "apple 苹果设计"),
    ("material", "google material 谷歌 安卓设计"),
    ("fluent", "microsoft fluent 微软"),
    ("macos", "macos mac osx 苹果电脑"),
    ("ios", "ios iphone ipad 苹果手机"),
    ("windows", "windows win 视窗"),
    ("android", "android 安卓"),
    ("security", "security 安全"),
    ("devops", "devops ci 运维"),
    ("backend", "backend server 后端 服务端"),
    ("frontend", "frontend web 前端"),
    ("art", "art artist 美术 视觉"),
    ("ui", "ui 界面"),
    ("qa", "qa test tester 测试 质量"),
    ("integrate", "integrate integration 集成 联调"),
    ("release", "release 发布 上线"),
    ("impact", "impact 影响"),
    ("handoff", "handoff 交接 移交"),
    ("approve", "approve approval 审批 批准 确认"),
    ("tech", "tech architect 技术评审 技术方案 架构"),
    ("review", "review reviewer 评审 审查"),
    ("design", "design designer 设计 交互"),
    ("pm", "pm product 产品 需求"),
    ("core", "core 核心"),
    ("lead", "lead leader 负责人 组长 统筹"),
    ("advisor", "advisor 顾问"),
)


def _hit(kw, low):
    if kw.isascii():  # 英文按整词匹配，避免 kiosk 命中 ios
        return re.search(r"(?<![a-z])" + re.escape(kw) + r"(?![a-z])", low) is not None
    return kw in low


def default(step):
    """步骤名即技能 id；未知时回退 advisor。"""
    sid = step.strip().lower() if isinstance(step, str) else ""
    return sid if sid in SKILLS else "advisor"


def suggest(text):
    """中英文角色名 -> 技能 id；无法识别时返回 advisor。"""
    if not isinstance(text, str):
        return "advisor"
    low = text.strip().lower()
    if "设计" in low or "design" in low:
        if re.search("苹果|apple|ios|macos", low):
            return "apple"
        if re.search("google|谷歌|material|安卓", low):
            return "material"
        if re.search("微软|fluent|microsoft|windows", low):
            return "fluent"
    if low in SKILLS:
        return low
    for sid, spec in SKILLS.items():
        if low == spec["name"].lower():
            return sid
    for sid, words in _RULES:
        if any(_hit(kw, low) for kw in words.split()):
            return sid
    return "advisor"


def briefing(skill_id):
    """返回紧凑的中文角色说明；非法 id 抛出 ValueError。"""
    if not isinstance(skill_id, str) or skill_id not in SKILLS:
        raise ValueError("unknown skill id: %r" % (skill_id,))
    s = SKILLS[skill_id]
    tips = "；".join("%d. %s" % (i, p) for i, p in enumerate(s["practices"], 1))
    return (
        "【%s】职责：%s。\n最佳实践：%s。\n预期成果：%s。\n"
        "推荐工具（仅在当前环境确实可用时使用；仅为建议，不构成执行授权）：%s。"
        % (s["name"], s["definition"], tips, s["deliverable"], "、".join(s["tools"]))
    )


# Original profiles. External documentation is reference material only.
SOURCES = {
    "apple": [("Human Interface Guidelines", "https://developer.apple.com/design/human-interface-guidelines/")],
    "material": [
        ("Material 3", "https://m3.material.io/"),
        ("Stitch Skills", "https://github.com/google-labs-code/stitch-skills"),
    ],
    "fluent": [
        ("Fluent 2", "https://fluent2.microsoft.design/"),
        ("Microsoft Skills", "https://github.com/microsoft/skills"),
    ],
    "design": [("Frontend Design", "https://github.com/anthropics/skills/tree/main/skills/frontend-design")],
}
GROUPS = {
    "设计": ("apple", "material", "fluent", "design", "art"),
    "研发": ("ios", "macos", "windows", "android", "backend", "frontend", "core", "ui", "tech"),
    "验证与交付": ("qa", "review", "security", "devops", "release", "integrate"),
}
PLATFORM = {"ios": "apple", "macos": "apple", "windows": "fluent", "android": "material"}


def catalog():
    return {
        k: dict(
            s,
            group=next((g for g, ids in GROUPS.items() if k in ids), "产品与协作"),
            sources=[dict(name=n, url=u) for n, u in SOURCES.get(k, [])],
        )
        for k, s in SKILLS.items()
    }


def for_role(role, template):
    return template.get("skill") or (default(role) if role in SKILLS else suggest(template.get("name")))


def infer_platform(text):
    return next(
        (p for p, words in _RULES if p in PLATFORM and any(_hit(w, text.lower()) for w in words.split())), None
    )
