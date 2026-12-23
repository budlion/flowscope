"""Unit tests for fs_team_model. Synthetic data only; nothing touches disk."""

import sys
import unittest
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

import fs_team_model as model  # noqa: E402

STAGES = [
    "pm",
    "design",
    "approve",
    "tech",
    "core",
    "handoff",
    "ui",
    "integrate",
    "qa",
    "review",
    "release",
]

SERIAL_GRAPH = {
    "pm": [],
    "design": ["pm"],
    "approve": ["pm", "design"],
    "tech": ["approve"],
    "core": ["tech"],
    "handoff": ["design", "approve", "tech"],
    "ui": ["handoff"],
    "integrate": ["core", "ui"],
    "qa": ["integrate"],
    "review": ["integrate", "qa"],
    "release": ["qa", "review"],
}

PARALLEL_GRAPH = {**SERIAL_GRAPH, "review": ["integrate"]}

MODES = ("parallel", "serial")
BAD_MODES = ("", "Parallel", "sequential", "both", None, 1, ["parallel"])

THROUGH_INTEGRATE = STAGES[: STAGES.index("integrate") + 1]


class ParsePolicyTests(unittest.TestCase):
    def test_required_chinese_phrases(self):
        self.assertEqual(model.parse_policy("设计和质量并行复核"), "parallel")
        self.assertEqual(model.parse_policy("设计和QA并行"), "parallel")
        self.assertEqual(model.parse_policy("质量通过后设计复核"), "serial")

    def test_chinese_variants(self):
        cases = {
            "设计和QA并行复核": "parallel",
            "设计与质量并行": "parallel",
            "QA和设计并行": "parallel",
            "设计和质量同时复核": "parallel",
            "QA通过后设计复核": "serial",
            "质量通过后再设计复核": "serial",
            "先质量后设计复核": "serial",
            "设计和QA串行": "serial",
            "设计和质量顺序复核": "serial",
        }
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(model.parse_policy(text), expected)

    def test_english_phrases(self):
        cases = {
            "design and QA review in parallel": "parallel",
            "Design and QA in parallel": "parallel",
            "QA and design review in parallel": "parallel",
            "parallel design and quality review": "parallel",
            "design review after QA passes": "serial",
            "QA passes before design review": "serial",
            "QA then design review": "serial",
            "design and QA review sequentially": "serial",
            "sequential design and QA review": "serial",
        }
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(model.parse_policy(text), expected)

    def test_whitespace_case_width_and_punctuation_are_normalised(self):
        cases = {
            "  Design  and\tQA review in PARALLEL. ": "parallel",
            "设计和 QA 并行。": "parallel",
            "\uff31\uff21通过后设计复核": "serial",  # full-width "QA"
            "质量通过后设计复核；": "serial",
        }
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(model.parse_policy(text), expected)

    def test_phrase_may_contain_a_comma(self):
        self.assertEqual(model.parse_policy("QA first, then design review"), "serial")
        self.assertEqual(model.parse_policy("质量通过后，设计复核"), "serial")
        self.assertEqual(model.parse_policy("After QA passes, design review."), "serial")

    def test_repeated_clauses_that_agree_are_accepted(self):
        self.assertEqual(model.parse_policy("设计和QA并行；设计和质量并行复核"), "parallel")
        self.assertEqual(model.parse_policy("设计和QA并行\ndesign and QA in parallel"), "parallel")
        self.assertEqual(
            model.parse_policy("QA first, then design review, design and QA review sequentially"),
            "serial",
        )

    def test_mixed_policies_are_rejected(self):
        for text in (
            "设计和QA并行；质量通过后设计复核",
            "设计和QA并行，质量通过后设计复核",
            "design and QA in parallel, design review after QA passes",
            "QA then design review. Design and QA review in parallel.",
        ):
            with self.subTest(text=text):
                with self.assertRaisesRegex(ValueError, "mixes"):
                    model.parse_policy(text)

    def test_empty_and_non_string_input_is_rejected(self):
        for text in ("", "   ", "。", ",;.", None, 7, ["设计和QA并行"], b"design and qa in parallel"):
            with self.subTest(text=text):
                with self.assertRaises(ValueError):
                    model.parse_policy(text)

    def test_unknown_or_partial_clauses_are_rejected(self):
        for text in (
            "并行",
            "parallel",
            "design",
            "run everything as fast as possible",
            "请让设计和QA并行",
            "设计和QA并行吗",
            "设计和QA并行?",
            "设计通过后质量复核",
            "QA review after design passes",
            "design and QA in parallel, please",
            "设计和QA并行，另外加一个安全复核",
        ):
            with self.subTest(text=text):
                with self.assertRaisesRegex(ValueError, "unknown review policy clause"):
                    model.parse_policy(text)

    def test_approval_bypass_is_rejected(self):
        for text in (
            "跳过审批",
            "设计和QA并行，跳过审批",
            "质量通过后设计复核；无需审批",
            "bypass approval",
            "design and QA in parallel, skip approval",
            "design review after QA passes without approval",
        ):
            with self.subTest(text=text):
                with self.assertRaisesRegex(ValueError, "approval bypass"):
                    model.parse_policy(text)

    def test_release_requests_are_rejected(self):
        for text in (
            "设计和QA并行，然后发布",
            "质量通过后设计复核。直接上线",
            "design and QA in parallel; release when done",
            "QA then design review, then deploy",
        ):
            with self.subTest(text=text):
                with self.assertRaisesRegex(ValueError, "a release"):
                    model.parse_policy(text)

    def test_loops_are_rejected(self):
        for text in (
            "质量通过后设计复核，循环到通过为止",
            "设计和QA并行；重试三次",
            "QA then design review, repeat as needed",
            "design and QA in parallel, loop on failure",
        ):
            with self.subTest(text=text):
                with self.assertRaisesRegex(ValueError, "a loop"):
                    model.parse_policy(text)


class DependenciesTests(unittest.TestCase):
    def test_serial_graph_is_exact(self):
        self.assertEqual(model.dependencies("serial"), SERIAL_GRAPH)

    def test_parallel_graph_omits_qa_before_review(self):
        self.assertEqual(model.dependencies("parallel"), PARALLEL_GRAPH)
        self.assertNotIn("qa", model.dependencies("parallel")["review"])

    def test_stage_order_is_stable_and_topological(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                graph = model.dependencies(mode)
                self.assertEqual(list(graph), STAGES)
                for stage, parents in graph.items():
                    self.assertIsInstance(parents, list)
                    for parent in parents:
                        self.assertLess(STAGES.index(parent), STAGES.index(stage))

    def test_result_is_a_fresh_copy(self):
        graph = model.dependencies("serial")
        graph["review"].clear()
        del graph["pm"]
        self.assertEqual(model.dependencies("serial"), SERIAL_GRAPH)

    def test_unknown_mode_is_rejected(self):
        for mode in BAD_MODES:
            with self.subTest(mode=mode):
                with self.assertRaises(ValueError):
                    model.dependencies(mode)

    def test_parse_policy_output_is_a_valid_mode(self):
        self.assertEqual(model.dependencies(model.parse_policy("设计和QA并行")), PARALLEL_GRAPH)
        self.assertEqual(model.dependencies(model.parse_policy("质量通过后设计复核")), SERIAL_GRAPH)


class ReadyTests(unittest.TestCase):
    def test_nothing_done_starts_with_pm(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                self.assertEqual(model.ready(mode, []), ["pm"])

    def test_approval_gate_blocks_everything_downstream(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                self.assertEqual(model.ready(mode, ["pm"]), ["design"])
                self.assertEqual(model.ready(mode, ["pm", "design"]), ["approve"])
                self.assertEqual(model.ready(mode, ["pm", "design", "approve"]), ["tech"])

    def test_core_and_handoff_open_together_after_tech(self):
        done = ["pm", "design", "approve", "tech"]
        for mode in MODES:
            with self.subTest(mode=mode):
                self.assertEqual(model.ready(mode, done), ["core", "handoff"])
                self.assertEqual(model.ready(mode, done + ["handoff"]), ["core", "ui"])
                self.assertEqual(model.ready(mode, done + ["core"]), ["handoff"])
                self.assertEqual(model.ready(mode, done + ["core", "handoff"]), ["ui"])
                self.assertEqual(model.ready(mode, done + ["core", "handoff", "ui"]), ["integrate"])

    def test_serial_review_waits_for_qa(self):
        self.assertEqual(model.ready("serial", THROUGH_INTEGRATE), ["qa"])
        self.assertEqual(model.ready("serial", THROUGH_INTEGRATE + ["qa"]), ["review"])

    def test_parallel_review_opens_with_qa(self):
        self.assertEqual(model.ready("parallel", THROUGH_INTEGRATE), ["qa", "review"])
        self.assertEqual(model.ready("parallel", THROUGH_INTEGRATE + ["qa"]), ["review"])
        self.assertEqual(model.ready("parallel", THROUGH_INTEGRATE + ["review"]), ["qa"])

    def test_release_needs_both_qa_and_review(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                self.assertEqual(model.ready(mode, THROUGH_INTEGRATE + ["qa", "review"]), ["release"])
                self.assertEqual(model.ready(mode, STAGES), [])

    def test_transitive_prerequisites_must_be_done(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                # approve is marked done, but its own prerequisites are not.
                self.assertEqual(model.ready(mode, ["approve"]), ["pm"])
                self.assertEqual(model.ready(mode, ["pm", "approve"]), ["design"])
                self.assertEqual(model.ready(mode, ["integrate", "qa", "review"]), ["pm"])

    def test_any_iterable_is_accepted(self):
        expected = ["core", "handoff"]
        done = ["pm", "design", "approve", "tech"]
        self.assertEqual(model.ready("serial", set(done)), expected)
        self.assertEqual(model.ready("serial", tuple(reversed(done))), expected)
        self.assertEqual(model.ready("serial", (stage for stage in done + done)), expected)

    def test_unknown_stage_is_rejected(self):
        for done in (["deploy"], ["pm", "QA"], ["pm", ""], [None], [1], "pm", b"pm"):
            with self.subTest(done=done):
                with self.assertRaises(ValueError):
                    model.ready("serial", done)

    def test_unknown_mode_is_rejected(self):
        for mode in BAD_MODES:
            with self.subTest(mode=mode):
                with self.assertRaises(ValueError):
                    model.ready(mode, [])


class AffectedTests(unittest.TestCase):
    def test_nothing_changed_affects_nothing(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                self.assertEqual(model.affected(mode, []), set())

    def test_result_is_a_set_that_includes_the_changed_stage(self):
        result = model.affected("serial", ["release"])
        self.assertIsInstance(result, set)
        self.assertEqual(result, {"release"})

    def test_root_change_affects_every_stage(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                self.assertEqual(model.affected(mode, ["pm"]), set(STAGES))

    def test_design_change_affects_everything_but_pm(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                self.assertEqual(model.affected(mode, ["design"]), set(STAGES) - {"pm"})

    def test_core_change_skips_the_ui_lane(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                self.assertEqual(
                    model.affected(mode, ["core"]),
                    {"core", "integrate", "qa", "review", "release"},
                )

    def test_ui_lane_change_skips_core(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                self.assertEqual(
                    model.affected(mode, ["handoff"]),
                    {"handoff", "ui", "integrate", "qa", "review", "release"},
                )

    def test_qa_change_reaches_review_only_in_serial_mode(self):
        self.assertEqual(model.affected("serial", ["qa"]), {"qa", "review", "release"})
        self.assertEqual(model.affected("parallel", ["qa"]), {"qa", "release"})

    def test_multiple_changes_are_merged(self):
        self.assertEqual(
            model.affected("parallel", iter(["ui", "review", "ui"])),
            {"ui", "integrate", "qa", "review", "release"},
        )

    def test_unknown_stage_is_rejected(self):
        for changed in (["deploy"], ["qa", "Review"], [None], "qa"):
            with self.subTest(changed=changed):
                with self.assertRaises(ValueError):
                    model.affected("serial", changed)

    def test_unknown_mode_is_rejected(self):
        for mode in BAD_MODES:
            with self.subTest(mode=mode):
                with self.assertRaises(ValueError):
                    model.affected(mode, ["pm"])


class DryRunTests(unittest.TestCase):
    def test_serial_layers_are_exact(self):
        self.assertEqual(
            model.dry_run("serial"),
            [
                ["pm"],
                ["design"],
                ["approve"],
                ["tech"],
                ["core", "handoff"],
                ["ui"],
                ["integrate"],
                ["qa"],
                ["review"],
                ["release"],
            ],
        )

    def test_parallel_layers_are_exact(self):
        self.assertEqual(
            model.dry_run("parallel"),
            [
                ["pm"],
                ["design"],
                ["approve"],
                ["tech"],
                ["core", "handoff"],
                ["ui"],
                ["integrate"],
                ["qa", "review"],
                ["release"],
            ],
        )

    def test_every_stage_runs_once_after_its_prerequisites(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                layers = model.dry_run(mode)
                flat = [stage for layer in layers for stage in layer]
                self.assertEqual(sorted(flat), sorted(STAGES))
                layer_of = {stage: index for index, layer in enumerate(layers) for stage in layer}
                for stage, parents in model.dependencies(mode).items():
                    for parent in parents:
                        self.assertLess(layer_of[parent], layer_of[stage])

    def test_run_stops_at_release(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                layers = model.dry_run(mode)
                self.assertTrue(all(layers))
                self.assertLessEqual(len(layers), len(STAGES))
                self.assertEqual(layers[-1], ["release"])
                flat = [stage for layer in layers for stage in layer]
                self.assertEqual(model.ready(mode, flat), [])

    def test_approval_is_a_stop_before_any_build_stage(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                layers = model.dry_run(mode)
                gate = layers.index(["approve"])
                before = {stage for layer in layers[:gate] for stage in layer}
                self.assertEqual(before, {"pm", "design"})

    def test_serial_mode_orders_qa_before_review(self):
        layers = model.dry_run("serial")
        self.assertLess(layers.index(["qa"]), layers.index(["review"]))
        self.assertIn(["qa", "review"], model.dry_run("parallel"))

    def test_replaying_ready_reproduces_the_layers(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                done = []
                for layer in model.dry_run(mode):
                    self.assertEqual(model.ready(mode, done), layer)
                    done.extend(layer)

    def test_result_is_deterministic_and_independent(self):
        first = model.dry_run("serial")
        first[0].append("release")
        self.assertEqual(model.dry_run("serial")[0], ["pm"])

    def test_unknown_mode_is_rejected(self):
        for mode in BAD_MODES:
            with self.subTest(mode=mode):
                with self.assertRaises(ValueError):
                    model.dry_run(mode)


class ValidatePathsTests(unittest.TestCase):
    UI = ["ui/panel.js"]

    def assert_rejected(self, core, ui, pattern=None):
        if pattern is None:
            with self.assertRaises(ValueError):
                model.validate_paths(core, ui)
        else:
            with self.assertRaisesRegex(ValueError, pattern):
                model.validate_paths(core, ui)

    def test_valid_lanes_return_none(self):
        self.assertIsNone(model.validate_paths(["src/fs_team_model.py"], ["ui/panel.js"]))
        self.assertIsNone(
            model.validate_paths(
                ["src/model.py", "tests/test_model.py", "README.md", ".gitignore"],
                ["ui/panel.js", "ui/styles/panel.css", ".github/workflows/ci.yml", "docs/设计.md"],
            )
        )

    def test_secret_look_alikes_are_allowed(self):
        self.assertIsNone(
            model.validate_paths(
                ["src/secret_manager.py", "src/environment.py", "src/tokenizer.py"],
                ["docs/keys.md", "tests/test_secrets.py", "ui/password_field.js"],
            )
        )

    def test_each_lane_needs_at_least_one_file(self):
        self.assert_rejected([], self.UI, "core lane needs at least one file")
        self.assert_rejected(["src/a.py"], [], "ui lane needs at least one file")
        self.assert_rejected([], [], "at least one file")

    def test_lanes_must_be_lists_of_strings(self):
        for core in ("src/a.py", None, {"src/a.py"}, 3):
            with self.subTest(core=core):
                self.assert_rejected(core, self.UI)
                self.assert_rejected(["src/a.py"], core)
        for entry in (None, 3, b"src/a.py", ["src/a.py"]):
            with self.subTest(entry=entry):
                self.assert_rejected([entry], self.UI)
                self.assert_rejected(["src/a.py"], [entry])

    def test_unsafe_paths_are_rejected(self):
        for path in (
            "",
            " ",
            "/etc/hosts",
            "//server/share/a.py",
            "~/notes.txt",
            "~user/notes.txt",
            "-rf",
            "--output=a.py",
            "C:/work/a.py",
            "C:\\work\\a.py",
            "src\\a.py",
            "src//a.py",
            "src/",
            "src/a.py/",
            " src/a.py",
            "src/a.py ",
            "src/ a.py",
            "src/a.",
            "src/a\x00.py",
            "src/a\nb.py",
            "src/a\tb.py",
            "src/a\u200b.py",  # zero-width space
            "src/\u202ea.py",  # right-to-left override
            "src/a\u00a0b.py",  # no-break space
            "src/*.py",
            "src/a?.py",
            "src/a|b.py",
            "src/a.py:stream",
        ):
            with self.subTest(path=path):
                self.assert_rejected([path], self.UI)
                self.assert_rejected(["src/a.py"], [path])

    def test_directory_traversal_is_rejected(self):
        for path in (
            "..",
            "../a.py",
            "src/../a.py",
            "src/..",
            "src/../../outside/a.py",
            ".",
            "./src/a.py",
            "src/./a.py",
            "src/\u2025/a.py",  # two dot leader folds to ".."
        ):
            with self.subTest(path=path):
                self.assert_rejected([path], self.UI, "traversal")
                self.assert_rejected(["src/a.py"], [path], "traversal")

    def test_look_alike_separator_is_rejected(self):
        self.assert_rejected(["src\uff0fa.py"], self.UI, "look-alike path separator")
        self.assert_rejected(["src\uff3ca.py"], self.UI)  # full-width backslash
        self.assert_rejected(["src/a.py\uff1astream"], self.UI)  # full-width colon

    def test_git_metadata_is_rejected(self):
        for path in (
            ".git",
            ".git/config",
            "vendor/lib/.git/hooks/pre-commit",
            ".GIT/config",
            ".Git/HEAD",
            "\uff0egit/config",  # full-width full stop
            "GIT~1/config",
        ):
            with self.subTest(path=path):
                self.assert_rejected([path], self.UI, "git metadata")
                self.assert_rejected(["src/a.py"], [path], "git metadata")
        for path in (".git./config", ".git /config", ".g\u200cit/config"):
            with self.subTest(path=path):
                self.assert_rejected([path], self.UI)

    def test_secrets_are_rejected(self):
        for path in (
            ".env",
            ".env.local",
            "config/.env.production",
            "deploy/prod.env",
            ".ENV",
            ".npmrc",
            ".netrc",
            ".ssh/config",
            ".aws/config",
            "home/.gnupg/pubring.kbx",
            "id_rsa",
            "keys/id_ed25519",
            "keys/server.pem",
            "certs/site.KEY",
            "certs/bundle.p12",
            "secrets.yaml",
            "Secrets.YAML",
            "config/.secrets.toml",
            "config/credentials.json",
            "config/credentials",
            "ops/passwords.txt",
        ):
            with self.subTest(path=path):
                self.assert_rejected([path], self.UI, "secret or credential")
                self.assert_rejected(["src/a.py"], [path], "secret or credential")

    def test_duplicates_are_rejected(self):
        self.assert_rejected(["src/a.py", "src/a.py"], self.UI, "listed more than once")
        self.assert_rejected(["src/a.py"], ["ui/b.js", "ui/b.js"], "listed more than once")
        self.assert_rejected(["src/shared.py"], ["src/shared.py"], "listed more than once")

    def test_case_aliases_are_rejected(self):
        self.assert_rejected(["src/App.py", "src/app.py"], self.UI, "alias of")
        self.assert_rejected(["src/shared.py"], ["SRC/Shared.py"], "alias of")
        self.assert_rejected(["README.md"], ["readme.MD"], "alias of")

    def test_unicode_aliases_are_rejected(self):
        composed = "docs/caf\u00e9.md"
        decomposed = "docs/cafe\u0301.md"
        self.assert_rejected([composed], [decomposed], "alias of")
        self.assert_rejected([decomposed, composed], self.UI, "alias of")
        self.assert_rejected(["src/\ufb01le.py"], ["src/file.py"], "alias of")  # "fi" ligature
        self.assert_rejected(["src/\uff41.py"], ["src/a.py"], "alias of")  # full-width "a"

    def test_file_used_as_parent_directory_is_rejected(self):
        self.assert_rejected(["src/model"], ["src/model/view.js"], "parent directory")
        self.assert_rejected(["src/model/view.js"], ["src/model"], "parent directory")
        self.assert_rejected(["src", "src/a.py"], self.UI, "parent directory")
        self.assert_rejected(["lib/a/b/c.py", "lib/a"], self.UI, "parent directory")
        self.assert_rejected(["SRC/Model"], ["src/model/view.js"], "parent directory")

    def test_sibling_files_with_a_shared_prefix_are_allowed(self):
        self.assertIsNone(model.validate_paths(["src/model.py", "src/model_view.py"], ["src/modelx/view.js"]))

    def test_inputs_are_not_modified(self):
        core = ["src/b.py", "src/a.py"]
        ui = ["ui/panel.js"]
        model.validate_paths(core, ui)
        self.assertEqual(core, ["src/b.py", "src/a.py"])
        self.assertEqual(ui, ["ui/panel.js"])


if __name__ == "__main__":
    unittest.main()
