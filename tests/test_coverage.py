"""Snapshot selection and local coverage counters. Synthetic in-memory rows only."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import fs_reporter as reporter
import fs_server
import fs_sync
import monitor


KEYS = {'eligible', 'selected', 'active', 'window', 'limit', 'budget', 'invalid'}
BASE = datetime(2026, 1, 2, 12, tzinfo=timezone.utc)


def when(n):
    return (BASE - timedelta(minutes=n)).strftime('%Y-%m-%dT%H:%M:%SZ')


def task(n, cwd='/SECRET/a', runtime='codex', active=False):
    """Row n is n minutes old, so ascending n is the store's newest-first order."""
    return dict(id=f'SECRET-{n}', runtime=runtime, project='SECRET', cwd=cwd,
                title=f'SECRET title {n}', start=when(n), last=when(n), count=1, active=active)


def uid(n):
    return reporter.task_id(f'SECRET-{n}')


class Store:
    """The reporter reads rows, a revision and one detail per selected row."""

    def __init__(self, rows, nodes=1, events=1, text='SECRET text'):
        self.rows, self.rev, self.calls, self.broken = rows, 1, 0, {}
        self.nodes, self.events, self.text = nodes, events, text

    def scan(self):
        pass

    def detail(self, uid, summarize=None):
        self.calls += 1
        if uid in self.broken:
            return self.broken[uid]()
        paths = ['/root'] + [f'/root/SECRET{k}' for k in range(1, self.nodes)]
        return dict(
            nodes=[dict(path=path, nick='SECRET', role='worker', model='SECRET', state='完成',
                        last=when(0), start=when(k), tools=0) for k, path in enumerate(paths)],
            events=[dict(time=when(0), kind='消息', src='/root', dst='', text=self.text)
                    for _ in range(self.events)])


class CoverageTests(unittest.TestCase):
    def run_snapshot(self, store, projects=None, content=False, summaries=False):
        cover = {'stale': 'SECRET'}
        packet, omitted = reporter.snapshot(store, 'box', projects, content, summaries, coverage=cover)
        self.assertEqual(set(cover), KEYS)
        self.assertTrue(all(type(v) is int and v >= 0 for v in cover.values()))
        self.assertEqual(omitted, cover['window'] + cover['limit'] + cover['budget'] + cover['invalid'])
        self.assertEqual(cover['eligible'], cover['selected'] + omitted)
        self.assertEqual(cover['selected'], len(packet['rows']))
        self.assertEqual(cover['active'], sum(r['active'] for r in packet['rows']))
        self.assertLessEqual(cover['selected'], reporter.MAX_ROWS)
        self.assertEqual([r['last'] for r in packet['rows']],
                         sorted((r['last'] for r in packet['rows']), reverse=True))
        self.assertLessEqual(len(reporter.encoded(packet)), reporter.MAX_BYTES)
        fs_server.validate(dict(packet, seq=1))
        if not content:
            self.assertNotIn('SECRET', json.dumps(packet, ensure_ascii=False))
        return packet, cover

    def test_436_small_tasks_fill_the_row_cap(self):
        for summaries in (False, True):
            store = Store([task(n, f'/SECRET/{n % 3}', ('codex', 'claude')[n % 2]) for n in range(436)])
            packet, cover = self.run_snapshot(store, summaries=summaries)
            self.assertEqual(cover, dict(eligible=436, selected=128, active=0, window=0,
                                         limit=308, budget=0, invalid=0))
            self.assertEqual([r['id'] for r in packet['rows']], [uid(n) for n in range(128)])
            # Only selected rows are expanded.
            self.assertEqual(store.calls, 128)

    def test_only_backfilled_rows_use_short_event_windows(self):
        rows = [task(n, active=n == 32) for n in range(36)]
        rows[35]["cwd"] = "/SECRET/quiet"
        packet, _ = self.run_snapshot(Store(rows, events=50), summaries=True)
        for index in (0, 19, 32, 35):
            self.assertEqual(len(packet["details"][uid(index)]["events"]), 50)
        self.assertEqual(len(packet["details"][uid(25)]["events"]), reporter.BACKFILL_EVENTS)
        self.assertTrue(packet["rows"][25]["truncated"])

    def test_summary_cache_is_limited_to_one_snapshot(self):
        store = Store([task(1), task(2)], events=20)
        with patch.object(reporter, "event_summary", wraps=reporter.event_summary) as summarize:
            self.run_snapshot(store, summaries=True)
            self.assertEqual(summarize.call_count, 1)
            self.run_snapshot(store, summaries=True)
            self.assertEqual(summarize.call_count, 2)

    def test_active_rows_survive_130_projects(self):
        rows = [task(n, f'/SECRET/p{n}') for n in range(130)]
        rows += [task(n, '/SECRET/p0', active=True) for n in range(130, 136)]
        packet, cover = self.run_snapshot(Store(rows))
        self.assertEqual(cover, dict(eligible=136, selected=128, active=6, window=0,
                                     limit=8, budget=0, invalid=0))
        # Running work first, then the newest task of the most recent projects.
        self.assertEqual([r['id'] for r in packet['rows']],
                         [uid(n) for n in range(122)] + [uid(n) for n in range(130, 136)])
        self.assertEqual(len({r['project'] for r in packet['rows']}), 122)

    def test_quiet_projects_and_excess_active_rows(self):
        rows = [task(n, '/SECRET/busy') for n in range(300)]
        rows += [task(n, f'/SECRET/q{n}', 'claude') for n in range(300, 400)]
        packet, cover = self.run_snapshot(Store(rows))
        self.assertEqual((cover['selected'], cover['limit']), (128, 272))
        self.assertEqual([r['id'] for r in packet['rows']],
                         [uid(n) for n in range(28)] + [uid(n) for n in range(300, 400)])
        packet, cover = self.run_snapshot(Store([task(n, active=True) for n in range(140)]))
        self.assertEqual((cover['selected'], cover['active'], cover['limit']), (128, 128, 12))

    def test_hard_bound_keeps_priority_rows(self):
        rows = [task(n, f'/SECRET/{n % 5}') for n in range(197)]
        rows += [task(n, active=True) for n in range(197, 200)]
        packet, cover = self.run_snapshot(Store(rows, nodes=128, events=300))
        self.assertEqual((cover['selected'], cover['limit'], cover['budget']), (128, 72, 0))
        self.assertGreater(len(reporter.encoded(packet)), reporter.MAX_BYTES // 2)
        self.assertTrue(any(r['truncated'] for r in packet['rows']))
        self.assertTrue(all(packet['details'][r['id']]['nodes'] for r in packet['rows']))
        self.assertEqual(cover['active'], 3)
        store = Store(rows, nodes=128, events=300)
        with patch.object(reporter, 'MAX_BYTES', 48 * 1024):
            packet, cover = self.run_snapshot(store)
        self.assertGreater(cover['budget'], 0)
        self.assertEqual(cover['selected'] + cover['budget'], 128)
        self.assertEqual(cover['active'], 3)
        # Nothing is expanded once the packet is full.
        self.assertLess(store.calls, 128)

    def test_content_window_and_per_task_cap(self):
        rows = [task(n, active=n == 25) for n in range(30)]
        packet, cover = self.run_snapshot(Store(rows), content=True)
        self.assertEqual(cover, dict(eligible=30, selected=20, active=0, window=10,
                                     limit=0, budget=0, invalid=0))
        self.assertEqual([r['id'] for r in packet['rows']], [uid(n) for n in range(20)])
        self.assertEqual(packet['rows'][0]['title'], 'SECRET title 0')
        packet, cover = self.run_snapshot(Store(rows, events=300, text='x' * 1600), content=True)
        self.assertEqual(cover['window'], 10)
        self.assertGreater(cover['budget'], 0)
        self.assertEqual(cover['selected'] + cover['budget'], 20)
        for row in packet['rows']:
            size = len(reporter.encoded(row)) + len(reporter.encoded(packet['details'][row['id']]))
            self.assertLessEqual(size, 384 * 1024)
            self.assertTrue(row['truncated'])

    def test_invalid_rows_are_counted_not_reported(self):
        def missing():
            raise KeyError('SECRET')
        store = Store([task(n) for n in range(7)] + [task(0)])
        node = dict(nick='SECRET', role='', model='', state='完成', last=when(0), start=when(0), tools=0)
        store.broken = {
            'SECRET-1': missing,
            'SECRET-2': lambda: dict(nodes=[dict(node, path='/root/' + 'SECRET/' * 70)], events=[]),
            'SECRET-3': lambda: dict(nodes=[dict(node, path='SECRET/x')], events=[]),
            'SECRET-4': lambda: None,
        }
        packet, cover = self.run_snapshot(store)
        # The eighth row repeats an identifier that was already reported.
        self.assertEqual(cover, dict(eligible=8, selected=3, active=0, window=0,
                                     limit=0, budget=0, invalid=5))
        self.assertEqual([r['id'] for r in packet['rows']], [uid(0), uid(5), uid(6)])

    def test_filtered_scope_counts_only_eligible_rows(self):
        rows = [task(n, ('/SECRET/a', '/SECRET/a/', '/SECRET/b')[n % 3], active=True) for n in range(30)]
        packet, cover = self.run_snapshot(Store(rows), projects={'/SECRET/a'})
        self.assertEqual(cover, dict(eligible=20, selected=20, active=20, window=0,
                                     limit=0, budget=0, invalid=0))
        self.assertEqual([r['id'] for r in packet['rows']], [uid(n) for n in range(30) if n % 3 != 2])
        store = Store(rows + [task(n, '/SECRET/other', active=True) for n in range(30, 530)])
        self.assertEqual(self.run_snapshot(store, projects={'/SECRET/a'}), (packet, cover))
        self.assertEqual(store.calls, 20)

    def test_protocol_is_unchanged(self):
        store = Store([task(n) for n in range(3)])
        result = reporter.snapshot(store, 'box', None, False)
        self.assertEqual(len(result), 2)
        packet, omitted = result
        self.assertEqual((set(packet), omitted), ({'device', 'rows', 'details'}, 0))
        with self.assertRaises(TypeError):
            reporter.snapshot(store, 'box', None, False, False, {})
        fs_server.validate(dict(packet, seq=1))
        counters = dict.fromkeys(KEYS, 0)
        for rejected in (dict(packet, seq=1, coverage=counters), dict(packet, seq=1, omitted=0),
                         dict(packet, seq=1, rows=[dict(packet['rows'][0], coverage=counters)]
                              + packet['rows'][1:])):
            with self.assertRaises(ValueError):
                fs_server.validate(rejected)


class ReporterCoverageTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.state = self.root / 'reporter-state.json'
        self.config = dict(device='box', url='http://127.0.0.1:8768', token='fake-token')
        self.store = Store([task(n, f'/SECRET/{n % 4}', active=n < 2) for n in range(130)])
        self.sent = []
        self.online = True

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
        writes = patch.object(reporter, 'write_config', wraps=fs_sync.write_config)
        self.writes = writes.start()
        self.addCleanup(writes.stop)

    def saved(self):
        text = self.state.read_text()
        self.assertNotIn('SECRET', text)
        state = json.loads(text)
        self.assertEqual(set(state['coverage']), KEYS)
        self.assertTrue(all(type(v) is int for v in state['coverage'].values()))
        self.assertEqual(state['omitted'], sum(state['coverage'][k]
                                               for k in ('window', 'limit', 'budget', 'invalid')))
        return state

    def expected(self, eligible):
        return dict(eligible=eligible, selected=128, active=2, window=0,
                    limit=eligible - 128, budget=0, invalid=0)

    def test_local_counters_follow_unchanged_snapshots_and_restarts(self):
        service = reporter.Reporter(self.config)
        self.assertEqual(service.state['coverage'], dict.fromkeys(KEYS, 0))
        self.assertTrue(service.tick(0))
        fs_server.validate(self.sent[0])
        self.assertEqual(set(self.sent[0]), {'device', 'seq', 'rows', 'details'})
        state = self.saved()
        self.assertEqual((state['seq'], state['pending'], state['coverage']),
                         (1, None, self.expected(130)))

        # An older task changes the counters but not the packet: save, do not upload.
        self.store.rows.append(task(500, '/SECRET/0'))
        self.store.rev += 1
        before = self.writes.call_count
        self.assertIsNone(service.tick(1))
        self.assertEqual(self.writes.call_count, before + 1)
        state = self.saved()
        self.assertEqual((state['seq'], state['pending'], state['omitted'], state['coverage']),
                         (1, None, 3, self.expected(131)))
        self.assertIsNone(service.tick(2))
        self.assertEqual((len(self.sent), self.writes.call_count), (1, before + 1))

        # A state file from before the counters existed is repaired by the usual upload.
        self.state.write_text(json.dumps({k: v for k, v in state.items() if k != 'coverage'} | {'omitted': 0}))
        restarted = reporter.Reporter(self.config)
        self.assertTrue(restarted.tick(3))
        self.assertEqual([p['seq'] for p in self.sent], [1, 2])
        self.assertEqual(self.sent[1]['rows'], self.sent[0]['rows'])
        self.assertEqual(self.saved()['coverage'], self.expected(131))

        # A queued snapshot is retried as queued, with counters rebuilt locally.
        self.online = False
        self.store.rows.insert(0, task(-1, '/SECRET/0'))
        self.store.rev += 1
        self.assertFalse(restarted.tick(4))
        state = self.saved()
        self.assertEqual((state['pending']['seq'], state['coverage']), (3, self.expected(132)))
        self.assertNotIn('coverage', state['pending'])
        self.state.write_text(json.dumps({k: v for k, v in state.items() if k != 'coverage'}))
        self.online = True
        again = reporter.Reporter(self.config)
        self.assertTrue(again.tick(5))
        self.assertEqual([p['seq'] for p in self.sent], [1, 2, 3, 3])
        self.assertEqual(self.sent[3], self.sent[2])
        state = self.saved()
        self.assertEqual((state['seq'], state['pending'], state['coverage']),
                         (3, None, self.expected(132)))


if __name__ == '__main__':
    unittest.main()
