"""Manage one per-user RelayComb reporter. No shells or secrets in job definitions."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import plistlib
import re
import shlex
import subprocess
import sys
import tempfile

LABEL = 'local.relaycomb.reporter'
UNIT = 'relaycomb-reporter.service'
MARK = 'Managed by RelayComb reporter'
ACTIONS = ('install', 'start', 'stop', 'restart', 'enable', 'disable', 'status', 'uninstall')
COVERAGE_KEYS = ('eligible', 'selected', 'active', 'window', 'limit', 'budget', 'invalid')
COVERAGE_KEY_SET = frozenset(COVERAGE_KEYS)
MAX_COVERAGE_SELECTED = 128
MAX_COUNTER = 2**63


def command():
    entry = Path(__file__).resolve().with_name('relaycomb.py')
    return [os.path.abspath(sys.executable), '-I', '-B', str(entry), 'report']


def environment():
    from fs_sync import config_dir
    # Pin the paths used at install time, not unrelated shell environment variables.
    env = {'RELAYCOMB_CONFIG_DIR': str(config_dir().resolve())}
    for name, default in [('CODEX_HOME', '.codex'), ('CLAUDE_CONFIG_DIR', '.claude')]:
        source = os.environ.get(name) or Path.home() / default
        env[name] = os.path.abspath(source)
    env['RELAYCOMB_RUNTIME'] = os.environ.get('RELAYCOMB_RUNTIME', 'all').lower()
    from fs_harness import NAMES
    if os.environ.get('DSH_HOME'):
        env['DSH_HOME']=os.path.abspath(os.environ['DSH_HOME'])
    elif not any(os.getenv(k) for k in ('CODEX_HOME','CLAUDE_CONFIG_DIR','RELAYCOMB_CONFIG_DIR')):
        env['DSH_HOME']=str(Path.home()/'.dsh')
    if env['RELAYCOMB_RUNTIME'] not in ('all', *NAMES):
        raise ValueError('Invalid RELAYCOMB_RUNTIME')
    return env


def mac_definition(env):
    job = dict(Label=LABEL, ProgramArguments=command(), EnvironmentVariables=env,
               RunAtLoad=True, KeepAlive={'Crashed': True}, ThrottleInterval=60,
               ProcessType='Background', Umask=0o077)
    return plistlib.dumps(job).replace(b'<dict>', f'<!-- {MARK} -->\n<dict>'.encode(), 1)


def unit_definition(env):
    def quote(value):
        if not value.isprintable():
            raise ValueError('Unsupported control character in service path')
        return '"' + value.replace('\\', '\\\\').replace('"', '\\"').replace('%', '%%') + '"'

    variables = '\n'.join('Environment=' + quote(k + '=' + v) for k, v in env.items())
    arguments = ' '.join(quote(arg.replace('$', '$$')) for arg in command())
    return f"""# {MARK}
[Unit]
Description=RelayComb reporter
StartLimitIntervalSec=300
StartLimitBurst=4

[Service]
Type=exec
{variables}
ExecStart={arguments}
UMask=0077
Restart=on-failure
RestartPreventExitStatus=2
RestartSec=20
StandardOutput=null
StandardError=null

[Install]
WantedBy=default.target
""".encode()


def managed(path):
    if not path.is_symlink():
        if not path.exists():
            return False
        if path.is_file():
            with path.open('rb') as stream:
                if MARK.encode() in stream.read(512):
                    return True
    raise ValueError(f'Refusing to change unmanaged file: {path}')


def _valid_coverage(state):
    cov = state.get('coverage')
    if type(cov) is not dict or cov.keys() != COVERAGE_KEY_SET:
        return None
    if any(type(cov[k]) is not int or not 0 <= cov[k] < MAX_COUNTER for k in COVERAGE_KEYS):
        return None
    omitted = state['omitted']
    if (cov['window'] + cov['limit'] + cov['budget'] + cov['invalid'] != omitted or
            cov['selected'] + omitted != cov['eligible'] or
            not 0 <= cov['active'] <= cov['selected'] <= MAX_COVERAGE_SELECTED):
        return None
    return cov


def report_status():
    # The pending snapshot can contain private events. Print only bounded counters.
    from fs_sync import config_dir, load_config
    try:
        device = load_config('reporter')['device']
        with (config_dir() / 'reporter-state.json').open('rb') as file:
            state = json.loads(file.read(3 * 1024 * 1024))
        if not isinstance(state, dict) or state['device'] != device or any(
                type(state[k]) is not int or not 0 <= state[k] < MAX_COUNTER
                for k in ('seq', 'omitted')):
            raise ValueError()
        last = state['last_success']
        if last is not None:
            last = datetime.fromtimestamp(last, timezone.utc).isoformat(timespec='seconds')
        pending = 'yes' if state['pending'] is not None else 'no'
        cov = _valid_coverage(state)
        print(f"seq={state['seq']} pending={pending} "
              f"omitted={state['omitted']} last_success={last or 'never'}")
        if cov is not None:
            print('coverage ' + ' '.join(f'{k}={cov[k]}' for k in COVERAGE_KEYS))
        tr = state.get('transfer')
        if (type(tr) is dict and all(type(tr.get(k)) is bool for k in ('delta','gzip'))
                and all(type(tr.get(k)) is int and 0 < tr[k] <= 2097152 for k in ('full','sent'))):
            kind = 'row_delta' if tr['delta'] and tr.get('row_patch') is True else 'delta' if tr['delta'] else 'full'
            print('last_upload', kind,
                  'gzip' if tr['gzip'] else 'plain', f"full_bytes={tr['full']} sent_bytes={tr['sent']}")
    except (OSError, ValueError, KeyError, TypeError, OverflowError, RecursionError):
        print('report_state=unavailable')


class Manager:
    def __init__(self, dry):
        self.dry = dry

    def write(self, path, data):
        if self.dry:
            print('write', path)
            return
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
            tmp = Path(file.name)
            try:
                file.write(data)
                file.close()
                tmp.replace(path)
            finally:
                tmp.unlink(missing_ok=True)

    def remove(self, path):
        if self.dry:
            print('remove', path)
        else:
            path.unlink(missing_ok=True)

    def run(self, *args, optional=False):
        if self.dry:
            print(shlex.join(args))
            return None
        try:
            result = subprocess.run(args, capture_output=True, timeout=30,
                                    stdin=subprocess.DEVNULL, text=True, errors='replace')
        except subprocess.TimeoutExpired:
            raise ValueError(f'{args[0]} timed out') from None
        if result.returncode:
            if optional and result.returncode in (3, 113):
                return None
            # Never echo command output, which may include the service environment.
            raise ValueError(f'{args[0]} failed ({result.returncode}). Check your login session and service manager.')
        return result.stdout

    def linux(self, action, now):
        base = Path(os.environ.get('XDG_CONFIG_HOME') or Path.home() / '.config')
        unit = base / 'systemd/user' / UNIT
        ctl = ('systemctl', '--user')
        installed = self.dry or managed(unit)
        if action in ('install', 'start', 'restart', 'enable'):
            self.write(unit, unit_definition(environment()))
            self.run(*ctl, 'daemon-reload')
            if action == 'install':
                return
        elif not installed:
            print('installed=no')
            return
        if action == 'uninstall':
            self.run(*ctl, 'disable', '--now', UNIT)
            self.remove(unit)
            self.run(*ctl, 'daemon-reload')
        elif action == 'status':
            output = self.run(*ctl, 'show', '--property=ActiveState,SubState,UnitFileState', UNIT)
            if output:
                for line in output.splitlines():
                    if re.fullmatch(r'(ActiveState|SubState|UnitFileState)=[a-z-]+', line):
                        print(line)
        else:
            self.run(*ctl, action, *(['--now'] if now else []), UNIT)

    def mac(self, action, now):
        domain = f'gui/{os.getuid()}'
        service = f'{domain}/{LABEL}'
        library = Path.home() / 'Library'
        staged = library / 'Application Support/RelayComb/Service' / (LABEL + '.plist')
        login = library / 'LaunchAgents' / staged.name
        installed = self.dry or managed(staged)
        enabled = not self.dry and managed(login)
        if action in ('install', 'start', 'restart', 'enable'):
            data = mac_definition(environment())
            self.write(staged, data)
            if action == 'enable':
                self.run('launchctl', 'enable', service)
                enabled = True
            if enabled:
                self.write(login, data)
            if action == 'install' or (action == 'enable' and not now):
                return
        elif not installed and not enabled:
            print('installed=no')
            return
        if action == 'disable' and not now:
            self.remove(login)
            return
        current = self.run('launchctl', 'print', service, optional=True)
        if action == 'status':
            if not self.dry:
                state = re.search(r'(?m)^\s*state = ([a-z ]+)$', current or '')
                print('login=' + ('enabled' if enabled else 'disabled'),
                      'state=' + (state[1] if state else 'loaded' if current is not None else 'unloaded'))
            return
        if action in ('uninstall', 'stop', 'disable', 'restart'):
            if current is not None or self.dry:
                self.run('launchctl', 'bootout', service)
            if action in ('uninstall', 'disable'):
                self.remove(login)
            if action == 'uninstall':
                self.remove(staged)
            if action != 'restart':
                return
            current = None
        if current is None:
            self.run('launchctl', 'bootstrap', domain, str(login if enabled else staged))
        else:
            self.run('launchctl', 'kickstart', service)


def main(argv):
    parser = argparse.ArgumentParser(prog='relaycomb service',
        description='Manage the reporter in the current user session. start runs now, enable runs at login.')
    parser.add_argument('action', choices=ACTIONS)
    parser.add_argument('--now', action='store_true', help='Also start on enable or stop on disable')
    parser.add_argument('--dry-run', action='store_true', help='Preview only, assuming an unloaded service')
    args = parser.parse_args(argv)
    if args.now and args.action not in ('enable', 'disable'):
        parser.error('--now is for enable or disable')
    if not args.dry_run and args.action in ('enable', 'start', 'restart'):
        from fs_sync import load_config
        load_config('reporter')
    manager = Manager(args.dry_run)
    if sys.platform == 'darwin':
        manager.mac(args.action, args.now)
    elif sys.platform.startswith('linux'):
        manager.linux(args.action, args.now)
    else:
        raise ValueError('Use macOS launchd or Linux systemd --user')
    if not args.dry_run:
        if args.action == 'status':
            report_status()
        else:
            print(f'RelayComb service {args.action}: OK')
    return 0
