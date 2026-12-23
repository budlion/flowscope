"""Synthetic tests for validated local coverage status counters in fs_service."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import fs_service as service


class CoverageStatusTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.cfg = self.root / 'cfg-private-dir'
        self.cfg.mkdir(mode=0o700)
        self.device = 'synth-device-id-01'
        self.token = 'SYNTHETIC_TOKEN_VALUE_0123456789abcdef'
        self.url = 'https://synth-sync.example'
        self.project_path = '/synthetic/private/workspace-alpha'
        self.reporter_cfg = {
            'device': self.device,
            'url': self.url,
            'token': self.token,
            'projects': [self.project_path],
        }
        (self.cfg / 'reporter.json').write_text(json.dumps(self.reporter_cfg), encoding='utf-8')
        self.state_file = self.cfg / 'reporter-state.json'
        self.env = {
            'HOME': str(self.root / 'home-private'),
            'XDG_CONFIG_HOME': str(self.root / 'xdg-private'),
            'RELAYCOMB_CONFIG_DIR': str(self.cfg),
            'CODEX_HOME': str(self.root / 'codex-private'),
            'CLAUDE_CONFIG_DIR': str(self.root / 'claude-private'),
            'RELAYCOMB_TOKEN': 'ENV_SECRET_TOKEN_XYZ',
        }
        patcher = mock.patch.dict(os.environ, self.env, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def write_state(self, state):
        self.state_file.write_text(json.dumps(state), encoding='utf-8')

    def run_report_status(self):
        out, err = StringIO(), StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            service.report_status()
        return out.getvalue(), err.getvalue()

    def base_state(self, **overrides):
        state = {
            'device': self.device,
            'seq': 8,
            'last_success': 1700000000,
            'pending': {'id': 'synth-task-999', 'title': 'SECRET_TASK_TITLE'},
            'omitted': 7,
        }
        state.update(overrides)
        return state

    def valid_coverage(self, **overrides):
        cov = {
            'eligible': 25,
            'selected': 18,
            'active': 5,
            'window': 3,
            'limit': 2,
            'budget': 1,
            'invalid': 1,
        }
        cov.update(overrides)
        return cov

    def test_valid_coverage_prints_historical_and_coverage_lines(self):
        self.write_state(self.base_state(coverage=self.valid_coverage()))
        out, err = self.run_report_status()
        self.assertEqual(err, '')
        self.assertEqual(
            out.splitlines(),
            [
                'seq=8 pending=yes omitted=7 last_success=2023-11-14T22:13:20+00:00',
                'coverage eligible=25 selected=18 active=5 window=3 limit=2 budget=1 invalid=1',
            ],
        )

    def test_transfer_counters_are_bounded_and_never_print_free_text(self):
        tr = dict(full=10000, sent=512, delta=True, gzip=True)
        self.write_state(self.base_state(transfer=tr))
        out, err = self.run_report_status()
        self.assertEqual(err, '')
        self.assertIn('last_upload delta gzip full_bytes=10000 sent_bytes=512', out)
        self.write_state(self.base_state(transfer=dict(tr, row_patch=True)))
        self.assertIn('last_upload row_delta gzip', self.run_report_status()[0])
        self.write_state(self.base_state(transfer=dict(tr, row_patch='private')))
        self.assertIn('last_upload delta gzip', self.run_report_status()[0])
        for bad in [dict(tr, full=True), dict(tr, sent=2**22), dict(tr, delta=1),
                    dict(tr, gzip='private'), dict(tr, sent=-1), 'private']:
            self.write_state(self.base_state(transfer=bad))
            out, err = self.run_report_status()
            self.assertNotIn('last_upload', out)
            self.assertNotIn('private', out + err)

    def test_valid_coverage_boundaries(self):
        cases = [
            (
                self.base_state(seq=0, omitted=0, pending=None, last_success=None,
                                coverage=dict(eligible=0, selected=0, active=0,
                                              window=0, limit=0, budget=0, invalid=0)),
                [
                    'seq=0 pending=no omitted=0 last_success=never',
                    'coverage eligible=0 selected=0 active=0 window=0 limit=0 budget=0 invalid=0',
                ],
            ),
            (
                self.base_state(omitted=0, pending=None,
                                coverage=dict(eligible=128, selected=128, active=128,
                                              window=0, limit=0, budget=0, invalid=0)),
                [
                    'seq=8 pending=no omitted=0 last_success=2023-11-14T22:13:20+00:00',
                    'coverage eligible=128 selected=128 active=128 window=0 limit=0 budget=0 invalid=0',
                ],
            ),
            (
                self.base_state(omitted=10,
                                coverage=dict(eligible=138, selected=128, active=0,
                                              window=4, limit=3, budget=2, invalid=1)),
                [
                    'seq=8 pending=yes omitted=10 last_success=2023-11-14T22:13:20+00:00',
                    'coverage eligible=138 selected=128 active=0 window=4 limit=3 budget=2 invalid=1',
                ],
            ),
            (
                self.base_state(omitted=(2**63) - 129,
                                coverage=dict(eligible=(2**63) - 1, selected=128, active=64,
                                              window=(2**63) - 129, limit=0, budget=0, invalid=0)),
                [
                    f'seq=8 pending=yes omitted={(2**63) - 129} last_success=2023-11-14T22:13:20+00:00',
                    f'coverage eligible={(2**63) - 1} selected=128 active=64 window={(2**63) - 129} limit=0 budget=0 invalid=0',
                ],
            ),
        ]
        for state, expected in cases:
            with self.subTest(expected=expected):
                self.write_state(state)
                out, err = self.run_report_status()
                self.assertEqual(err, '')
                self.assertEqual(out.splitlines(), expected)

    def test_old_fixture_without_coverage_preserves_historical_output(self):
        self.write_state(self.base_state())
        out, err = self.run_report_status()
        self.assertEqual(err, '')
        self.assertEqual(
            out.splitlines(),
            ['seq=8 pending=yes omitted=7 last_success=2023-11-14T22:13:20+00:00'],
        )

        self.write_state(self.base_state(seq=0, omitted=0, pending=None, last_success=None))
        out, err = self.run_report_status()
        self.assertEqual(err, '')
        self.assertEqual(out.splitlines(), ['seq=0 pending=no omitted=0 last_success=never'])

    def test_corrupted_coverage_preserves_historical_output(self):
        corrupt_cases = {
            'none': self.base_state(coverage=None),
            'list': self.base_state(coverage=[25, 18, 5, 3, 2, 1, 1]),
            'string': self.base_state(coverage='eligible=25 /secret/path'),
            'int': self.base_state(coverage=7),
            'bool': self.base_state(coverage=True),
            'extra_key': self.base_state(coverage=dict(self.valid_coverage(), extra=0)),
            'secret_extra_key': self.base_state(
                coverage=dict(self.valid_coverage(), secret='LEAK_EXTRA_KEY')
            ),
            'bool_value_true': self.base_state(
                omitted=1,
                coverage=dict(eligible=2, selected=1, active=True,
                              window=1, limit=0, budget=0, invalid=0),
            ),
            'bool_value_false': self.base_state(
                omitted=0,
                coverage=dict(eligible=1, selected=1, active=False,
                              window=0, limit=0, budget=0, invalid=0),
            ),
            'float_value': self.base_state(
                coverage=dict(self.valid_coverage(), window=3.0)
            ),
            'string_value': self.base_state(
                coverage=dict(self.valid_coverage(), active='5')
            ),
            'none_value': self.base_state(
                coverage=dict(self.valid_coverage(), invalid=None)
            ),
            'negative_bucket_cancelling': self.base_state(
                coverage=dict(eligible=25, selected=18, active=5,
                              window=-1, limit=8, budget=0, invalid=0)
            ),
            'negative_active': self.base_state(
                coverage=dict(self.valid_coverage(), active=-1)
            ),
            'active_exceeds_selected': self.base_state(
                coverage=dict(self.valid_coverage(), active=19)
            ),
            'selected_exceeds_128': self.base_state(
                omitted=0,
                coverage=dict(eligible=129, selected=129, active=1,
                              window=0, limit=0, budget=0, invalid=0),
            ),
            'omitted_sum_too_low': self.base_state(
                coverage=dict(self.valid_coverage(), window=2)
            ),
            'omitted_sum_too_high': self.base_state(
                coverage=dict(self.valid_coverage(), window=4)
            ),
            'eligible_mismatch_low': self.base_state(
                coverage=dict(self.valid_coverage(), eligible=24)
            ),
            'eligible_mismatch_high': self.base_state(
                coverage=dict(self.valid_coverage(), eligible=26)
            ),
            'eligible_overflow_bound': self.base_state(
                omitted=(2**63) - 1,
                coverage=dict(eligible=2**63, selected=1, active=0,
                              window=(2**63) - 1, limit=0, budget=0, invalid=0),
            ),
            'bucket_overflow_bound': self.base_state(
                coverage=dict(self.valid_coverage(), window=2**63)
            ),
            'float_nan': self.base_state(
                coverage=dict(self.valid_coverage(), budget=float('nan'))
            ),
            'float_inf': self.base_state(
                coverage=dict(self.valid_coverage(), budget=float('inf'))
            ),
        }
        for key in service.COVERAGE_KEYS:
            missing = self.valid_coverage()
            del missing[key]
            corrupt_cases[f'missing_{key}'] = self.base_state(coverage=missing)

        for name, state in corrupt_cases.items():
            with self.subTest(case=name):
                self.write_state(state)
                out, err = self.run_report_status()
                self.assertEqual(err, '')
                expected_line = (
                    f"seq={state['seq']} pending=yes omitted={state['omitted']} "
                    "last_success=2023-11-14T22:13:20+00:00"
                )
                self.assertEqual(out.splitlines(), [expected_line])
                self.assertNotIn('coverage', out)
                self.assertNotIn('LEAK_EXTRA_KEY', out)
                self.assertNotIn('/secret/path', out)

    def test_corrupted_state_file_reports_unavailable(self):
        bad_payloads = [
            None,  # missing file
            '{not valid json',
            json.dumps(['not', 'a', 'dict']),
            json.dumps(self.base_state(device='other-device', coverage=self.valid_coverage())),
            json.dumps(self.base_state(seq='bad', coverage=self.valid_coverage())),
            json.dumps(self.base_state(seq=True, coverage=self.valid_coverage())),
            json.dumps(self.base_state(omitted=-1, coverage=self.valid_coverage())),
            json.dumps(self.base_state(omitted=2**63, coverage=self.valid_coverage())),
            json.dumps({k: v for k, v in self.base_state().items() if k != 'pending'}),
        ]
        for idx, payload in enumerate(bad_payloads):
            with self.subTest(case=idx):
                if payload is None:
                    self.state_file.unlink(missing_ok=True)
                else:
                    self.state_file.write_text(payload, encoding='utf-8')
                out, err = self.run_report_status()
                self.assertEqual(err, '')
                self.assertEqual(out.splitlines(), ['report_state=unavailable'])

    def test_privacy_never_prints_paths_ids_credentials_or_arbitrary_input(self):
        sentinels = [
            self.device,
            self.token,
            self.url,
            self.project_path,
            str(self.root),
            'cfg-private-dir',
            'ENV_SECRET_TOKEN_XYZ',
            'SECRET_TASK_TITLE',
            'synth-task-999',
            'ARBITRARY_INJECTED_VALUE',
            '/Users/synth/private.jsonl',
            'Bearer super-secret',
        ]
        scenarios = [
            self.base_state(
                extra_path='/Users/synth/private.jsonl',
                coverage=self.valid_coverage(),
            ),
            self.base_state(
                coverage={
                    'eligible': 'ARBITRARY_INJECTED_VALUE',
                    'selected': '/Users/synth/private.jsonl',
                    'active': 'Bearer super-secret',
                    'window': 3,
                    'limit': 2,
                    'budget': 1,
                    'invalid': 1,
                }
            ),
            self.base_state(
                device='Bearer super-secret',
                coverage=self.valid_coverage(),
            ),
        ]
        for idx, state in enumerate(scenarios):
            with self.subTest(scenario=idx):
                self.write_state(state)
                out, err = self.run_report_status()
                combined = out + err
                for sentinel in sentinels:
                    self.assertNotIn(sentinel, combined)

    def test_service_main_status_surfaces_validated_coverage_without_leaks(self):
        def fake_run(cmd, **kwargs):
            if cmd[0] == 'launchctl':
                return subprocess.CompletedProcess(
                    cmd, 0, stdout='state = running\nTOKEN=LEAK_LAUNCHCTL\n', stderr='LEAK_ERR'
                )
            return subprocess.CompletedProcess(
                cmd, 0,
                stdout='ActiveState=active\nSubState=running\nUnitFileState=enabled\nSECRET=LEAK_SYSTEMD\n',
                stderr='LEAK_ERR',
            )

        staged = Path(self.env['HOME']) / 'Library/Application Support/RelayComb/Service' / (service.LABEL + '.plist')
        staged.parent.mkdir(parents=True, exist_ok=True)
        staged.write_text(f'<!-- {service.MARK} -->\n', encoding='utf-8')
        unit = Path(self.env['XDG_CONFIG_HOME']) / 'systemd/user' / service.UNIT
        unit.parent.mkdir(parents=True, exist_ok=True)
        unit.write_text(f'# {service.MARK}\n', encoding='utf-8')

        self.write_state(self.base_state(coverage=self.valid_coverage()))
        expected_headers = [
            ('darwin', ['login=disabled state=running']),
            ('linux', ['ActiveState=active', 'SubState=running', 'UnitFileState=enabled']),
        ]
        for platform, headers in expected_headers:
            with self.subTest(platform=platform):
                out, err = StringIO(), StringIO()
                with mock.patch.object(sys, 'platform', platform), \
                        mock.patch.object(subprocess, 'run', side_effect=fake_run) as mocked_run, \
                        redirect_stdout(out), redirect_stderr(err):
                    self.assertEqual(service.main(['status']), 0)
                self.assertTrue(mocked_run.called)
                self.assertEqual(err.getvalue(), '')
                self.assertEqual(
                    out.getvalue().splitlines(),
                    headers + [
                        'seq=8 pending=yes omitted=7 last_success=2023-11-14T22:13:20+00:00',
                        'coverage eligible=25 selected=18 active=5 window=3 limit=2 budget=1 invalid=1',
                    ],
                )
                for leak in (self.token, self.device, self.project_path, 'LEAK_LAUNCHCTL', 'LEAK_SYSTEMD', 'LEAK_ERR'):
                    self.assertNotIn(leak, out.getvalue())


if __name__ == '__main__':
    unittest.main()
