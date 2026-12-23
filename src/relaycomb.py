"""RelayComb command line. Server and reporter require explicit opt-in."""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fs_sync as sync


def setup(action, args):
    p = argparse.ArgumentParser(prog='relaycomb '+action)
    if action == 'client':
        p.add_argument('mode', choices=[*sync.MODES,'status'])
        p.add_argument('--reader', type=Path, help='Import the reader credential JSON')
        p.add_argument('--host', help='Server name or IP without a URL scheme')
        p.add_argument('--port', type=int, help='Server port (default 443)')
        p.add_argument('--this-device', help='Device ID of this machine on the server')
    else:
        p.add_argument('reporter', type=Path, help='Import reporter-DEVICE.json')
        p.add_argument('--project', action='append', type=Path)
        extras=p.add_mutually_exclusive_group()
        extras.add_argument('--harnesses', action='store_true',help='Also share additional local runtimes and trace spans')
        extras.add_argument('--antigravity', action='store_true',
                            help='Also share imported Antigravity steps, without DSH or other trace spans')
        p.add_argument('--share-operations', action='store_true',help='Share task engineering evidence with authorized readers')
        p.add_argument('--share-usage', action='store_true',help='Share remaining usage and balances with all authorized readers')
        mode=p.add_mutually_exclusive_group()
        mode.add_argument('--summaries', action='store_true',help='Local topic summaries without raw text')
        mode.add_argument('--include-content', action='store_true')
    p.add_argument('--url', help='Override origin for the imported credential')
    opts = p.parse_args(args)
    if action!='client' and opts.antigravity and opts.include_content:
        p.error('--antigravity requires metadata or summary mode')
    if action=='client':
        if opts.host is not None or opts.port is not None:
            if not opts.host or opts.url or opts.mode != 'server':
                p.error('Use client server --host NAME [--port PORT] without --url')
            cfg = json.loads(opts.reader.read_bytes()) if opts.reader else {}
            if not isinstance(cfg,dict) or 'device' in cfg:
                p.error('Expected a reader credential')
            reader, total = sync.verified_reader(opts.host, opts.port if opts.port is not None else 443, cfg.get('token',''))
            sync.write_config('reader',reader)
            sync.write_config('client',{'mode':'server'})
            print('Client: server, devices:',total)
            return 0
        if sync.reporter_here():
            if opts.mode=='status':
                print('server')
                return 0
            if opts.mode in ('local','ssh'):
                p.error('This computer is configured as a reporter. Use server mode.')
            opts.mode='server'
        if opts.mode=='hybrid' and opts.this_device:
            opts.mode='server'
    if action=='client' and opts.mode in ('status','local','ssh'):
        if opts.mode=='status':
            path = sync.config_dir()/'client.json'
            print(sync.load_config('client')['mode'] if path.exists() else 'default (local or SSH)')
        else:
            sync.write_config('client',dict(mode=opts.mode))
            print('Client: '+opts.mode)
        return 0
    name = 'reader' if action=='client' else 'reporter'
    source = getattr(opts, name)
    cfg = json.loads(source.read_bytes()) if source else sync.load_config(name)
    if not isinstance(cfg,dict) or (name=='reader' and 'device' in cfg):
        p.error('Use the correct reader or reporter credential file')
    if opts.url:
        if action == 'client' and not opts.reader and opts.url.rstrip('/') != cfg.get('url'):
            p.error('Provide the reader credential for the new server')
        cfg['url'] = opts.url
    sync.validate(name,cfg)
    if name=='reader':
        client = sync.validate('client',dict(mode=opts.mode,this_device=opts.this_device or ''))
        sync.write_config(name, cfg)
        sync.write_config('client', client)
        print('Client: '+opts.mode+' (restart open viewers)')
    else:
        clean = {k:cfg[k] for k in ('device','url','token')}
        if opts.project:
            clean['projects']=[str(path.resolve()) for path in opts.project]
        clean['include_content']=opts.include_content
        if opts.summaries: clean['summaries']=True
        if opts.harnesses: clean['harnesses']=True
        if opts.antigravity: clean['antigravity']=True
        if opts.share_operations: clean['share_operations']=True
        if opts.share_usage: clean['share_usage']=True
        sync.write_config(name, clean)
        print('Reporter configured. '+('Includes content.' if opts.include_content else 'Local summaries only.' if opts.summaries else 'Metadata only.'))
        if opts.harnesses: print('Includes additional harness sessions and traces.')
        if opts.antigravity: print('Includes imported Antigravity steps only as an additional source.')
        if opts.share_usage:
            print('All readers can see '+('Codex quotas from the selected projects.' if opts.project else 'device-wide quotas and balances for the selected runtime.'))
    return 0


def join(args):
    import getpass
    import time
    parser = argparse.ArgumentParser(prog="relaycomb pair")
    parser.add_argument("--host",required=True)
    parser.add_argument("--port",type=int,default=443)
    opts = parser.parse_args(args)
    destination = sync.endpoint(opts.host,opts.port)
    print("Pair a viewer with",destination)
    code = getpass.getpass("8-digit code: ").strip()
    challenge = sync.pair_request(opts.host,opts.port,"claim",code)
    print("Confirm these digits on the management device:",challenge["check"],flush=True)
    deadline = time.monotonic()+120
    while time.monotonic() < deadline:
        time.sleep(1.8)
        if sync.endpoint(opts.host,opts.port)!=destination:
            raise ValueError("Server address changed. Pair again.")
        issued = sync.pair_request(opts.host,opts.port,"redeem",challenge["ticket"])
        if issued:
            reader,total = sync.verified_reader(opts.host,opts.port,issued["token"])
            sync.write_config("reader",reader)
            sync.write_config("client",{"mode":"server"})
            print("Paired, reporting devices:",total)
            return
    raise ValueError("Pairing expired")


def main(args):
    if not args or args[0] in ('--help','-h'):
        print('relaycomb {server,configure,service,report,client,pair,trace,web,team} ...\n'
              '  server init|add-device|serve    Manage a private sync server and hosted Web UI\n'
              '  server pairing-owner --web-origin URL  Issue an operator credential\n'
              '  server rotate-reader|revoke-device   Revoke access\n'
              '  configure reporter-ID.json     Set up reporting (off until started)\n'
              '  service start|enable --now     Manage a user background job\n'
              '  report [--once]                Run in the foreground\n'
              '  report --index [--limit N] [--cursor KEY]   Inspect local tasks outside the live window\n'
              '  pair --host HOST [--port PORT]    Pair a viewer with a one-time code\n'
              '  client local|server|hybrid|ssh     Select sources for all viewers\n'
              '  evidence --list | --task KEY  Record opt-in delivery and cost evidence\n'
              '  trace RUNTIME -- COMMAND [ARGS]   Record a harness call without its arguments or output\n'
              '  team --project DIR             Open a separate local team workbench (execution off by default)\n'
              '  web                            Open the local Web viewer')
        return 0
    cmd, rest = args[0], args[1:]
    if cmd == 'team':
        import fs_team
        return fs_team.main(rest)
    if cmd == 'evidence':
        import fs_ops
        return fs_ops.main(rest)
    if cmd == 'trace':
        import fs_harness
        return fs_harness.main(rest)
    if cmd == 'pair':return join(rest)
    if cmd in ('client','configure'):
        return setup(cmd,rest)
    if cmd == 'service':
        import fs_service as module
    elif cmd == 'server':
        import fs_server as module
    elif cmd == 'report':
        import fs_reporter as module
    elif cmd == 'web':
        import monitor
        return monitor.run()
    else:
        raise ValueError('Unknown command. Try relaycomb --help')
    return module.main(rest)


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except (OSError, ValueError) as err:
        print('RelayComb:',err,file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(130)
