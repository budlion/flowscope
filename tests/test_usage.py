"""Quota inputs and opt-in API behavior, with no live HTTP or account data."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import fs_usage as usage
import monitor


NOW = 1767225600
STAMP = '2026-01-01T00:00:00Z'


class Usage(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.path = self.root / 'usage.json'

        def start(patcher):
            self.addCleanup(patcher.stop)
            return patcher.start()

        start(patch.dict(os.environ, {'DEEPSEEK_API_KEY':'PRIVATE'}, clear=True))
        start(patch.object(usage, '_cache', {}))
        self.https = start(patch.object(usage.http.client, 'HTTPSConnection'))
        self.conn = self.https.return_value
        self.response = self.conn.getresponse.return_value
        self.response.status = 200
        self.response.read.return_value = json.dumps(dict(is_available=True, balance_infos=[
            dict(currency='CNY',total_balance='7.20',granted_balance='0.12'),
            dict(currency='USD',total_balance='0'),
            dict(currency='USD',total_balance='NaN'),
            dict(currency='USD',total_balance='-1'),
            dict(currency='HIDDEN',total_balance='1',account='PRIVATE')])).encode()
        self.age = 0
        start(patch.object(usage.time,'time',side_effect=lambda: NOW+self.age))
        start(patch.object(usage.time,'monotonic',side_effect=lambda: self.age))

    def write(self, data):
        self.path.write_text(json.dumps(data))
        os.utime(self.path, (NOW, NOW))

    def items(self, *samples):
        result = usage.read(self.root, iter(samples))
        encoded = json.dumps(result,allow_nan=False)
        self.assertNotIn('PRIVATE',encoded)
        self.assertNotIn('HIDDEN',encoded)
        return result['items']

    def test_explicit_slots_preserve_multiple_accounts(self):
        import fs_sync
        self.write(dict(items=[dict(provider='claude',unit='%',slot=slot,remaining=n,
                   account='PRIVATE',asOf=NOW-n) for slot,n in [(1,3),(1,2),(2,4),(True,3),('PRIVATE',3)]]))
        items=self.items()
        self.assertEqual([(x['slot'],x['remaining']) for x in items],[(1,2),(2,4)])
        self.assertTrue(fs_sync.valid_usage(items))
        for bad in (0,33,True,'Private'):
            self.assertFalse(fs_sync.valid_usage([dict(items[0],slot=bad)]))
        self.assertEqual(usage.read(self.root,[],accounts=False)['items'],[])

    def test_latest_log_preserves_window_and_expires(self):
        limits = dict(limit_id='codex', account='PRIVATE', primary=dict(
            used_percent=37.5,window_minutes=300,resets_at=NOW+5,header='PRIVATE'),
            secondary=dict(used_percent=100,window_minutes=10080,resets_at=NOW+10))
        sample = usage.codex_snapshot(limits,STAMP)
        old = usage.codex_snapshot({'primary':{'used_percent':0}}, NOW-1)
        self.assertNotIn('PRIVATE',repr(sample))
        rows = self.items(None, sample, old)
        self.assertEqual(rows,[dict(provider='codex',label='5 小时',source='Codex 日志',
                                    asOf=NOW,unit='%',remaining=62.5,resetAt=NOW+5),
                               dict(provider='codex',label='7 天',source='Codex 日志',
                                    asOf=NOW,unit='%',remaining=0,resetAt=NOW+10)])
        self.age = 5
        self.assertEqual(self.items(sample),rows[1:])
        self.age = 20
        self.assertEqual(self.items(old,sample),[])
        self.https.assert_not_called()

    def test_codex_ingestion_does_not_turn_context_into_quota(self):
        log = monitor.Log(self.root / 'rollout-example.jsonl')
        def append(kind, **payload):
            with log.path.open('a') as stream:
                record = dict(type='event_msg',timestamp=STAMP,payload=dict(type=kind,**payload))
                stream.write(json.dumps(record)+'\n')
            log.update()

        append('session_meta', id='sample')
        append('task_started', turn_id='test')
        context = dict(last_token_usage=dict(total_tokens=20), model_context_window=200)
        append('token_count', info=context)
        self.assertEqual(self.items(log.usage),[])
        append('token_count', info=context, rate_limits=dict(
            primary=dict(used_percent=65, window_minutes=300), login='PRIVATE'))
        append('token_count', info=context, rate_limits=None)
        self.assertEqual(self.items(log.usage)[0]['remaining'],35)
        self.assertEqual(log.current['events'][-1]['context'],20)
        self.assertNotIn('PRIVATE',repr(log.usage))
        self.https.assert_not_called()

    def test_reject_bad_windows_and_files(self):
        for bad in (None, True, -1, 101, '10', [], float('inf'), float('nan')):
            self.assertFalse(usage.codex_snapshot({'primary':{'used_percent':bad}},STAMP))
        self.assertFalse(usage.codex_snapshot({'primary':{'used_percent':10}},'not a timestamp'))
        self.assertFalse(usage.codex_snapshot(dict(limit_id='HIDDEN',primary={'used_percent':1}),STAMP))
        self.write({'items':[dict(provider='claude',unit='%',remaining=n) for n in
                             (True,-1,101,float('inf'),float('nan'),None,'10')]})
        self.assertEqual(self.items(),[])
        for value in (b'{',b'\xff',b'['*9000,b' '*1048577):
            self.path.write_bytes(value)
            self.assertEqual(self.items(),[])
        self.path.unlink()
        self.path.symlink_to(self.root/'missing')
        self.assertEqual(self.items(),[])
        self.https.assert_not_called()

    def test_codexbar_export_and_manual_whitelist(self):
        imported = [dict(provider=p,account='PRIVATE',source='HIDDEN',
                         usage=dict(updatedAt=STAMP,primary=dict(usedPercent=17,
                                    windowMinutes=300,resetsAt='2026-01-01T05:00:00Z')))
                    for p in ('claude','antigravity','gemini','HIDDEN')]
        self.write(imported)
        self.assertEqual([i['provider'] for i in self.items()],['claude','antigravity','gemini'])
        manual = dict(provider='dsh',unit='USD',remaining=10,label='PRIVATE',
                      source='HIDDEN',user='PRIVATE')
        self.write(dict(codexbar=imported,items=[manual, dict(manual,remaining=-1),
                                               dict(manual,resetAt=NOW-200),
                                               dict(manual,unit='HIDDEN')]))
        rows = self.items()
        self.assertEqual(len(rows),4)
        self.assertEqual(rows[0]['resetAt'],NOW+18000)
        self.assertEqual(rows[0]['remaining'],83)
        self.assertEqual(rows[0]['source'],'CodexBar')
        self.assertEqual(rows[1],dict(provider='dsh',label='余额',unit='USD',
                                      asOf=NOW,remaining=10,source='手动'))
        self.write({'items':[dict(manual,provider=p) for p in usage.PROVIDERS]})
        self.assertEqual(tuple(i['provider'] for i in self.items()),usage.PROVIDERS)
        self.https.assert_not_called()

    def test_explicit_opt_in_fixed_destination_no_redirect(self):
        self.write(dict(deepseekBalance=True,apiKey='PRIVATE'))
        self.assertEqual(self.items(),[])
        os.environ['FLOWSCOPE_DEEPSEEK_API_KEY']='PRIVATE'
        self.write(dict(deepseekBalance='true'))
        self.assertEqual(self.items(),[])
        self.https.assert_not_called()
        self.write(dict(deepseekBalance=True,url='http://example.invalid/'))
        self.response.status = 302
        self.assertEqual(self.items(),[])
        self.https.assert_called_once_with('api.deepseek.com', timeout=3)
        self.conn.request.assert_called_once_with('GET','/user/balance',headers={
            'Authorization':'Bearer PRIVATE', 'Accept':'application/json'})
        self.conn.close.assert_called_once()
        self.response.read.assert_not_called()

    def test_balance_cache_backoff_and_credential_change(self):
        self.write(dict(deepseekBalance=True))
        os.environ['FLOWSCOPE_DEEPSEEK_API_KEY']='PRIVATE'
        initial = self.items()
        self.assertEqual([(x['unit'],x['remaining']) for x in initial],[('CNY',7.2),('USD',0)])
        self.assertEqual(self.items(),initial)
        self.assertEqual(self.https.call_count,1)
        self.response.status = 429
        for elapsed, count in [(300,2),(359,2),(360,3),(479,3)]:
            self.age = elapsed
            self.assertEqual(self.items(),initial)
            self.assertEqual(self.https.call_count,count)
        self.age = 901
        self.assertEqual(self.items(),[])
        self.response.status = 200
        os.environ['FLOWSCOPE_DEEPSEEK_API_KEY']='PRIVATE2'
        self.assertEqual(self.items()[0]['asOf'],NOW+901)
        self.age += 301
        self.response.status = 401
        self.assertEqual(self.items(),[])
        self.assertNotIn('PRIVATE',repr(usage._cache))

    def test_network_failure_keeps_local_data(self):
        self.write(dict(deepseekBalance=True,items=[
            dict(provider='cursor',unit='%',remaining=72)]))
        os.environ['FLOWSCOPE_DEEPSEEK_API_KEY']='PRIVATE'
        self.conn.getresponse.side_effect = TimeoutError('PRIVATE')
        self.assertEqual(self.items()[0]['remaining'],72)
        self.conn.close.assert_called_once()
