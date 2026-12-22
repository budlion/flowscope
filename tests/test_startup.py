"""Cold start checks using a fake log home and no external requests."""
from contextlib import closing
import http.client
import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
import unittest
from urllib.parse import urlsplit

SRC = Path(__file__).resolve().parents[1] / "src"

# Inject a deterministic pause rather than assuming indexing takes N ms on CI.
RUN = """
import sys, time
from pathlib import Path
src, mode = sys.argv[1:]
sys.path.insert(0, src)
import monitor, fs_sync
sys.argv = ['monitor.py', '--native']

def gate():
    deadline = time.monotonic() + 10
    while not Path('resume').exists():
        if time.monotonic() > deadline: raise TimeoutError()
        time.sleep(.005)

if mode == 'server':
    def exchange(*args, **kwargs):
        gate()
        node = dict(path='/root', nick='', model='', state='running', start='', last='')
        row = dict(id='task', runtime='codex', project='', cwd='', title='Shared',
                   start='', last='', active=True, count=1)
        device = dict(device='test', label='Demo', seen=time.time(), seq=1, rows=[row],
                      details=dict(task=dict(nodes=[node], events=[])))
        return 200, dict(devices=[device]), '"revision"'
    fs_sync.exchange = exchange
else:
    original = monitor.Store.scan
    def delayed(store):
        gate()
        if mode == 'error' and not Path('recover').exists(): raise OSError('simulated failure')
        original(store)
    monitor.Store.scan = delayed
monitor.run()
"""


@unittest.skipIf(os.name == 'nt', 'select on pipes requires POSIX')
class Startup(unittest.TestCase):
    def launch(self, mode):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        logs = self.path / 'sessions'
        logs.mkdir()
        def entry(kind, **fields):
            return json.dumps(dict(type='response_item', payload=dict(type=kind, **fields)))+'\n'
        (logs / 'rollout-demo.jsonl').write_text(
            entry('session_meta', id='local', cwd='/example') +
            entry('task_started', turn_id='a') +
            entry('function_call', name='Read'))
        if mode == 'server':
            # Co-located reporters must never start with a local transcript.
            (self.path / 'reporter.json').write_text('{}')
            (self.path / 'reader.json').write_text(json.dumps(
                dict(url='http://127.0.0.1:1', token='x'*43)))
        env = dict(PATH=os.environ.get('PATH', ''), HOME=tmp.name,
                   CODEX_HOME=tmp.name, CLAUDE_CONFIG_DIR=tmp.name,
                   RELAYCOMB_CONFIG_DIR=tmp.name)
        p = subprocess.Popen([sys.executable, '-I', '-B', '-c', RUN, str(SRC), mode],
                             cwd=tmp.name, env=env, stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        def stop():
            try:
                if p.stdin.closed: p.stdin = None
                p.communicate(timeout=4)
            except subprocess.TimeoutExpired:
                p.kill()
                p.communicate()
                self.fail('collector did not exit on native EOF')
        self.addCleanup(stop)
        self.assertTrue(select.select([p.stdout], [], [], 5)[0], 'URL blocked by cold scan')
        self.url = urlsplit(p.stdout.readline().decode().strip())
        if self.url.hostname is None:
            error = p.stderr.read()
            if b'PermissionError' in error: self.skipTest('Loopback not available')
            self.fail(error)
        self.assertEqual(self.url.hostname, '127.0.0.1')
        return p

    def request(self, path, body=None, **headers):
        conn = http.client.HTTPConnection(self.url.hostname, self.url.port, timeout=5)
        self.addCleanup(conn.close)
        conn.request('GET' if body is None else 'POST', self.url.path + path, body, headers)
        return conn

    def test_shell_available_while_first_task_waits_for_index(self):
        self.launch('local')
        with closing(self.request('').getresponse()) as page:
            self.assertIn(b'<main', page.read())
        first = self.request('?%40first%3A')
        # Even a rejected settings write must wait for the same index barrier.
        post = self.request('connection', '{}', **{'X-RelayComb': 'settings',
                                                    'Content-Type': 'application/json'})
        self.assertFalse(select.select([first.sock, post.sock], [], [], .08)[0])
        (self.path / 'resume').touch()
        self.assertEqual(post.getresponse().status, 400)
        result = json.load(first.getresponse())
        self.assertEqual(result['rows'][0]['id'], 'local_a')
        self.assertEqual(result['nodes'][0]['tools'], 1)
        self.assertEqual(result, json.load(self.request('?local_a').getresponse()))

    def test_native_close_while_scan_and_request_are_pending(self):
        p = self.launch('local')
        self.request('?%40first%3A')
        p.stdin.close()
        self.assertEqual(p.wait(timeout=4), 0)

    def test_pending_pull_has_no_local_fallback_and_rechecks_etag(self):
        self.launch('server')
        response = self.request('?%40first%3A').getresponse()
        pending = json.load(response)
        self.assertEqual(pending['sync']['state'], '连接中')
        self.assertFalse(pending['rows'] or pending['nodes'])
        headers = {'If-None-Match':response.getheader('ETag')}
        second = self.request('?%40first%3A', **headers)
        (self.path / 'resume').touch()
        ready = json.load(second.getresponse())
        self.assertEqual(ready['sync']['state'], '已同步')
        self.assertEqual([r['origin'] for r in ready['rows']], ['server'])
        self.assertEqual(len(ready['nodes']), 1)
        headers = {'If-None-Match':'"'+str(ready['rev'])+'"'}
        self.assertEqual(self.request('?%40first%3A', **headers).getresponse().status, 304)

    def test_reporter_appearing_during_index_blocks_local_result(self):
        self.launch('local')
        first = self.request('?%40first%3A')
        (self.path / 'reporter.json').write_text('{}')
        (self.path / 'resume').touch()
        result = json.load(first.getresponse())
        self.assertEqual(result['sync']['mode'], 'server')
        self.assertFalse(result['rows'] or result['nodes'])

    def test_failed_index_releases_request_without_empty_success(self):
        self.launch('error')
        first = self.request('?%40first%3A')
        (self.path / 'resume').touch()
        self.assertEqual(first.getresponse().status, 503)
        (self.path / 'recover').touch()
        import time
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            with closing(self.request('?%40first%3A').getresponse()) as r:
                if r.status == 200:
                    self.assertEqual(json.load(r)['rows'][0]['id'], 'local_a')
                    return
                self.assertEqual(r.status, 503)
            time.sleep(.1)
        self.fail('index did not recover')
