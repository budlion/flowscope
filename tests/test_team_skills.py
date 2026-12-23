import os
import re
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))

import fs_team_skills as m

IDS = (
    "lead pm design approve tech handoff core ui integrate qa review release impact art "
    "ios macos windows android backend frontend security devops advisor apple material fluent"
).split()
ZH = re.compile(r"[\u4e00-\u9fff]")


class SkillsTableTest(unittest.TestCase):
    def test_ids_and_shape(self):
        self.assertEqual(set(m.SKILLS), set(IDS))
        for sid, s in m.SKILLS.items():
            self.assertEqual(set(s), {"name", "definition", "practices", "tools", "deliverable"}, sid)
            for key in ("name", "definition", "deliverable"):
                self.assertRegex(s[key], ZH, sid)
            self.assertEqual(len(s["practices"]), 3, sid)
            self.assertEqual(len(set(s["practices"])), 3, sid)
            for p in s["practices"]:
                self.assertRegex(p, ZH, sid)
                self.assertGreaterEqual(len(p), 6, sid)
            self.assertTrue(s["tools"], sid)
            for t in s["tools"]:
                self.assertTrue(t.strip(), sid)
                self.assertNotRegex(t, r"[|&$;]|--|^(git|npm|pip|sudo|bash)\b", sid)

    def test_definitions_are_distinct(self):
        self.assertEqual(len({s["definition"] for s in m.SKILLS.values()}), len(IDS))


class DefaultTest(unittest.TestCase):
    def test_default(self):
        for sid in IDS:
            self.assertEqual(m.default(sid), sid)
        self.assertEqual(m.default(" QA "), "qa")
        for bad in ("nope", "", None, 3):
            self.assertEqual(m.default(bad), "advisor")


class SuggestTest(unittest.TestCase):
    def test_round_trip(self):
        for sid in IDS:
            self.assertEqual(m.suggest(sid), sid)
            self.assertEqual(m.suggest(m.SKILLS[sid]["name"]), sid)

    def test_platform_before_generic(self):
        cases = {
            "macOS 前端开发": "macos",
            "MacOS UI Engineer": "macos",
            "iOS Engineer": "ios",
            "IOS前端": "ios",
            "iPhone 测试": "ios",
            "Windows 后端": "windows",
            "WINDOWS QA": "windows",
            "android QA": "android",
            "Android 界面": "android",
            "安卓测试": "android",
        }
        for text, want in cases.items():
            self.assertEqual(m.suggest(text), want, text)

    def test_generic_roles(self):
        cases = {
            "测试工程师": "qa",
            "Frontend Developer": "frontend",
            "后端工程师": "backend",
            "技术评审": "tech",
            "代码评审": "review",
            "Security Reviewer": "security",
            "UI Designer": "ui",
            "Product Manager": "pm",
            "美术设计": "art",
            "DevOps": "devops",
            "项目负责人": "lead",
        }
        for text, want in cases.items():
            self.assertEqual(m.suggest(text), want, text)

    def test_no_substring_false_positive_and_fallback(self):
        for text in ("kiosk scenarios", "machine startup", "???", "", None):
            self.assertEqual(m.suggest(text), "advisor", text)


class BriefingTest(unittest.TestCase):
    def test_content(self):
        for sid, s in m.SKILLS.items():
            text = m.briefing(sid)
            for part in [s["name"], s["definition"], s["deliverable"]] + s["practices"] + s["tools"]:
                self.assertIn(part, text, sid)
            self.assertIn("确实可用", text)
            self.assertIn("不构成执行授权", text)
            self.assertLess(len(text), 400, sid)
        self.assertIn("macOS", m.briefing("macos"))

    def test_invalid(self):
        for bad in ("nope", "QA", "", None, 1):
            with self.assertRaises(ValueError):
                m.briefing(bad)


if __name__ == "__main__":
    unittest.main()
