"""Run the CLI and MCP over one transient, loopback-only relay and two fake homes."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

SRC = Path(__file__).resolve().parents[1] / 'src'
sys.path.insert(0, str(SRC))
import fs_server
import fs_sync
import monitor


def event(kind, **fields):
    item = dict(timestamp='2026-01-01T01:00:00.000Z', type='response_item',
                payload=dict(type=kind, **fields))
    return json.dumps(item) + '\n'


class SyncJourney(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.hub = self.base / 'hub'
        fs_server.provision(self.hub, 'desk', 'Desktop', init=True)
        fs_server.provision(self.hub, 'lab', 'Lab')
        self.start()
        self.addCleanup(self.stop)
        for machine in ('desk', 'lab'):
            # Deliberately reuse both session and turn IDs on the two machines.
            logs = self.base / machine / 'codex/sessions'
            logs.mkdir(parents=True)
            (logs / 'rollout-root.jsonl').write_text(
                event('session_meta', id='session', cwd='/PRIVATE') +
                event('task_started', turn_id='turn') +
                event('message', role='user', content=[dict(text='PRIVATE ' + machine)]) +
                event('agent_message', author='/root', recipient='/root/PRIVATE',
                      content=[dict(text='NEW_TASK Payload:PRIVATE')]))
            (logs / 'rollout-sub.jsonl').write_text(
                event('session_meta', id='sub', source=dict(subagent=dict(thread_spawn=dict(
                    parent_thread_id='session', agent_path='/root/PRIVATE')))) +
                event('task_started', turn_id='sub', root_turn_id='turn'))

    def start(self):
        try:
            self.relay = fs_server.SyncServer(self.hub / 'server.sqlite3', getattr(self, 'port', 0))
        except PermissionError:
            self.skipTest('Loopback networking is not available')
        self.port = self.relay.server_port
        self.url = f'http://127.0.0.1:{self.port}'
        self.thread = threading.Thread(target=self.relay.serve_forever, args=(0.02,), daemon=True)
        self.thread.start()

    def stop(self):
        if self.relay:
            self.relay.shutdown()
            self.thread.join(timeout=3)
            self.relay.server_close()
            self.relay = None

    def env(self, machine):
        home = self.base / machine
        return dict(PATH=os.environ.get('PATH', ''), HOME=str(home),
                    CODEX_HOME=str(home / 'codex'), CLAUDE_CONFIG_DIR=str(home / 'claude'),
                    FLOWSCOPE_RUNTIME='all', FLOWSCOPE_CONFIG_DIR=str(home / 'config'))

    def cli(self, machine, *args, status=0, stdin=None):
        script = SRC / ('monitor.py' if stdin is not None else 'flowscope.py')
        run = subprocess.run([sys.executable, '-I', '-B', script, *args],
                             env=self.env(machine), input=stdin, capture_output=True,
                             encoding='utf-8', timeout=15)
        self.assertEqual(run.returncode, status, run.stderr)
        return run.stdout

    def mcp(self, uid):
        calls = [dict(jsonrpc='2.0', id=i, method='tools/call', params=dict(
            name=name, arguments=dict(task_id=uid))) for i, name in enumerate(('flow_data', 'show_flow'))]
        text = self.cli('desk', '--stdio', stdin=''.join(json.dumps(c) + '\n' for c in calls))
        data, summary = [json.loads(line)['result'] for line in text.splitlines()]
        return data['_meta']['snapshot'], summary['content'][0]['text']

    def connect(self, *machines):
        for machine in machines:
            self.cli(machine, 'configure', self.hub / f'reporter-{machine}.json', '--url', self.url)
            self.cli(machine, 'report', '--once')
        self.cli('desk', 'client', 'hybrid', '--reader', self.hub / 'reader.json', '--url', self.url)

    def test_mcp_source_selection_and_redaction(self):
        local_id = 'session_turn'
        initial, _ = self.mcp(local_id)
        self.assertEqual(initial['rows'][0]['title'], 'PRIVATE desk')
        self.connect('desk', 'lab')
        hybrid, _ = self.mcp(local_id)
        self.assertEqual(len(hybrid['rows']), 2)
        self.assertEqual({r['origin'] for r in hybrid['rows']}, {'local', 'server'})
        remote, = [r for r in hybrid['rows'] if r['origin'] == 'server']
        self.assertEqual(remote['device'], 'lab')
        self.assertEqual(hybrid['nodes'][1]['path'], '/root/PRIVATE')
        self.cli('desk', 'client', 'server')
        cloud, summary = self.mcp(remote['id'])
        self.assertEqual({r['device'] for r in cloud['rows']}, {'desk', 'lab'})
        self.assertNotIn('PRIVATE', json.dumps(cloud) + summary)
        self.assertIn('Lab', summary)
        self.assertIn('2 Agent', summary)
        edge, = [e for e in cloud['events'] if e['dst']]
        self.assertEqual(edge['dst'], cloud['nodes'][1]['path'])
        self.stop()
        self.cli('desk', 'client', 'local')
        local, _ = self.mcp(local_id)
        self.assertEqual(local['rows'], initial['rows'])
        self.assertEqual(local['nodes'], initial['nodes'])

    def test_disconnect_queue_restart_and_revocation(self):
        self.connect('lab')
        home = self.base / 'desk'
        # Store.scan looks up both log roots on every call.
        paths = patch.multiple(monitor, HOME=home / 'codex',
                               CLAUDE_HOME=home / 'claude', RUNTIME='all')
        paths.start()
        self.addCleanup(paths.stop)
        with patch.dict(os.environ, self.env('desk')):
            client = fs_sync.ClientStore(monitor.Store(), 'all', fs_sync.load_config('client'))
        self.addCleanup(client.close)

        def refresh():
            client.pull()
            client.scan()
            return [r for r in client.rows if r['origin'] == 'server']

        remote, = refresh()
        self.assertEqual([r['id'] for r in client.local.rows], ['session_turn'])
        before = client.rev
        self.assertEqual(refresh(), [remote])
        self.assertEqual(client.rev, before)
        self.stop()
        with (home / 'codex/sessions/rollout-root.jsonl').open('a') as out:
            out.write(event('function_call', name='Read'))
        with (self.base / 'lab/codex/sessions/rollout-sub.jsonl').open('a') as out:
            out.write(event('task_complete'))
        self.cli('lab', 'report', '--once', status=1)
        state = self.base / 'lab/config/reporter-state.json'
        pending = json.loads(state.read_bytes())['pending']
        self.assertIsNotNone(pending)
        self.assertNotIn('PRIVATE', state.read_text())
        cached, = refresh()
        self.assertTrue(cached['stale'])
        self.assertEqual(client.detail(cached['id'])['nodes'][1]['state'], '运行中')
        self.assertEqual(client.detail('session_turn')['nodes'][0]['tools'], 1)
        self.start()
        self.cli('lab', 'report', '--once')
        ack = json.loads(state.read_bytes())
        self.assertIsNone(ack['pending'])
        self.assertEqual(ack['seq'], pending['seq'])
        restored, = refresh()
        self.assertFalse(restored['stale'])
        self.assertEqual(restored['id'], remote['id'])
        self.assertEqual(client.detail(restored['id'])['nodes'][1]['state'], '完成')
        fs_server.rotate_reader(self.hub)
        self.assertEqual(refresh(), [])
        self.assertEqual(client.detail(remote['id'])['nodes'], [])
        self.assertEqual([r['id'] for r in client.rows], ['session_turn'])
