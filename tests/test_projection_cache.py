"""Reuse of sanitized projections between reporter scans. Synthetic in-memory rows only."""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
# A direct run must not resolve a real profile. Explicit isolation from the runner wins.
with tempfile.TemporaryDirectory() as _profile, patch.dict(os.environ, {
        name: os.path.join(_profile, name.lower())
        for name in ('CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'RELAYCOMB_CONFIG_DIR')
        if name not in os.environ}):
    import fs_reporter as reporter
    import fs_sync
    import monitor


BASE = datetime(2026, 1, 2, 12, tzinfo=timezone.utc)
KINDS = ('任务', '派工', '消息', '工具', '进展', '回传')
CLI_ROLE = sorted(role for role in reporter.CLI_ROLES if role.startswith('cli:'))[0]


def when(n):
    return (BASE - timedelta(minutes=n)).strftime('%Y-%m-%dT%H:%M:%SZ')


def task(n, cwd='/SECRET/a', active=False):
    return dict(id=f'SECRET-{n}', runtime='codex', project='SECRET', cwd=cwd,
                title=f'SECRET 修复 测试 {n}', start=when(n), last=when(n), count=1, active=active)


def history(nodes, events):
    paths = ['/root'] + [f'/root/SECRET{k}' for k in range(1, nodes)]
    return dict(
        nodes=[dict(path=path, nick='SECRET', role='worker', model='SECRET', state='完成',
                    last=when(0), start=when(k), tools=k) for k, path in enumerate(paths)],
        events=[dict(time=when(0), kind=KINDS[k % len(KINDS)], src='/root',
                     dst=paths[-1] if KINDS[k % len(KINDS)] == '派工' else '',
                     text=f'SECRET 优化 性能 {k % 7}') for k in range(events)])


class Store:
    """Lists are rebuilt for every read. The records inside them persist, as in the monitor."""

    def __init__(self, count, nodes=2, events=6, cwd=lambda n: f'/SECRET/{n % 3}'):
        self.rev, self.calls = 1, 0
        self.rows = [task(n, cwd(n)) for n in range(count)]
        self.details = {row['id']: history(nodes, events) for row in self.rows}

    def scan(self):
        pass

    def detail(self, uid, summarize=None):
        self.calls += 1
        data = self.details[uid]
        return dict(nodes=list(data['nodes']), events=list(data['events']))


class Scans(unittest.TestCase):
    def scan(self, store, cache, summaries=False, projects=None):
        """One cached scan, compared byte for byte with a scan that reuses nothing."""
        cover, plain_cover = {}, {}
        with patch.object(reporter, 'task_snapshot', wraps=reporter.task_snapshot) as projected:
            packet, omitted = reporter.snapshot(store, 'box', projects, False, summaries,
                                                coverage=cover, cache=cache)
        plain, plain_omitted = reporter.snapshot(store, 'box', projects, False, summaries,
                                                 coverage=plain_cover)
        self.assertEqual(reporter.encoded(packet), reporter.encoded(plain))
        self.assertEqual((omitted, cover), (plain_omitted, plain_cover))
        self.assertNotIn('SECRET', json.dumps(packet, ensure_ascii=False))
        self.assertLessEqual(len(reporter.encoded(packet)), reporter.MAX_BYTES)
        self.assertLessEqual(len(cache.items), reporter.MAX_ROWS)
        self.assertEqual(cache.used, {})
        return packet, projected.call_count, cover


class WarmScanTests(Scans):
    def test_identical_128_by_300_scan_projects_nothing(self):
        for summaries in (False, True):
            store, cache = Store(140, events=300), reporter.ProjectionCache()
            first, calls, cover = self.scan(store, cache, summaries)
            self.assertEqual((calls, cover['selected']), (128, 128))
            self.assertTrue(any(row['truncated'] for row in first['rows']))
            reads = store.calls
            again, calls, _ = self.scan(store, cache, summaries)
            # Each selected row is read and stamped once, and none is projected again.
            self.assertEqual((calls, store.calls - reads), (0, 2 * 128))
            self.assertEqual(reporter.encoded(again), reporter.encoded(first))
            store.details['SECRET-3']['events'][-1]['kind'] = '完成'
            store.rows[9]['active'] = True
            self.assertEqual(self.scan(store, cache, summaries)[1], 2)

    def test_every_mutation_projects_only_the_changed_task(self):
        def link(data):
            data['nodes'].append(dict(path='/root/SECRETcli', nick='SECRET', role=CLI_ROLE, model='',
                                      state='已请求', last=when(0), start=when(0), tools=0))
            data['events'].append(dict(time=when(0), kind='调用', src='/root',
                                       dst='/root/SECRETcli', text='SECRET'))

        changes = [
            lambda row, data: row.update(title='SECRET 部署 文档'),
            lambda row, data: row.update(last=when(-1)),
            lambda row, data: row.update(active=True),
            lambda row, data: row.update(count=9),
            lambda row, data: row.update(cwd='/SECRET/moved'),
            lambda row, data: data['nodes'][1].update(state='失败'),
            lambda row, data: data['nodes'][1].update(role='reviewer'),
            lambda row, data: data['nodes'][1].update(tools=77),
            lambda row, data: data['nodes'][1].update(start=when(90)),
            lambda row, data: data['nodes'][1].update(function='SECRET label'),
            lambda row, data: data['events'][2].update(text='SECRET 排查 网络 dns'),
            lambda row, data: data['events'][2].update(text=reporter._Digest('消息', 'SECRET 排查 dns')),
            lambda row, data: data['events'][0].update(kind='失败'),
            lambda row, data: data['events'][0].update(src='/root/SECRET1'),
            lambda row, data: data['events'][3].update(context=1200, limit=4000),
            lambda row, data: data['events'][3].update(time=when(-2)),
            lambda row, data: data['events'].append(dict(data['events'][0])),
            lambda row, data: data['events'].pop(0),
            lambda row, data: link(data),
            lambda row, data: data['nodes'][-1].update(state='已返回', trace='span'),
            lambda row, data: data['nodes'][-1].update(trace='SECRET'),
            lambda row, data: data['events'][-1].update(kind='返回', src='/root/SECRETcli', dst='/root'),
        ]
        for summaries in (False, True):
            store, cache = Store(12, events=8), reporter.ProjectionCache()
            self.assertEqual(self.scan(store, cache, summaries)[1], 12)
            for step, change in enumerate(changes):
                row = store.rows[5]
                change(row, store.details[row['id']])
                # The scan helper proves the packet equals a projection made from scratch.
                self.assertEqual(self.scan(store, cache, summaries)[1], 1, step)
                self.assertEqual(self.scan(store, cache, summaries)[1], 0, step)

    def test_long_histories_follow_the_window_and_the_length(self):
        store, cache = Store(3, events=900), reporter.ProjectionCache()
        self.scan(store, cache, True)
        events = store.details['SECRET-1']['events']
        events.append(dict(events[-1]))
        self.assertEqual(self.scan(store, cache, True)[1], 1)
        events[-5]['text'] = 'SECRET 构建 配置'
        self.assertEqual(self.scan(store, cache, True)[1], 1)
        self.assertEqual(self.scan(store, cache, True)[1], 0)

    def test_modes_and_compact_backfill_never_share_a_projection(self):
        store, cache = Store(40, events=60, cwd=lambda n: '/SECRET/a'), reporter.ProjectionCache()
        packet, calls, _ = self.scan(store, cache)
        self.assertEqual(calls, 40)
        self.assertEqual(len(packet['details'][reporter.task_id('SECRET-30')]['events']),
                         reporter.BACKFILL_EVENTS)
        self.assertEqual(self.scan(store, cache, True)[1], 40)
        self.assertEqual(self.scan(store, cache, True)[1], 0)
        # Promotion out of compact backfill is a policy change, not a content change.
        store.rows[30]['active'] = True
        packet, calls, _ = self.scan(store, cache, True)
        self.assertEqual(calls, 1)
        self.assertEqual(len(packet['details'][reporter.task_id('SECRET-30')]['events']), 60)
        self.assertEqual(self.scan(store, cache, True, {'/SECRET/a'})[1], 0)
        self.assertEqual(self.scan(store, cache, True, {'/SECRET/none'})[0]['rows'], [])
        self.assertEqual(cache.items, {})


class BudgetTests(Scans):
    def test_changed_byte_budgets_reuse_and_truncate_exactly(self):
        for summaries in (False, True):
            store, cache = Store(60, nodes=128, events=300), reporter.ProjectionCache()
            self.scan(store, cache, summaries)
            seen = set()
            for limit in (2 * 1024 * 1024, 900 * 1024, 300 * 1024 + 7, 96 * 1024, 48 * 1024, 11 * 1024):
                with patch.object(reporter, 'MAX_BYTES', limit):
                    packet, calls, cover = self.scan(store, cache, summaries)
                # Rows kept by a smaller budget were already selected by the larger one.
                self.assertEqual(calls, 0, limit)
                self.assertTrue(any(row['truncated'] for row in packet['rows']), limit)
                seen.add((cover['selected'], cover['budget']))
            self.assertGreater(len(seen), 2)
            self.assertGreater(max(budget for _, budget in seen), 0)
            # A growing task shifts every later budget without projecting the others again.
            row = store.rows[0]
            store.details[row['id']]['nodes'][3]['tools'] = 10 ** 12
            self.assertLessEqual(self.scan(store, cache, summaries)[1], 60)
            store.details[row['id']]['nodes'][3]['tools'] = 10 ** 15
            self.assertEqual(self.scan(store, cache, summaries)[1], 1)

    def test_defect_beyond_the_budget_matches_the_bounded_projection(self):
        store, cache = Store(6, nodes=128, events=300), reporter.ProjectionCache()
        store.details['SECRET-2']['events'][0]['src'] = '/root/' + 'SECRET/' * 80
        store.details['SECRET-4']['nodes'] = [dict(store.details['SECRET-4']['nodes'][0], path='SECRET')]
        store.details['SECRET-5']['events'][5]['text'] = ['SECRET']
        for limit in (2 * 1024 * 1024, 40 * 1024, 2 * 1024 * 1024):
            with patch.object(reporter, 'MAX_BYTES', limit):
                for _ in range(2):
                    _, calls, cover = self.scan(store, cache)
                self.assertLessEqual(calls, 2, limit)
        self.assertEqual(cover['invalid'], 2)


class PrivacyAndBoundTests(Scans):
    def retained(self, cache):
        return repr((cache.items, cache.used)) + json.dumps(
            [item for item in cache.items.values() if item], ensure_ascii=False, default=repr)

    def test_cache_holds_digests_and_sanitized_projections_only(self):
        for summaries in (False, True):
            store, cache = Store(30, nodes=5, events=40), reporter.ProjectionCache()
            self.scan(store, cache, summaries)
            self.assertEqual(len(cache.items), 30)
            self.assertNotIn('SECRET', self.retained(cache))
            self.assertTrue(all(type(key) is bytes and len(key) == 24 for key in cache.items))
            for row in store.rows:
                self.assertNotIn(row['id'].encode(), b''.join(cache.items))
            other = reporter.ProjectionCache()
            self.scan(store, other, summaries)
            self.assertFalse(set(cache.items) & set(other.items))

    def test_full_content_is_never_cached(self):
        store, cache = Store(5), reporter.ProjectionCache()
        packet, _ = reporter.snapshot(store, 'box', None, True, cache=cache)
        self.assertEqual(reporter.encoded(packet),
                         reporter.encoded(reporter.snapshot(store, 'box', None, True)[0]))
        self.assertIn('SECRET', json.dumps(packet, ensure_ascii=False))
        self.assertEqual((cache.items, cache.used), ({}, {}))

    def test_entries_are_bounded_and_evicted_by_selection(self):
        store, cache = Store(140, events=4), reporter.ProjectionCache()
        self.scan(store, cache)
        self.assertEqual(len(cache.items), 128)
        kept = set(cache.items)
        store.rows = store.rows[100:]
        self.scan(store, cache)
        self.assertEqual(len(cache.items), 40)
        # Four events fit both windows, so even the newly promoted rows match.
        self.assertEqual(len(kept & set(cache.items)), 28)
        small = reporter.ProjectionCache(rows=4)
        self.assertEqual(self.scan(store, small)[1], 40)
        self.assertEqual(self.scan(store, small)[1], 36)
        self.assertEqual(len(small.items), 4)
        tight = reporter.ProjectionCache(size=3000)
        self.scan(store, tight)
        self.assertTrue(0 < len(tight.items) < 40)
        self.assertLessEqual(tight.bytes, 3000)

    def test_packets_never_alias_cached_projections(self):
        store, cache = Store(4, nodes=3, events=5), reporter.ProjectionCache()
        clean, _, _ = self.scan(store, cache, True)
        expected = reporter.encoded(clean)
        clean['usage'] = ['SECRET']
        for row in clean['rows']:
            row.update(ops=dict(cost='SECRET'), title='SECRET')
        for data in clean['details'].values():
            data['nodes'][0].update(nick='SECRET', trace='SECRET')
            data['events'][0]['text'] = 'SECRET'
            data['nodes'].append('SECRET')
            data['events'].clear()
        packet, calls, _ = self.scan(store, cache, True)
        self.assertEqual((reporter.encoded(packet), calls), (expected, 0))


BASE_PROJECTION = reporter.task_snapshot


class ReporterReuseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.config = dict(device='box', url='http://127.0.0.1:8768', token='fake-token', summaries=True)
        self.store = Store(20, nodes=3, events=30)
        self.sent, self.online = [], True

        def exchange(config, payload):
            self.sent.append(json.loads(json.dumps(payload)))
            if not self.online:
                raise OSError('offline')
            return 200, {'seq': payload['seq']}, ''

        for override in [patch.multiple(monitor, HOME=self.root, CLAUDE_HOME=self.root / 'claude'),
                         patch.object(monitor, 'Store', return_value=self.store),
                         patch.object(reporter, 'config_dir', return_value=self.root),
                         patch.object(fs_sync, 'config_dir', return_value=self.root),
                         patch.object(reporter, 'load_config', return_value=self.config),
                         patch.object(reporter, 'exchange', side_effect=exchange)]:
            override.start()
            self.addCleanup(override.stop)

    def fresh(self, seq):
        with patch.object(reporter, 'task_snapshot', BASE_PROJECTION):
            packet, _ = reporter.snapshot(self.store, 'box', None, False, True)
        return json.loads(json.dumps(dict(packet, seq=seq)))

    def test_retries_and_packet_edits_leave_the_cache_alone(self):
        service = reporter.Reporter(self.config)
        with patch.object(reporter, 'task_snapshot', wraps=reporter.task_snapshot) as projected:
            self.assertTrue(service.tick(0))
            self.assertEqual((projected.call_count, self.sent[-1]), (20, self.fresh(1)))
            # A failed upload stays pending. Its retry is the same packet.
            self.online = False
            self.store.details['SECRET-7']['events'][4]['kind'] = '失败'
            self.store.rev += 1
            self.assertFalse(service.tick(1))
            self.assertEqual((projected.call_count, self.sent[-1]), (21, self.fresh(2)))
            self.assertFalse(service.tick(40))
            self.assertEqual((projected.call_count, self.sent[-1]), (21, self.fresh(2)))
            # Operations are attached to packet rows. They must not reach the cache.
            for row in service.current['rows']:
                row['ops'] = dict(cost='SECRET')
            service.state['pending']['details'].clear()
            self.online = True
            self.store.rev += 1
            self.assertTrue(service.tick(80))
            self.assertEqual((projected.call_count, self.sent[-1]), (21, self.fresh(3)))
        self.assertEqual(len(service.projections.items), 20)
        self.assertNotIn('SECRET', repr(service.projections.items))
        self.assertNotIn('SECRET', (self.root / 'reporter-state.json').read_text())
        self.assertEqual(sorted(path.name for path in self.root.iterdir()), ['reporter-state.json'])

    def test_full_content_reporter_has_no_cache(self):
        self.assertIsNone(reporter.Reporter(self.config | dict(summaries=False), include_content=True).projections)
        self.assertIsNotNone(reporter.Reporter(self.config).projections)


if __name__ == '__main__':
    unittest.main()
