"""Run the CLI and MCP over one transient, loopback-only relay and two fake homes."""
import json
import http.client
from urllib.parse import urlsplit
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
import fs_reporter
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

    def start(self, allow_renaming=False):
        try:
            self.relay = fs_server.SyncServer(self.hub / 'server.sqlite3', getattr(self, 'port', 0), allow_renaming=allow_renaming)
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
                    RELAYCOMB_RUNTIME='all', RELAYCOMB_CONFIG_DIR=str(home / 'config'))

    def cli(self, machine, *args, status=0, stdin=None):
        script = SRC / ('monitor.py' if stdin is not None else 'relaycomb.py')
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

    def test_long_lived_reporter_uploads_compressed_heartbeats_after_ack(self):
        # Observe actual HTTP requests rather than assuming compression from size.
        with (self.base / 'desk/codex/sessions/rollout-root.jsonl').open('a') as f:
            for i in range(80):
                f.write(event('message', role='assistant',
                              content=[dict(text=f'PRIVATE test design {i}')]))
        config = json.loads((self.hub / 'reporter-desk.json').read_text())
        config.update(url=self.url, summaries=True)
        home = self.base / 'desk'
        observed = []
        receive = fs_server.Handler.json_body

        def sniff(handler, *args, **kwargs):
            result = receive(handler, *args, **kwargs)
            observed.append((handler.headers.get('Content-Encoding'),
                             int(handler.headers['Content-Length']), result[1]))
            return result

        with patch.dict(os.environ, self.env('desk')), \
             patch.multiple(monitor, HOME=home/'codex', CLAUDE_HOME=home/'claude', RUNTIME='all'), \
             patch.object(fs_server.Handler, 'json_body', sniff):
            fs_sync.write_config('reporter', config)
            client = fs_reporter.Reporter(config)
            self.assertTrue(client.tick(0))
            self.assertTrue(client.tick(16))
            transfer = client.state['transfer']
            self.assertTrue(fs_reporter.Reporter(config).tick(32))
        self.assertEqual([item[0] for item in observed], [None, 'gzip', None])
        self.assertEqual(transfer, dict(delta=True, row_patch=True, gzip=True,
                                        full=observed[0][1], sent=observed[1][1]))
        self.assertIn('order', json.loads(observed[1][2]))
        self.assertNotIn('rows', json.loads(observed[1][2]))
        self.assertEqual(json.loads(observed[1][2])['details'],{})
        self.assertNotIn('base',json.loads(observed[2][2]))
        self.assertLess(observed[1][1], observed[0][1] // 2)
        self.assertEqual([json.loads(item[2])['seq'] for item in observed], [1, 2, 3])
        for _, _, raw in observed:
            self.assertNotIn(b'PRIVATE', raw)
            self.assertNotIn(b'coverage', raw)

    def test_mcp_source_selection_and_redaction(self):
        local_id = 'session_turn'
        initial, _ = self.mcp(local_id)
        self.assertEqual(initial['rows'][0]['title'], 'PRIVATE desk')
        self.connect('desk', 'lab')
        hybrid, _ = self.mcp(local_id)
        self.assertEqual(len(hybrid['rows']), 2)
        self.assertEqual(hybrid['sync']['mode'], 'server')
        self.assertEqual({r['origin'] for r in hybrid['rows']}, {'server'})
        remote, = [r for r in hybrid['rows'] if r['device'] == 'lab']
        self.assertNotIn('PRIVATE', json.dumps(hybrid))
        command = json.dumps(dict(jsonrpc='2.0', id=1, method='tools/call',
                                  params=dict(name='flow_data', arguments={}))) + '\n'
        result = self.cli('desk','--stdio-local',stdin=command)
        self.assertNotIn('PRIVATE',result)
        self.assertEqual(json.loads(result)['result']['_meta']['snapshot']['sync']['mode'], 'server')
        self.cli('desk', 'client', 'server')
        cloud, summary = self.mcp(remote['id'])
        self.assertEqual({r['device'] for r in cloud['rows']}, {'desk', 'lab'})
        self.assertNotIn('PRIVATE', json.dumps(cloud) + summary)
        self.assertIn('Lab', summary)
        self.assertIn('2 Agent', summary)
        edge, = [e for e in cloud['events'] if e['dst']]
        self.assertEqual(edge['dst'], cloud['nodes'][1]['path'])
        self.stop()
        self.cli('desk', 'client', 'local', status=2)
        offline, _ = self.mcp(local_id)
        self.assertEqual(offline['rows'], [])
        self.assertEqual(offline['sync']['mode'], 'server')
        (self.base / 'desk/config/reporter.json').unlink()
        self.cli('desk', 'client', 'local')
        local, _ = self.mcp(local_id)
        self.assertEqual(local['rows'], initial['rows'])
        self.assertEqual(local['nodes'], initial['nodes'])


    def test_aliases_update_without_a_new_snapshot(self):
        self.stop()
        self.start(allow_renaming=True)
        self.connect('desk')
        with patch.dict(os.environ, self.env('desk')):
            a, b = [fs_sync.ClientStore(None, 'all', {'mode':'server'}) for _ in range(2)]
            for viewer in (a, b):
                viewer.pull()
                viewer.scan()
            old = b.rev
            row, = a.rows
            self.assertTrue(row['canRename'])
            edit = dict(id=row['id'], name='跨端同步')
            self.assertEqual(fs_sync.exchange(a.reader, rename=edit)[0], 200)
            b.pull()
            b.scan()
            self.assertGreater(b.rev, old)
            self.assertEqual(b.rows[0]['title'], edit['name'])
            self.assertTrue(b.rows[0]['renamed'])
            self.cli('desk', 'report', '--once')
            a.pull()
            a.scan()
            self.assertEqual(a.rows[0]['title'], edit['name'])
            self.assertEqual(fs_sync.exchange(b.reader, rename=dict(edit,name=''))[0], 200)
            a.pull()
            a.scan()
            self.assertEqual(a.rows[0]['title'], row['title'])

    def test_local_names_are_private_and_survive_reopening(self):
        with patch.dict(os.environ, self.env('desk')), patch.multiple(
                monitor, HOME=self.base/'desk/codex', CLAUDE_HOME=self.base/'desk/claude', RUNTIME='all'):
            names = fs_sync.LocalNames()
            store = monitor.Store(names)
            store.scan()
            orig, = store.rows
            names.save(orig['id'], '本机别名')
            store.scan()
            self.assertEqual(store.rows[0]['title'], '本机别名')
            self.assertEqual(names.path.stat().st_mode & 0o777, 0o600)
            reopened = monitor.Store(fs_sync.LocalNames())
            reopened.scan()
            self.assertEqual(reopened.rows[0]['title'], '本机别名')
            reporter = monitor.Store()
            reporter.scan()
            self.assertEqual(reporter.rows[0]['title'], orig['title'])
            names.save(orig['id'], '')
            reopened.scan()
            self.assertEqual(reopened.rows[0]['title'], orig['title'])
            for invalid in ['   ', None, 'x'*65, 'a\nb', '\u202eexample']:
                with self.assertRaises(ValueError):
                    fs_sync.task_name(invalid)

    def test_settings_on_local_viewer(self):
        self.connect('desk')
        self.cli('desk','client','server','--host','127.0.0.1','--port',str(self.port))
        cfgdir=self.base/'desk/config'
        reader=(cfgdir/'reader.json').read_bytes()
        saved=json.loads(reader)
        with patch.dict(os.environ,self.env('desk')):
            fs_sync.write_config('tunnel',dict(host='relay.example.org',port=8768,local_port=self.port))
            self.assertEqual(fs_sync.endpoint('relay.example.org',8768),self.url)
            self.assertEqual(fs_sync.endpoint('relay.example.org',8443),'https://relay.example.org:8443')
            self.assertEqual(fs_sync.endpoint('::1',8768),'http://[::1]:8768')
            for bad,port in [('example.org/a',443),('u@host',443),('http://x',443),('a',0),('a',True),('a',65536)]:
                with self.assertRaises(ValueError):fs_sync.endpoint(bad,port)
            with patch.object(monitor.Store,'scan',side_effect=AssertionError('local scan')):
                cl=fs_sync.ClientStore(monitor.Store(),'all',{'mode':'hybrid'})
                cl.pull();cl.scan()
                self.assertIsNone(cl.local)
                self.assertEqual(cl.rows[0]['origin'],'server')
        p=subprocess.Popen([sys.executable,'-I','-B',str(SRC/'monitor.py'),'--native'],
                           env=self.env('desk'),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            endpoint=urlsplit(p.stdout.readline().strip())
            def call(body=None,origin=None,path='connection'):
                c=http.client.HTTPConnection(endpoint.hostname,endpoint.port,timeout=5)
                headers={'X-RelayComb':'settings','Content-Type':'application/json'}
                if origin:headers['Origin']=origin
                c.request('GET' if body is None else 'POST',endpoint.path+path,
                          json.dumps(body) if body is not None else None,headers)
                r=c.getresponse()
                data=r.read();c.close()
                return r.status,data
            code,data=call()
            self.assertEqual(code,200)
            self.assertNotIn(saved['token'].encode(),data)
            self.assertEqual(json.loads(data)['transport'],'SSH')
            inputs=dict(host='relay.example.org',port=8768,save=False)
            self.assertEqual(call(inputs,origin='https://elsewhere.invalid')[0],403)
            self.assertEqual(call(dict(inputs,host='elsewhere.invalid'))[0],400)
            self.assertEqual(call(dict(inputs,token='a'*43,save=True))[0],400)
            self.assertEqual(reader,(cfgdir/'reader.json').read_bytes())
            self.assertEqual(call(inputs)[0],200)
            self.assertEqual(call(dict(inputs,save=True))[0],200)
            self.assertEqual(json.loads(call(path='?')[1])['sync']['mode'],'server')
        finally:
            p.stdin.close();p.wait(timeout=6);p.stdout.close()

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
