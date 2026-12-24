"""Synthetic Chinese dictation. Disposable Git roots, no model call, no network."""

import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
from test_team_agents import git
from fs_team import Host, Store
from fs_team_intent import draft, parse
import fs_team_profiles as prof

ROLES = {k: name for k, (name, _) in prof.GUIDES.items()}


class ParseTests(unittest.TestCase):
    def check(self, text, action, **expect):
        result = parse(text, ROLES)
        self.assertEqual(action, result["action"], text)
        for key, value in expect.items():
            self.assertEqual(value, result.get(key), f"{text} · {key}")
        return result

    def test_requirement_body_is_not_a_forbidden_command(self):
        for text, goal in (
            ("创建需求，支持上传头像和删除评论", "支持上传头像和删除评论"),
            ("新建一个任务：用户可以批量删除草稿", "用户可以批量删除草稿"),
            ("帮我登记一条需求、上传失败后提示重试", "上传失败后提示重试"),
            ("实现文件上传进度条", "实现文件上传进度条"),
            ("修复删除按钮点击没有反应", "修复删除按钮点击没有反应"),
            ("支持推送通知的开关", "支持推送通知的开关"),
            ("优化重置密码页面的提示", "优化重置密码页面的提示"),
        ):
            self.check(text, "create", goal=goal, auto=False)

    def test_create_and_execute_phrases(self):
        for text, goal in (
            ("创建并执行一个需求：支持深色模式", "支持深色模式"),
            ("创建并执行一个需求，支持深色模式。", "支持深色模式"),
            ("新建并立即执行一条任务　导出报表", "导出报表"),
            ("创建一个需求并执行，登录页记住账号", "登录页记住账号"),
            ("创建需求，支持深色模式并开始执行", "支持深色模式"),
            ("创建需求，支持深色模式，并执行", "支持深色模式"),
            ("创建需求：支持深色模式；然后执行。", "支持深色模式"),
            ("创建需求、列表支持排序、并立即执行！", "列表支持排序"),
            ("请帮我新建任务，搜索结果高亮，随后开始执行这个需求", "搜索结果高亮"),
            ("支持离线缓存，然后开始执行", "支持离线缓存"),
        ):
            self.check(text, "create", goal=goal, auto=True)

    def test_execute_inside_the_body_is_ambiguous_and_stays_registered(self):
        # No pause before 并执行: it may belong to the requirement itself.
        self.check("创建需求，支持脚本上传并执行", "create", goal="支持脚本上传并执行", auto=False)
        self.check("创建需求，支持批量合并执行", "create", auto=False)
        self.check("实现定时任务的延后执行", "create", auto=False)

    def test_negative_or_question_never_starts(self):
        for text in (
            "创建需求，支持深色模式，先不要开始执行",
            "新建任务，做登录，暂不自动执行",
            "创建并执行一个需求，导出报表，算了先别执行",
            "创建并执行一个需求，导出报表，等等",
            "创建需求，导出报表，并执行？",
            "创建需求，导出报表，要不要开始执行",
            "创建需求，导出报表，稍后开始执行",
            "创建需求，导出报表，无需自动执行",
        ):
            self.check(text, "create", auto=False)
        for text in (
            "不要开始执行",
            "先别执行",
            "别启动界面开发",
            "不用给界面开发配置 Claude",
            "暂时不要让设计师用 Antigravity",
            "取消自动执行",
            "算了，开始执行",
            "开始执行吗",
            "要不要开始执行？",
            "可以启动核心开发吗",
            "界面开发用 Claude 还是 Antigravity",
            "是否开始执行",
            "也许该启动质量验收",
        ):
            result = self.check(text, "ask")
            self.assertIn(result["hold"], ("negative", "doubt"), text)

    def test_direct_approval_release_and_sensitive_commands_are_held(self):
        for text in (
            "直接批准发布",
            "批准这个方案",
            "审批通过并上线",
            "立即发布",
            "马上发布到线上",
            "自动发布这个版本",
            "部署到生产环境",
            "删除这个需求",
            "把日志上传到服务器",
            "推送到主分支",
            "合并代码",
            "修改权限给所有人",
            "运行命令清理目录",
            "重置项目",
            "启动方案批准",
            "approve 这个候选",
        ):
            self.check(text, "ask", hold="forbid")
        for text in (
            "创建需求，登录页改版，然后直接批准发布",
            "创建并执行一个需求，登录页改版，批准后开始执行",
            "创建需求，修复崩溃并立即发布，然后开始执行",
            "修复崩溃后自动部署并开始执行",
        ):
            self.check(text, "create", auto=False)

    def test_mentions_and_role_corrections_stay_with_the_lead(self):
        self.check("@设计师 用苹果风格", "ask", hold="mention")
        self.check("＠Apple 设计师 请初始化项目", "ask", hold="mention")
        self.check("请 @界面开发 开始执行", "ask", hold="mention")
        self.check("不是设计师，是界面开发用 Claude", "ask", hold="correct")
        self.check("我说的是质量验收，换成 Antigravity", "ask", hold="correct", step="qa")
        self.check("搞错了，应该是核心开发", "ask", hold="correct", step="core")
        self.check("刚才说错了，设计师改为微软设计师", "ask", hold="correct")

    def test_opening_a_node_is_not_an_assignment_or_a_message(self):
        self.check("配置设计师节点", "configure", step="design")
        self.check("调整当前节点成员", "configure")
        self.check("设置界面开发", "configure", step="ui")
        self.check("配置UI节点", "configure", step="ui")
        self.check("配置 UI 节点", "configure", step="ui")
        self.check("给 ui 节点配置 Claude", "assign", step="ui", tools=["claude"])
        self.check("新建需求，优化 ui 节点", "create", goal="优化 ui 节点")
        self.check("设置UI节点的成员", "configure", step="ui")
        self.check("设计师改用 Claude", "assign", step="design", tools=["claude"])
        self.check("给界面开发配置 Claude 和 Antigravity 并行", "assign", tools=["claude", "agy"])
        self.check("不要配置设计师节点", "ask", hold="negative")
        self.check("怎么配置设计师节点", "ask", hold="doubt")

    def test_everyday_commands_still_resolve(self):
        self.check("查看测试进度", "show", step="qa")
        self.check("界面开发进度怎么样了", "show", step="ui")
        self.check("看一下设计师的状态？", "show", step="design")
        self.check("启动核心开发", "run", step="core")
        self.check("开始执行", "auto", enabled=True)
        self.check("开始执行这个需求", "auto", enabled=True)
        self.check("继续执行吧。", "auto", enabled=True)
        self.check("暂停自动执行", "auto", enabled=False)
        self.check("设计师改为微软设计师", "assign", step="design", skill="fluent")
        self.check(
            "给界面开发配置 iOS 开发者，用 Claude 和 Antigravity 并行", "assign", tools=["claude", "agy"]
        )
        self.check("在发布前加一位安全审查员，负责检查依赖", "role")
        self.check("初始化项目", "init")
        self.check("打开角色库", "library")
        self.check("优化用户界面", "create", auto=False)
        self.check("类别筛选怎么做", "ask")


class DraftTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name) / "source"
        root.mkdir()
        git(root, "init", "-q", "--template=")
        git(root, "commit", "--allow-empty", "-qm", "Base")
        self.store = Store(root, root.parent / "private")
        self.addCleanup(self.store.db.close)
        self.model = Mock()
        self.model.bins = dict(claude=True, agy=True)
        self.host = Host(self.store, self.model)
        self.host.preview = "project"
        self.addCleanup(self.host.close)

    def call(self, op, **kw):
        return self.host.command(dict(op=op, request=uuid.uuid4().hex, **kw))

    def text(self, text, **kw):
        return self.call("intent", text=text, **kw)

    def addressed_task(self):
        self.call("agents",step="pm",tools=["claude","agy"])
        first=self.call("create",goal="验证点名派发",flow=1)["id"]
        task=self.store.get(first)
        return {k:task[k] for k in ("id","seq","rev")}

    def test_dispatch_to_one_does_not_start_the_partner_or_change_defaults(self):
        ref=self.addressed_task()
        name=prof.config(self.store.db)["people"]["pm.agy"]
        self.call("run",**ref,step="pm",members=["pm.agy"],addressed=[name],directive="核对搜索的异常状态")
        job,=self.store.db.execute("SELECT tool,input FROM runs")
        self.assertEqual(job[0],"agy")
        context=json.loads(job[1])
        self.assertEqual(context["worker"],name)
        self.assertEqual(context["task_instruction"],"核对搜索的异常状态")
        self.assertCountEqual(self.store.get(ref["id"])["agents"]["pm"],["claude","agy"])
        self.assertCountEqual(self.store.defaults()["pm"],["claude","agy"])

    def test_dispatch_checked_against_live_members_and_stage(self):
        ref=self.addressed_task()
        names=prof.config(self.store.db)["people"]
        for op,member,person in [("ask","pm.agy","Stale"),("run","pm.claude","Stale"),
                                 ("run","design.agy",names["design.agy"])]:
            with self.assertRaises(ValueError):
                self.call(op,**ref,step="pm",members=[member],addressed=[person],text="询问",directive="测试")
        self.assertFalse(self.store.view()["runs"])

    def test_role_dispatch_queues_both_members_only_when_enabled(self):
        ref=self.addressed_task()
        members=["pm.claude","pm.agy"]
        names=prof.config(self.store.db)["people"]
        body=dict(**ref,step="pm",members=members,addressed=[names[m] for m in members],directive="列出三条准则")
        disabled = Host(self.store)
        self.addCleanup(disabled.close)
        with self.assertRaises(ValueError):
            disabled.command(dict(op="run", request="disabled-pair", **body))
        self.assertFalse(self.store.view()["runs"])
        self.call("run",**body)
        jobs=self.store.db.execute("SELECT tool,input FROM runs").fetchall()
        self.assertEqual({x[0] for x in jobs},{"claude","agy"})
        self.assertTrue(all(json.loads(x[1])["task_instruction"]==body["directive"] for x in jobs))

    def assert_model_notice(self, plan, calls_model):
        self.assertIs(plan["detail"]["callsModel"], calls_model)
        self.assertNotIn("quota", plan["detail"])
        self.assertNotIn("额度", plan["summary"])
        self.assertIn("可能产生费用" if calls_model else "不调用模型", plan["summary"])

    def test_create_preview_states_scope_and_model_use(self):
        plan = self.text("创建并执行一个需求：支持上传头像")
        self.assertEqual(plan["body"], dict(op="create", goal="支持上传头像", flow=1, auto=True))
        self.assertIn("作用域：本项目 · 新需求", plan["summary"])
        self.assert_model_notice(plan, True)
        plain = self.text("实现删除评论的二次确认")
        self.assertEqual(plain["body"], dict(op="create", goal="实现删除评论的二次确认", flow=1, auto=False))
        self.assert_model_notice(plain, False)
        self.assertFalse(self.store.view()["tasks"])
        self.model.call.assert_not_called()

    def test_disabled_calls_register_only_and_explain_how_to_enable(self):
        plan = draft(self.store, {"text": "创建需求，登录，并执行"}, False)
        self.assertEqual(plan["body"], dict(op="create", goal="登录", flow=1, auto=False))
        self.assertIn("仅登记", plan["summary"])
        self.assertIn("主机未开启调用，已改为仅登记", plan["summary"])
        self.assertIn("开启调用后", plan["summary"])
        self.assertTrue(plan["detail"]["requested"])
        self.assert_model_notice(plan, False)
        quiet = draft(self.store, {"text": "创建需求，登录"}, False)
        self.assertNotIn("未开启调用", quiet["summary"])
        first = self.call("create", goal="新功能", flow=1)["id"]
        with self.assertRaisesRegex(ValueError, "开启调用"):
            draft(self.store, {"text": "开始执行", "id": first}, False)
        with self.assertRaisesRegex(ValueError, "选择一个需求"):
            draft(self.store, {"text": "开始执行"}, True)

    def test_assign_preview_shows_scope_and_before_after(self):
        first = self.call("create", goal="新功能", flow=1)["id"]
        plan = self.text("给界面开发配置 iOS 开发者，用 Claude 和 Antigravity 并行", id=first)
        self.assertEqual({"op", "step", "tools", "skill", "id", "rev", "seq"}, set(plan["body"]))
        lines = plan["summary"].split("\n")
        self.assertEqual("作用域：仅需求 " + first, lines[1])
        self.assertRegex(lines[2], r"^模板：.+ → .+")
        self.assertRegex(lines[3], r"^成员：.+ → Claude Code、Antigravity（并行）$")
        self.assert_model_notice(plan, False)
        self.assertIn("可能产生费用", lines[4])
        self.assertEqual(["claude", "agy"], plan["detail"]["after"]["tools"])
        self.assertEqual("ios", plan["detail"]["after"]["skill"])
        self.assertNotEqual(plan["detail"]["before"], plan["detail"]["after"])
        self.call(**plan["body"])
        again = self.text("界面开发换成 Antigravity", id=first)
        self.assertEqual(["claude", "agy"], again["detail"]["before"]["tools"])
        self.assertEqual("ios", again["detail"]["before"]["skill"])
        self.assertIn("（不变）", again["summary"].split("\n")[2])
        default = self.text("设计师改为微软设计师")
        self.assertEqual(dict(op="assign", step="design", tools=[], skill="fluent"), default["body"])
        self.assertIn("作用域：本项目新需求默认，不影响已有需求", default["summary"])
        self.assertIn("（不变）", default["summary"].split("\n")[3])

    def test_run_and_auto_previews_state_model_use(self):
        first = self.call("create", goal="新功能", flow=1)["id"]
        on = self.text("开始执行这个需求", id=first)
        self.assertTrue(on["body"]["auto"])
        self.assertIn("作用域：仅需求 " + first, on["summary"])
        self.assert_model_notice(on, True)
        off = self.text("暂停自动执行", id=first)
        self.assertFalse(off["body"]["auto"])
        self.assert_model_notice(off, False)
        run = self.text("启动核心开发", id=first)
        self.assertEqual("core", run["body"]["step"])
        self.assert_model_notice(run, True)

    def test_held_briefs_are_inert_even_with_a_model_suggestion(self):
        first = self.call("create", goal="新功能", flow=1)["id"]
        self.model.call.return_value = ('{"action":"assign","step":"ui","tools":["claude"]}', "sample")
        for text, hold in (
            ("直接批准发布", "forbid"),
            ("不要给界面开发配置 Claude", "negative"),
            ("界面开发用 Claude 还是 Antigravity", "doubt"),
            ("不是设计师，是界面开发用 Claude", "correct"),
            ("@界面开发 用 Claude", "mention"),
        ):
            for extra in ({}, {"tool": "claude"}):
                plan = self.text(text, id=first, **extra)
                self.assertEqual("ask", plan["action"], text)
                self.assertEqual(hold, plan["hold"], text)
                self.assertTrue(plan["note"])
                self.assertNotIn("body", plan)
        self.assertFalse(self.store.view()["runs"])


if __name__ == "__main__":
    unittest.main()
