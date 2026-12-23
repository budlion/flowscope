"""Local-only reporting diagnostics with synthetic data."""
from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import fs_reporter as report


class WindowIndex(unittest.TestCase):
    def setUp(self):
        rows = [dict(id=f'private-{n}', runtime='claude', cwd='/private', title='secret',
                     active=n == 245, last='2026-02-02T03:04:05Z') for n in range(246)]
        rows.append(dict(rows[0], id='excluded', cwd='/other'))
        self.rep = SimpleNamespace(store=Mock(rows=rows), projects={'/private'}, include_content=False)

    def test_bounded_private_stable_traversal(self):
        items, cursor = [], None
        for _ in range(3):
            data = report.index_page(self.rep, 50, cursor)
            self.assertEqual((data['eligible'], data['outsideWindow']), (246, 118))
            self.assertNotIn('private', json.dumps(data))
            self.assertNotIn('secret', json.dumps(data))
            items.extend(i['id'] for i in data['items'])
            cursor = data['nextCursor']
        self.assertIsNone(cursor)
        self.assertEqual(items, sorted(report.task_id(f'private-{n}') for n in range(127,245)))
        self.rep.store.detail.assert_not_called()
        with self.assertRaises(ValueError):
            report.index_page(self.rep, 1, 'bad')
        self.rep.include_content = True
        self.assertEqual(report.index_page(self.rep, 1)['outsideWindow'], 226)

    def test_cli_never_uploads_locks_or_mutates(self):
        with patch.object(report, 'load_config', return_value={}), \
                patch.object(report, 'Reporter', return_value=self.rep), \
                patch.object(report, 'write_config') as write, patch.object(report, 'exchange') as call, \
                patch.object(report.os, 'open') as lock, redirect_stdout(StringIO()) as output:
            self.assertEqual(report.main(['--index','--limit','2']), 0)
            self.assertEqual(len(json.loads(output.getvalue())['items']), 2)
            for action in (write, call, lock):
                action.assert_not_called()
