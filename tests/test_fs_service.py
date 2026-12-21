"""Synthetic service-manager tests. Never launch an OS job."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import fs_service as service


class ServiceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.cfg = self.home / 'custom %u $X "quoted"'
        self.sync = mock.Mock()
        self.sync.config_dir.return_value = self.cfg
        self.sync.load_config.return_value = {'token': 'private-data', 'device': 'demo'}
        self.run = mock.Mock(side_effect=self.run_manager)
        self.commands = []
        self.loaded = False
        self.stdout = StringIO()
        self.login = self.home / 'Library/LaunchAgents' / (service.LABEL + '.plist')
        self.unit = self.home / 'user-config/systemd/user' / service.UNIT
        for patch in (
            mock.patch.dict(os.environ, {
                'HOME': str(self.home),
                'XDG_CONFIG_HOME': str(self.home / 'user-config'),
                'FLOWSCOPE_CONFIG_DIR': str(self.cfg),
                'CODEX_HOME': str(self.home / 'codex'),
                'CLAUDE_CONFIG_DIR': str(self.home / 'claude'),
                'FLOWSCOPE_TOKEN': 'private-data'
            }, clear=True),
            mock.patch.dict(sys.modules, {'fs_sync': self.sync}),
            mock.patch.object(subprocess, 'run', self.run),
            redirect_stdout(self.stdout), redirect_stderr(self.stdout)
        ):
            patch.__enter__()
            self.addCleanup(patch.__exit__, None, None, None)

    def run_manager(self, cmd, **kwargs):
        self.commands.append(cmd)
        code, output = 0, ''
        if cmd[0] == 'launchctl':
            if cmd[1] == 'print':
                code = 0 if self.loaded else 113
                output = 'state = running\nunrelated private-data\n'
            if cmd[1] == 'bootstrap':
                self.assertFalse(self.loaded)
                self.assertTrue(Path(cmd[3]).is_file())
                self.loaded = True
            if cmd[1] == 'bootout':
                self.assertTrue(self.loaded)
                self.loaded = False
        elif 'show' in cmd:
            output = 'ActiveState=active\nUnitFileState=enabled\nTOKEN=private-data\n'
        return subprocess.CompletedProcess(cmd, code, stdout=output, stderr='private-data')

    def call(self, platform, *args):
        self.commands.clear()
        with mock.patch.object(sys, 'platform', platform):
            self.assertEqual(0, service.main(list(args)))

    def test_mac_login_and_running_are_independent(self):
        self.call('darwin', 'start')
        self.assertTrue(self.loaded)
        self.assertFalse(self.login.exists())
        staged = Path(self.commands[-1][-1])
        data = plistlib.loads(staged.read_bytes())
        self.assertEqual(data['Label'], service.LABEL)
        args = data['ProgramArguments']
        self.assertEqual(args, service.command())
        self.assertTrue(Path(args[3]).is_absolute())
        self.assertEqual(args[1:3], ['-I', '-B'])
        self.assertEqual(args[-1], 'report')
        self.assertNotIn('private-data', str(data))
        self.assertEqual(data['EnvironmentVariables']['FLOWSCOPE_CONFIG_DIR'], str(self.cfg.resolve()))
        self.assertEqual(staged.stat().st_mode & 0o777, 0o600)
        self.call('darwin', 'start')
        self.assertEqual(self.commands[-1][1], 'kickstart')
        self.call('darwin', 'enable')
        self.assertEqual(staged.read_bytes(), self.login.read_bytes())
        self.call('darwin', 'status')
        self.assertIn('login=enabled state=running', self.stdout.getvalue())
        self.assertNotIn('private-data', self.stdout.getvalue())
        self.call('darwin', 'stop')
        self.assertFalse(self.loaded)
        self.assertTrue(self.login.exists())
        self.call('darwin', 'stop')
        self.call('darwin', 'enable')
        self.assertFalse(self.loaded)
        self.call('darwin', 'enable', '--now')
        self.assertTrue(self.loaded)
        self.call('darwin', 'restart')
        self.assertEqual([cmd[1] for cmd in self.commands], ['print', 'bootout', 'bootstrap'])
        self.call('darwin', 'disable')
        self.assertFalse(self.login.exists())
        self.assertTrue(self.loaded)
        self.call('darwin', 'disable', '--now')
        self.assertFalse(self.loaded)
        self.assertTrue(staged.exists())
        self.call('darwin', 'uninstall')
        self.assertFalse(staged.exists())

    def test_systemd_lifecycle(self):
        self.call('linux', 'install')
        self.assertEqual(self.commands, [('systemctl', '--user', 'daemon-reload')])
        unit = self.unit.read_text()
        self.assertIn('WantedBy=default.target', unit)
        self.assertIn('StartLimitBurst=', unit)
        self.assertIn('%%u $X \\"quoted\\"', unit)
        self.assertIn('"-I" "-B"', unit)
        self.assertNotIn('private-data', unit)
        self.assertEqual(self.unit.stat().st_mode & 0o777, 0o600)
        for action in ('start', 'restart', 'stop', 'enable', 'disable'):
            self.call('linux', action)
            self.assertEqual(self.commands[-1], ('systemctl', '--user', action, service.UNIT))
        self.call('linux', 'enable', '--now')
        self.assertEqual(self.commands[-1], ('systemctl', '--user', 'enable', '--now', service.UNIT))
        self.call('linux', 'status')
        self.assertIn('ActiveState=active', self.stdout.getvalue())
        self.assertNotIn('private-data', self.stdout.getvalue())
        self.call('linux', 'uninstall')
        self.assertFalse(self.unit.exists())
        self.assertEqual(self.commands[0], ('systemctl', '--user', 'disable', '--now', service.UNIT))
        self.assertEqual(self.commands[-1][-1], 'daemon-reload')

    def test_status_counters_hide_snapshot_data(self):
        self.cfg.mkdir()
        state_file = self.cfg / 'reporter-state.json'
        state = dict(seq=8, last_success=1700000000, pending={'title': 'private-data'},
                     device='demo', omitted=3)
        state_file.write_text(json.dumps(state))
        self.call('linux', 'status')
        self.assertIn('seq=8 pending=yes omitted=3 last_success=2023-11-14', self.stdout.getvalue())
        state['seq'] = 'private-data'
        state_file.write_text(json.dumps(state))
        self.call('darwin', 'status')
        self.assertIn('report_state=unavailable', self.stdout.getvalue())
        self.assertNotIn('private-data', self.stdout.getvalue())

    def test_dry_run_is_read_only(self):
        for platform in ('linux', 'darwin'):
            for action in service.ACTIONS:
                self.call(platform, action, '--dry-run')
        self.assertEqual(list(self.home.iterdir()), [])
        self.assertFalse(self.sync.load_config.called)
        self.assertFalse(self.run.called)
        self.assertNotIn('private-data', self.stdout.getvalue())

    def test_missing_credentials_and_invalid_options(self):
        self.sync.load_config.side_effect = ValueError('missing reporter configuration')
        for platform in ('linux', 'darwin'):
            for action in ('start', 'restart', 'enable'):
                with self.assertRaisesRegex(ValueError, 'missing reporter'):
                    self.call(platform, action)
            self.call(platform, 'stop')
            with self.assertRaises(SystemExit):
                self.call(platform, 'start', '--now')
        self.assertEqual(list(self.home.iterdir()), [])
        self.assertFalse(self.run.called)

    def test_unmanaged_files_and_symlinks(self):
        for platform, path in [('darwin', self.login), ('linux', self.unit)]:
            path.parent.mkdir(parents=True)
            path.write_text('not managed')
            with self.assertRaisesRegex(ValueError, 'unmanaged'):
                self.call(platform, 'uninstall')
            self.assertEqual(path.read_text(), 'not managed')
            path.unlink()
            path.symlink_to(self.home / 'nonexistent')
            with self.assertRaisesRegex(ValueError, 'unmanaged'):
                self.call(platform, 'start')
            self.assertTrue(path.is_symlink())
        self.assertFalse(self.run.called)

    def test_manager_failure_preserves_job_and_hides_stderr(self):
        self.call('darwin', 'enable', '--now')
        self.run.side_effect = None
        self.run.return_value = subprocess.CompletedProcess([], 1, '', 'private-data')
        with self.assertRaisesRegex(ValueError, 'failed') as exc:
            self.call('darwin', 'uninstall')
        self.assertTrue(self.login.exists())
        self.assertNotIn('private-data', str(exc.exception))
        self.assertNotIn('private-data', self.stdout.getvalue())

    def test_systemd_argv_escaping(self):
        with mock.patch.object(service, 'command', return_value=['/usr/bin/python', '/a/$name/%u/"q"']):
            unit = service.unit_definition({}).decode()
            self.assertIn('"/a/$$name/%%u/\\"q\\""', unit)
        with self.assertRaises(ValueError):
            service.unit_definition({'CODEX_HOME': 'bad\nExecStart=bad'})
