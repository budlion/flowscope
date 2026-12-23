"""Run python3 -IB tests/reporter_perf.py. No real logs, configuration or network."""
import gzip
import hashlib
import math
from pathlib import Path
import statistics
import sys
import time
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import fs_reporter
import fs_server
import fs_sync
import monitor


def fixture():
    # Reuse Store.detail, without scanning a directory or rebuilding events on each tick.
    data = monitor.Store.__new__(monitor.Store)
    data.rows, data.groups, data.links = [], {}, {}
    for i in range(436):
        uid = 'fixture-' + str(i)
        stamp = f'2026-01-01T12:{59-i//60:02}:{59-i%60:02}Z'
        running = i in (7, 71, 345, 432)
        data.rows.append(dict(id=uid, cwd='/fixture-' + str(i if i < 41 else 10),
                              runtime='codex', title='fixture-task', start=stamp,
                              last=stamp, count=3, active=running))
        group = data.groups[uid] = []
        for j in range(3):
            path = '/root' + (f'/fixture-{j}' if j else '')
            node = SimpleNamespace(pathName=path, role='worker', nick='fixture-name')
            events = [dict(time=stamp, kind='消息' if k % 3 else '工具', src=path,
                           dst='', text=f'check design and test {uid} {path} {k}')
                      for k in range(100)]
            group.append((node, dict(start=stamp, last=stamp, events=events,
                                     state='运行中' if running else '完成')))
    return data


def report(label, timings):
    p95 = sorted(timings)[math.ceil(len(timings) * .95) - 1]
    print(f'{label:12} median {statistics.median(timings):6.1f} ms, p95 {p95:6.1f} ms')


def main():
    data = fixture()
    cache = fs_reporter.ProjectionCache()
    timings = {'uncached': [], 'incremental': []}
    base, previous = None, None
    transfers = []
    for turn in range(21):
        for row in data.rows:
            if row['active']:
                event = data.groups[row['id']][0][1]['events'][-2]
                event['text'] = ('design' if turn % 2 else 'test') + f' fixture-{turn}'
        results = []
        for label, memo in [('uncached', None), ('incremental', cache)]:
            start = time.perf_counter()
            packet, omitted = fs_reporter.snapshot(data, 'sample', None, False, True, cache=memo)
            elapsed = (time.perf_counter() - start) * 1000
            if turn:
                timings[label].append(elapsed)
            else:
                print(f'{label:12} initial {elapsed:6.1f} ms')
            raw = fs_reporter.encoded(dict(packet, seq=turn + 1))
            results.append(raw)
        assert results[0] == results[1] and b'fixture-' not in raw
        assert len(packet['rows']) == 128 and omitted == 308 and len(raw) <= fs_reporter.MAX_BYTES
        payload = dict(packet, seq=turn + 1)
        fs_server.validate(payload)
        marks = fs_sync._marks(payload)
        if turn:
            delta = fs_sync._delta(payload, base, marks)
            patch = fs_sync._delta(payload, base, marks, fs_sync._row_marks(payload))
            assert delta and fs_server.rebuild(delta, previous) == payload
            assert patch and 'order' in patch and fs_server.rebuild(patch, previous) == payload
            fs_server.delta_shape(patch)
            sizes = [len(gzip.compress(b, compresslevel=1, mtime=0))
                     for b in (raw, fs_reporter.encoded(delta), fs_reporter.encoded(patch))]
            transfers.append((*sizes, len(delta['reuse'])))
        previous = fs_server.encode(payload)
        offer = '1;base=' + hashlib.sha256(previous).hexdigest()
        base = fs_sync._acknowledged('fixture', payload, marks, offer, '1')
        assert base
    for name, samples in timings.items():
        report(name, samples)
    print('JSON bytes', len(raw), 'gzip bytes', len(gzip.compress(raw, compresslevel=1, mtime=0)))
    full, delta, patch, reused = map(statistics.median, zip(*transfers))
    print(f'20 updates, median gzip bytes full={full:g} delta={delta:g} rows={patch:g}, reused={reused:g}/128')
    assert patch < delta < full


if __name__ == '__main__':
    main()
