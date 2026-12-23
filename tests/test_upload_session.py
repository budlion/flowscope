"""In-memory negotiation and rollback, without access to an account."""
import gzip
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_sync


class Reply:
    def __init__(self, status=200, capability='gzip', seq=1):
        self.status, self.capability, self.seq = status, capability, seq

    def read(self, limit):
        return json.dumps(dict(seq=self.seq)).encode()

    def getheader(self, name, default):
        return self.capability if name == 'Accept-Encoding' else default


class UploadTests(unittest.TestCase):
    def setUp(self):
        self.session = fs_sync.UploadSession(url='https://example.org', device='sample', token='x' * 43)
        self.body = dict(seq=1, rows=['示例' * 3000])
        self.sent = []
        self.replies = []
        test = self

        class Connection:
            def __init__(self, host, port, timeout):
                self.host = host

            def request(self, method, path, body, headers):
                test.sent.append((headers.get('Content-Encoding'), body))

            def getresponse(self):
                return test.replies.pop(0)

            def close(self):
                pass

        stub = patch.object(fs_sync.http.client, 'HTTPSConnection', Connection)
        stub.start()
        self.addCleanup(stub.stop)

    def send(self, *responses):
        self.replies.extend(responses)
        return fs_sync.exchange(self.session, self.body)[0]

    def test_optional_per_origin_capability_never_serialized(self):
        before = json.dumps(self.session)
        for reply in [Reply(capability=''), Reply(seq=9), Reply(), Reply(capability=''), Reply()]:
            self.send(reply)
        self.assertEqual(json.dumps(self.session), before)
        self.session['url'] = 'https://new.example.org'
        self.send(Reply())
        self.session = fs_sync.UploadSession(self.session)
        self.send(Reply())
        self.assertEqual([c for c,_ in self.sent], [None, None, None, 'gzip', None, None, None])
        self.assertEqual(gzip.decompress(self.sent[3][1]), self.sent[0][1])

    def test_legacy_downgrade_retries_once_without_changing_sequence(self):
        for status in (400, 415):
            self.send(Reply())
            self.assertEqual(self.send(Reply(status), Reply(status)), status)
            compressed, plain = self.sent[-2:]
            self.assertEqual((compressed[0], plain[0]), ('gzip', None))
            self.assertEqual(gzip.decompress(compressed[1]), plain[1])
            self.assertEqual(json.loads(plain[1]), self.body)

    def test_never_retry_auth_failures_conflict_or_backpressure(self):
        for status in (401, 403, 409, 413, 429, 503):
            self.send(Reply())
            self.assertIsNone(self.sent[-1][0])
            self.assertEqual(self.send(Reply(status)), status)
            self.assertEqual(self.sent[-1][0], 'gzip')

    def test_small_body_and_original_size_limit(self):
        self.send(Reply())
        self.body['rows'] = []
        self.send(Reply())
        self.assertIsNone(self.sent[-1][0])
        self.body['rows'] = ['z' * (2 * 1024 * 1024)]
        with self.assertRaises(ValueError):
            self.send(Reply())
        self.assertEqual(len(self.sent), 2)
