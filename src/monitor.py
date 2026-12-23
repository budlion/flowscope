"""Local read-only Codex and Claude Code monitor. No third party packages."""
import os, sys, json, time, threading, secrets, re
from datetime import datetime
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    sys.modules.setdefault('monitor',sys.modules[__name__])
import fs_harness

HOME = Path(os.environ.get("CODEX_HOME") or Path.home()/".codex")
def read(raw):
    try:
        # Compact JSONL is UTF-8. Leave BOM, UTF-16/32, indented and text
        # inputs to json.loads' normal encoding detection.
        if isinstance(raw,bytes) and raw.startswith(b'{"'):
            raw=raw.decode('utf-8','surrogatepass')
        return json.loads(raw)
    except (ValueError, UnicodeError): return {}

def body(p):
    return "\n".join(x.get("text","") for x in p.get("content",[]) if isinstance(x,dict)).strip()

_CREDENTIAL = re.compile(r'(?i)(bearer\s+|sk-|ghp_|(?:token|password|api_key)\s*[:=]\s*)[\w./+=-]{6,}')
def clip(s):
    if s.startswith('gAAAAA'):return '正文已加密'
    # Every credential prefix contains punctuation or whitespace. Skip
    # regex replacement for plain tool names without retaining input text.
    if s.isalnum():return s[:1600]
    return _CREDENTIAL.sub(r'\1••••',s)[:1600]


# Record evidence of a CLI request separately from a tool response. These
# allowlisted labels are the only parts of an invocation sent to the graph.
CLI_NAMES = fs_harness.NAMES
_CLI_BIN = {k:k for k in CLI_NAMES if k not in ('custom','cursor','windsurf')}
_CLI_BIN.update({'claude-code':'claude','agy':'antigravity','antigravity-cli':'antigravity',
    'cursor-agent':'cursor','cursor-cli':'cursor','windsurf-cli':'windsurf',
    'github-copilot':'copilot','kimi-cli':'kimi','qwen-code':'qwen'})
_CLI_PACKAGES = {'@anthropic-ai/claude-code':'claude', '@openai/codex':'codex',
    '@google/gemini-cli':'gemini','@github/copilot':'copilot','opencode-ai':'opencode',
    '@deepseek-ai/dsh':'dsh',
    '@qwen-code/qwen-code':'qwen','@mariozechner/pi-coding-agent':'pi'}
_SHELL_TOOLS = {'exec_command', 'shell', 'shell_command', 'exec', 'Bash', 'bash', 'run_command'}
_SESSION = re.compile(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}')


def cli_path(parent, call, index):
    return f"{parent}/@cli-{call['tool']}-{index}"


def session_options(tool, args):
    """Read only literal options. Don't search prompts for a session reference."""
    refs = []
    structured = False
    if tool == 'codex' and args[:1] in (['exec'], ['e']):
        args = args[1:]
    elif tool == 'dsh' and args[:1] == ['run']:
        args = args[1:]
    flags = {
        'codex': {'resume': 'resume'},
        'claude': {'--session-id': 'new', '--resume': 'resume', '-r': 'resume'},
        'dsh': {'--session-id': 'resume', '--resume': 'resume'},
        'antigravity': {'--conversation-id': 'resume', '--conversation': 'resume', '--resume': 'resume'},
    }.get(tool, {})
    options = iter(args)
    prompt = False
    for arg in options:
        flag, sep, value = arg.partition('=')
        if flag in flags:
            refs.append((value if sep else next(options, ''), flags[flag]))
        elif flag == '--output-format':
            structured = (value if sep else next(options, '')) in ('json','stream-json')
        elif arg == '--json':
            structured = True
        elif arg in ('--system-prompt','--append-system-prompt','--model','--profile',
                     '--input-format','--permission-mode','--settings','--effort','--tools','--add-dir',
                     '--allowedTools','--allowed-tools','--disallowedTools','--disallowed-tools'):
            next(options, None)
        elif arg in ('--mode','--print-timeout') and tool == 'antigravity':
            # Each takes one value. Later literal options remain readable.
            next(options, None)
        elif arg in ('-p','--prompt') and tool in ('antigravity','dsh'):
            next(options, None)
        elif arg in ('-p','--print') and tool=='claude':
            prompt=True
        elif prompt and not arg.startswith('-'):
            # A quoted prompt is one token. Options can follow it.
            prompt=False
        elif arg == '--' or not arg.startswith('-'):
            break
    if len(refs)>1:
        return '', '', False, 'conflict'
    session,mode = refs[0] if refs else ('','')
    if not _SESSION.fullmatch(session):
        session = mode = ''
    return session,mode,structured,''


def block_link(call, reason):
    call.update(session='', mode='', structured=False, blocked=reason)


def cli_invocation(command, depth=0):
    """Read a simple command, never evaluate shell syntax or scan arbitrary prose."""
    if depth > 2:
        return None
    if isinstance(command, str):
        if (len(command) > 65536 or ('relaycomb' not in command and not any(x in command for x in _CLI_BIN))
                or '\n' in command.strip() or '\x00' in command):
            return None
        import shlex
        try:
            lexer = shlex.shlex(command, posix=True, punctuation_chars=';&|<>')
            lexer.whitespace_split = True
            argv = list(lexer)
        except ValueError:
            return None
    elif isinstance(command, list) and len(command) <= 1024 and all(isinstance(x,str) for x in command):
        argv = command
    else:
        return None
    detached = False
    i = 0
    while i < len(argv):
        token = argv[i]
        exe = token.rsplit('/', 1)[-1].removesuffix('.exe')
        i += 1
        if exe in ('env', 'command', 'exec', 'time', 'nohup') or re.match(r'^[A-Za-z_]\w*=', token):
            continue
        if exe == 'cd' and argv[i+1:i+2] == ['&&']:
            detached = True
            i += 2
            continue
        if exe == 'timeout' and i < len(argv) and re.fullmatch(r'\d+[smhd]?', argv[i]):
            i += 1
            continue
        if exe in ('bash','zsh','sh','dash','fish') and argv[i:i+1] in (['-c'],['-lc'],['-ic']):
            inner = cli_invocation(argv[i+1], depth+1) if len(argv)==i+2 else None
            if inner and detached:
                block_link(inner, 'directory')
            return inner
        if exe=='relaycomb' and argv[i:i+1]==['trace']:
            wrapper=argv[i+1:i+3]
            if len(wrapper)!=2 or wrapper[0] not in CLI_NAMES or wrapper[1]!='--' or len(argv)<=i+3:
                return None
            return dict(tool=wrapper[0],session='',mode='',state='已请求',end='',blocked='no-id')
        if exe in ('npx','bunx'):
            if argv[i:i+1] in (['-y'],['--yes']):
                i += 1
            if i >= len(argv):
                return None
            package = argv[i]
            if '@' in package[1:]:
                package = package.rsplit('@', 1)[0]
            exe = _CLI_PACKAGES.get(package,package)
            i += 1
        tool = _CLI_BIN.get(exe)
        break
    else:
        return None
    args = argv[i:]
    # A common Antigravity invocation writes its stream to a private file.
    # Discard the redirect and destination before examining any flags.
    if isinstance(command,str) and len(args)>=3 and args[-2] in ('>','>>') and not re.fullmatch(r'[;&|<>]+',args[-1]):
        args=args[:-2]
    if not tool or not args or any(x in ('--help','--version','-h','-v','-V') or re.fullmatch(r'[;&|<>]+',x) for x in args):
        return None
    if tool in ('opencode','goose','droid','hermes','openclaw'):
        if args[0] not in ('exec','run','chat','agent','-p','--prompt','--print'):return None
    elif tool == 'dsh':
        if args[0].partition('=')[0] not in ('run','-p','--prompt','--profile','--resume','--session-id','--json','--output-format'):
            return None
    elif tool == 'codex':
        if args[0] not in ('exec','e','review','resume'):
            return None
    else:
        if args[0] in ('help','version','config','mcp','auth','login','doctor','update','plugin','plugins','install','status'):
            return None
    session,mode,structured,reason = session_options(tool,args)
    call = dict(tool=tool, session=session, mode=mode, state='已请求', end='',
                structured=structured, blocked=reason)
    if detached or any(x.partition('=')[0] in ('-C','--cd','--cwd','--worktree','-w') for x in args):
        block_link(call, 'directory')
    if '--fork-session' in args:
        block_link(call, 'conflict')
    return call


# Read the literal command object, never execute a transcript or resolve
# variables. Reject spreads, duplicate fields and interpolation.
_JS_STRING = re.compile(r"""("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60)""")
_JS_FIELD = re.compile(r"""(["']?)(\w+)\1\s*:\s*""")
_JS_ATOM = re.compile(r"(?:\d+|true|false|null)\b")
_JS_SEPARATOR = re.compile(r"\s*(?:,\s*)?}\s*\)|\s*,\s*")
_JS_DIRECTORY = re.compile(r"""(?:load\(["'][\w-]+["']\)|[a-zA-Z_]\w*)""")


def bridge_string(token):
    if token.startswith('"'):
        return read(token)
    if token.startswith('\x60') and '$'+'{' in token:
        return None
    return token[1:-1].replace(r"\n","\n").replace("\\"+token[0],token[0])


def bridge_object(raw, pos, ends=None):
    fields={}
    for _ in range(32):
        field=_JS_FIELD.match(raw,pos)
        if not field or field[2] in fields:return None
        value=_JS_STRING.match(raw,field.end()) or _JS_ATOM.match(raw,field.end())
        if not value and field[2] in ('workdir','cwd','working_directory'):
            # Preserve the invocation, but never link across an unverified cwd.
            value=_JS_DIRECTORY.match(raw,field.end())
        if not value:return None
        fields[field[2]]=value[0]
        sep=_JS_SEPARATOR.match(raw,value.end())
        if not sep:return None
        if sep[0].endswith(')'):
            if ends is not None:ends.append(sep.end())
            return fields
        pos=sep.end()
    return None


def exec_args(fields):
    token=fields.get('cmd','')
    if not _JS_STRING.fullmatch(token):return None
    cmd=bridge_string(token)
    if not isinstance(cmd,str):return None
    args={'cmd':cmd}
    for key in ('workdir','cwd','working_directory'):
        if key in fields:
            value=fields[key]
            args[key]=bridge_string(value) if _JS_STRING.fullmatch(value) else ''
            if not isinstance(args[key],str):return None
    return args


# One static parallel form. The whole script must be this expression.
BUNDLE = 'Promise.all'
_JS_BUNDLE = re.compile(r"text\(\s*await\s+Promise\.all\(\s*\[\s*")
_JS_BUNDLE_ITEM = re.compile(r"tools\.exec_command\(\{\s*")
_JS_BUNDLE_NEXT = re.compile(r"\s*,\s*")
_JS_BUNDLE_END = re.compile(r"\s*\]\s*\)\s*\)\s*;?")


def bridge_bundle(raw):
    """Read 2 to 8 literal exec_command objects in written order. Variables,
    interpolation, nested expressions and any other code reject the script.
    """
    head=_JS_BUNDLE.match(raw)
    if not head:return None
    pos=head.end()
    items=[]
    while len(items)<8:
        item=_JS_BUNDLE_ITEM.match(raw,pos)
        ends=[]
        fields=bridge_object(raw,item.end(),ends) if item else None
        if not fields:return None
        for value in fields.values():
            if not (_JS_STRING.fullmatch(value) or _JS_ATOM.fullmatch(value)):return None
            if value.startswith('\x60') and '$'+'{' in value:return None
        args=exec_args(fields)
        if not args:return None
        items.append(args)
        pos=ends[0]
        more=_JS_BUNDLE_NEXT.match(raw,pos)
        if not more:break
        pos=more.end()
    if len(items)<2 or not _JS_BUNDLE_END.fullmatch(raw,pos):return None
    return BUNDLE,items


def bridge_command(raw):
    """Recognize literal Codex exec wrappers without evaluating JS or shell."""
    if not isinstance(raw,str) or len(raw)>262144:return None
    raw=raw.strip()
    if raw.startswith('//'):
        header, _, raw=raw.partition('\n')
        if not re.fullmatch(r'//\s*@exec(?:\s*:\s*\{.*\})?\s*',header):return None
        raw=raw.lstrip()
    poll=re.fullmatch(r"""await\s+eval\(load\(["'](?:poll|tippoll)["']\)\)\((\d+)(?:,\s*\d+){0,2}\);?""",raw)
    if poll:return 'write_stdin',{'session_id':poll[1]}
    # A worker may be polled after printing local diagnostics. Accept only
    # constant lookup keys followed by a single literal poll whose result
    # is last. Never load saved values or infer a session from printed text.
    diagnostic=re.match(r"""(?:text\(load\(["'][a-zA-Z0-9_-]{1,64}["']\)\)\s*;\s*){1,8}text\(await\s+tools\.write_stdin\(\{\s*""",raw)
    if diagnostic:
        ends=[]
        fields=bridge_object(raw,diagnostic.end(),ends)
        sid=fields.get('session_id','') if fields else ''
        if sid.isdigit() and re.fullmatch(r'\s*\)\s*;?',raw[ends[0]:]):
            return 'write_stdin',{'session_id':sid}
        return None
    if _JS_BUNDLE.match(raw):
        return bridge_bundle(raw)
    direct=re.match(r"""(?:(?:const|let|var)\s+\w+\s*=\s*)?(?:text\(\s*)?await\s+tools\.(exec_command|write_stdin)\(\{\s*""",raw)
    if direct:
        ends=[]
        fields=bridge_object(raw,direct.end(),ends)
        if not fields:return None
        if direct[1]=='write_stdin':
            sid=fields.get('session_id','')
            if not sid.isdigit():return None
            args={'session_id':sid}
            # A saved shell result can be printed as a compact tuple while the
            # preview is printed separately. Only trust the literal projection
            # of this exact job, never an array found inside the preview.
            bound=re.match(r'(?:const|let|var)\s+([a-zA-Z_]\w{0,63})\s*=',raw)
            if bound:
                var=re.escape(bound[1])
                preview=rf'{var}\.output\.slice\(\s*\d+\s*,\s*\d+\s*\)'
                tail=(rf'\s*;\s*(?:store\(["\x27][\w-]+["\x27]\s*,\s*{var}\)\s*;\s*)?'
                      rf'text\(\[\s*{var}\.exit_code\s*,\s*{var}\.session_id\s*,\s*{var}\.output\.length'
                      rf'(?:\s*,\s*{preview})?\s*\]\)\s*(?:;\s*text\({preview}\))?;?')
                if re.fullmatch(tail,raw[ends[0]:]):
                    args['_compact']=True
            return 'write_stdin',args
        args=exec_args(fields)
        return ('exec_command',args) if args else None
    runner=re.match(r"""await\s+eval\(load\(["'](?:q|t|runh)["']\)\)\(\s*""",raw)
    store=re.match(r"""store\(["']([a-zA-Z0-9_-]{1,64})["'],\s*""",raw)
    head=runner or store
    if not head:return None
    quoted=_JS_STRING.match(raw,head.end())
    if not quoted:return None
    tail=raw[quoted.end():].lstrip()
    if store:
        run=re.match(r"""\);?\s*await\s+eval\(load\(["'](?:q|t|runh)["']\)\)\(load\(["']([a-zA-Z0-9_-]+)["']\)\s*[,)]""",tail)
        if not run or run[1]!=store[1]:return None
    elif not tail.startswith((',',')')):return None
    token=quoted[1]
    if token.startswith('\x60'):
        token=re.sub(r"""\$\{load\(["'][\w-]+["']\)\}""",'WORKDIR',token)
    cmd=bridge_string(token)
    if not isinstance(cmd,str):return None
    args={'cmd':cmd}
    if re.search(r'\b(?:workdir|cwd|working_directory)\b',tail):
        args['workdir']=''
    return 'exec_command',args


def shell_step(command):
    """One request surrounded only by simple setup and size checks."""
    if not isinstance(command,str) or '\n' not in command or len(command)>65536:return None
    lines=[s.strip() for s in command.strip().splitlines() if s.strip()]
    if not lines or len(lines)>24:return None
    result=None
    for line in lines:
        if not result and re.fullmatch(r'(?:set -[euo]+(?: pipefail)?|(?:cd|mkdir -p) [\w./-]+)',line):continue
        if result and re.fullmatch(r'(?:head|wc) -c(?: \d+)? [\w./-]+',line):continue
        if result or any(c in line for c in ('<<','\x00','\x60','$(')):return None
        result=cli_invocation(line)
        if not result:return None
    if result:block_link(result,'directory')
    return result


def unique_record(pairs):
    item=dict(pairs)
    if len(item)!=len(pairs):raise ValueError
    return item


def bridge_result(result, compact=None):
    if not isinstance(result,list) or not result or len(result)>64:return result
    parts=[v.get('text','') for v in result if isinstance(v,dict) and isinstance(v.get('text',''),str)]
    if not parts or not parts[0].startswith(('Wall time:', 'Script completed\nWall time ')):
        return {'status':'running'}
    joined=parts[0].partition('\nOutput:\n')[2]
    rest=([joined] if joined.strip() else [])+parts[1:]
    pending={'status':'running'}
    if not rest:return pending
    if compact is not None:
        values=read(rest[0]) if len(rest[0])<65536 else None
        if (not isinstance(values,list) or len(values) not in (3,4)
                or type(values[2]) is not int or values[2]<0
                or len(values)==4 and not isinstance(values[3],str)):
            return pending
        code,job=values[:2]
        if code is None and type(job) is int and str(job)==compact:return dict(session_id=job)
        if job is None and type(code) is int:return dict(exit_code=code)
        return pending
    raw=rest[-1].strip()
    meta={}
    if raw.startswith('{'):
        if len(raw)>262144:return pending
        try:
            meta=json.loads(raw,object_pairs_hook=unique_record)
        except (ValueError,RecursionError):
            return pending
    if 'wall_time_seconds' in meta:
        return meta if bundle_record(meta) else pending
    if len(meta)==1:
        for key in ('id','session','session_id'):
            if type(meta.get(key)) is int:
                return dict(session_id=meta[key],stdout=parts[1] if len(parts)>2 else '')
    if isinstance(meta,dict) and len(meta)==1 and type(meta.get('exit')) is int:
        return dict(exit_code=meta['exit'],stdout=parts[1] if len(parts)>2 else '')
    if 'exit_code' in meta or 'session_id' in meta or joined.strip():return pending
    return dict(stdout=rest[0])


def output_session(call, stdout):
    """Use the leading protocol record only, never a command's prose or the
    shell runner's numeric session_id. Retain just a validated ID locally.
    """
    if not call.get('structured') or not isinstance(stdout,str):
        return
    line = stdout[:65537].lstrip().partition('\n')[0]
    if not line.startswith('{') or len(line)>65536:
        return
    try:
        item = json.loads(line,object_pairs_hook=unique_record)
    except (RecursionError,ValueError):
        return
    if not isinstance(item,dict):
        return
    tool,kind = call['tool'],item.get('type')
    if tool=='codex' and kind=='thread.started':
        ref = item.get('thread_id')
    elif tool=='claude' and (kind=='result' or (kind=='system' and item.get('subtype')=='init')):
        ref = item.get('session_id')
    elif tool=='antigravity' and item.get('event')=='init' and isinstance(item.get('init'),dict):
        ref = item.get('conversation_id')
    elif (tool=='antigravity' and item.get('status') in ('SUCCESS','ERROR','CANCELLED')
          and isinstance(item.get('response'),str) and 'event' not in item):
        ref = item.get('conversation_id')
    elif tool=='dsh' and kind=='session':
        ref = item.get('id')
    else:
        return
    if not isinstance(ref,str) or not _SESSION.fullmatch(ref):
        return
    if call['session'] and ref!=call['session']:
        block_link(call,'conflict')
    elif not call['session']:
        call.update(session=ref,mode='output')


def block_pair(pair, reason):
    # A static bundle keeps its ordered requests as a list under one tool call.
    for call in (pair[1] if isinstance(pair[1],list) else (pair[1],)) if pair else ():
        block_link(call,reason)


def remember_call(log, call_id, pair):
    old=log.cli_pending.get(call_id)
    if call_id in log.cli_pending:
        # Reused IDs cannot identify which outstanding command a reply belongs to.
        block_pair(old,'conflict')
        block_pair(pair,'conflict')
        log.cli_pending[call_id]=None
    else:
        log.cli_pending[call_id]=pair


def pending_process(log, call_id, process):
    track_process(log,process,log.cli_pending.pop(call_id))


def track_process(log, process, pair):
    if process in log.cli_sessions:
        # Concurrent shells with the same process number cannot be polled safely.
        previous=log.cli_sessions[process]
        if previous:block_link(previous[1],'conflict')
        block_link(pair[1],'conflict')
        pair=None
    log.cli_sessions[process]=pair


def cli_request(log, turn, name, raw, call_id, stamp):
    if name.startswith('functions.'):
        name = name[10:]
    if name == 'write_stdin':
        if not log.cli_sessions:
            return None
    elif name not in _SHELL_TOOLS:
        return None
    elif name!='exec' and isinstance(raw,str) and (len(raw)>262144 or ('relaycomb' not in raw and not any(x in raw for x in _CLI_BIN))):
        return None
    if name=='exec' and isinstance(raw,str):
        wrapped=bridge_command(raw)
        if wrapped:name,raw=wrapped
        if name==BUNDLE:
            # All or nothing. An unknown member would shift every position.
            calls=[cli_start(log,turn,item,stamp) for item in raw]
            if not all(calls):return None
            turn.setdefault('cli', []).extend(calls)
            if isinstance(call_id,str) and call_id:
                remember_call(log,call_id,(turn,calls))
            return ' + '.join(dict.fromkeys(CLI_NAMES[call['tool']] for call in calls))
    args = raw
    if isinstance(raw, str) and raw.lstrip().startswith(('{','[')):
        args = read(raw)
    if name == 'write_stdin':
        if isinstance(args,dict) and isinstance(call_id,str) and call_id:
            pending = log.cli_sessions.pop(str(args.get('session_id')),None)
            if pending:
                if args.get('_compact') is True:
                    pending[1]['compact_poll']=str(args['session_id'])
                remember_call(log,call_id,pending)
        return None
    call = cli_start(log,turn,args,stamp)
    if call:
        turn.setdefault('cli', []).append(call)
        if isinstance(call_id,str) and call_id:
            remember_call(log,call_id,(turn,call))
        return CLI_NAMES[call['tool']]
    return None


def cli_start(log, turn, args, stamp):
    command = (args.get('cmd') or args.get('command')) if isinstance(args,dict) else args
    call = cli_invocation(command) or shell_step(command)
    if not call or not stamp:
        return None
    if call['session'] or call.get('structured'):
        # A native subagent may have a different cwd from the root, and
        # Claude can change cwd between messages. Freeze the actual caller.
        call['caller_cwd'] = getattr(log,'cwd',turn.get('cwd',''))
    if 'caller_cwd' in call and isinstance(args,dict):
        cwd = call['caller_cwd']
        for key in ('workdir','cwd','working_directory'):
            folder = args.get(key)
            if folder is not None and (not isinstance(folder,str) or not os.path.isabs(folder)
                                       or not isinstance(cwd,str) or not cwd
                                       or os.path.normpath(folder)!=os.path.normpath(cwd)):
                block_link(call,'directory')
    call['start'] = stamp
    return call


def bundle_record(item):
    """A complete runner record names exactly one of a shell job or an exit."""
    if (not isinstance(item,dict) or 'wall_time_seconds' not in item
            or not isinstance(item.get('output'),str)):
        return None
    code,process = item.get('exit_code'),item.get('session_id')
    if type(code) is int and process is None:
        return None,code
    if type(process) is int and process>=0 and code is None:
        return str(process),None
    return None


def bundle_result(log, call_id, stamp, result, failed):
    """Pair one ordered array with the ordered requests. Otherwise no request
    returns and none may link. Never pair by content.
    """
    turn,calls = log.cli_pending[call_id]
    end = instant(stamp)
    for call in calls:
        start = instant(call['start'])
        if start is not None and end is not None:
            if end<start:return
        elif stamp < call['start']:return
    parts = None
    if isinstance(result,list) and result and len(result)<=64:
        parts = [v.get('text') if isinstance(v,dict) else None for v in result]
        if not isinstance(parts[0],str) or not parts[0].startswith(('Wall time:', 'Script completed\nWall time ')):
            return
    del log.cli_pending[call_id]
    records = []
    if not failed and parts and len(parts)==2 and isinstance(parts[1],str) and len(parts[1])<262144:
        try:
            items = json.loads(parts[1],object_pairs_hook=unique_record)
        except (RecursionError,ValueError):
            items = None
        if isinstance(items,list) and len(items)==len(calls):
            records = [bundle_record(item) for item in items]
    if not records or not all(records):
        block_pair((turn,calls),'conflict')
        return
    for call,(process,code),item in zip(calls,records,items):
        output_session(call,item['output'])
        if process is not None:
            track_process(log,process,(turn,call))
        else:
            call.update(end=stamp,state='中断' if code in (130,-2) else '失败' if code else '已返回')
            turn['last'] = max(turn['last'],stamp)


def cli_result(log, call_id, stamp, result, failed=False, *, stdout=None):
    if not isinstance(call_id,str):return
    pair = log.cli_pending.get(call_id)
    if not pair or not stamp:
        return
    if isinstance(pair[1],list):
        return bundle_result(log,call_id,stamp,result,failed)
    start,end=instant(pair[1]['start']),instant(stamp)
    if start is not None and end is not None:
        if end<start:return
    elif stamp < pair[1]['start']:return
    cancelled=False
    result=bridge_result(result,pair[1].pop('compact_poll',None))
    if isinstance(result, str):
        header = result[:1024].partition('Output:')[0]
        if stdout is None:
            marker=re.search(r'(?m)^Output:',result[:1024])
            stdout=result[marker.end():marker.end()+65537] if marker else result
        running = re.search(r'(?m)^Process running with session ID (\d+)',header)
        exited = re.search(r'(?m)^Process exited with code (-?\d+)',header)
        if running and not failed:
            output_session(pair[1],stdout)
            pending_process(log,call_id,running[1])
            return
        if exited:
            cancelled=exited[1] in ('130','-2')
            failed |= int(exited[1]) != 0
        elif result.startswith('{') and len(result) < 65536:
            result = read(result)
            if (pair[1].get('structured') and isinstance(result,dict)
                    and ('type' in result or 'event' in result)):
                # Protocol fields belong to the CLI, not its shell runner.
                result = {}
    if isinstance(result,dict):
        stdout=result.get('stdout') or result.get('output') or result.get('aggregated_output') or stdout
        meta = result.get('metadata')
        if not isinstance(meta,dict):
            meta = result
        code = meta.get('exit_code')
        cancelled=bool(result.get('interrupted')) or code in (130,-2,'130','-2') or result.get('status') in ('cancelled','canceled','interrupted')
        failed |= cancelled or (code not in (None,0,'0') or bool(result.get('is_error') or result.get('interrupted'))
                   or result.get('status') in ('failed','error','killed','stopped'))
        if not failed and code is None:
            if isinstance(result.get('session_id'),(int,str)) and str(result['session_id']).isdigit():
                output_session(pair[1],stdout)
                pending_process(log,call_id,str(result['session_id']))
                return
            if result.get('isAsync') or result.get('backgroundTaskId') or result.get('status') in ('async_launched','running'):
                return
    turn,call = log.cli_pending.pop(call_id)
    output_session(call,stdout)
    call.update(end=stamp,state='中断' if cancelled else '失败' if failed else '已返回')
    turn['last'] = max(turn['last'],stamp)


def cli_detail(parent, turn, nodes, events):
    for i,call in enumerate(turn.get('cli',()), 1):
        path = cli_path(parent,call,i)
        label = CLI_NAMES[call['tool']]
        nodes.append(dict(path=path,nick=label,role='cli:'+call['tool'],model='',tools=0,
                          trace=call.get('trace','no-id'),
                          start=call['start'],last=call['end'] or call['start'],state=call['state']))
        events.append(dict(src=parent,dst=path,time=call['start'],kind='调用',text=label))
        if call['end']:
            kind = {'失败':'调用失败','中断':'调用中断'}.get(call['state'],'返回')
            events.append(dict(src=path,dst=parent,time=call['end'],kind=kind,text=label))


def response_ids(text):
    """Only extract the private call key, never the submitted answers."""
    payload = text.partition('<send_user_message_question_reply>')[2].partition('</send_user_message_question_reply>')[0]
    items = read(payload)
    result = set()
    for item in items if isinstance(items, list) else ():
        if not isinstance(item, dict): continue
        key = item.get('questionItemId')
        parts = read(key) if isinstance(key, str) else key
        if isinstance(parts, list) and len(parts)>1 and isinstance(parts[1], str):
            result.add(parts[1])
        elif isinstance(key, str) and key:
            result.add(key)
    return result


def issue_paths(nodes, events=()):
    # Old reporters only sent confirmation events. Resolve one at a time.
    pending, signals = {}, {}
    for e in events:
        path, kind = e['src'], e['kind']
        if kind=='等待确认':pending[path]=pending.get(path,0)+1
        elif kind=='已确认':pending[path]=max(0,pending.get(path,0)-1)
        elif kind in ('失败','中断','完成'):pending.pop(path,None)
    for node in nodes:
        path, state = node['path'], node['state']
        if state=='运行中' and pending.get(path):state='等待确认'
        if state in ('失败','中断','等待确认'):
            signals.setdefault(state,[]).append(path)
    return signals


def index_issues(row, detail):
    signals=issue_paths(detail['nodes'],detail.get('events',()))
    if signals:row['signals']=signals


def turn_state(turn):
    return '等待确认' if turn['state']=='运行中' and turn.get('pending_input') else turn['state']


def status_nodes(group):
    for f, turn in group:
        yield dict(path=f.pathName,state=turn_state(turn))
        for i,call in enumerate(turn.get('cli',()),1):
            yield dict(path=cli_path(f.pathName,call,i),state=call['state'])


class Log:
    def __init__(self,path):
        self.path=path
        self.pos=0
        self.skip=False
        self.turns={}
        self.current=None
        self.id=''
        self.model=''
        self.cli_pending = {}
        self.cli_sessions = {}
        self.usage = None
    def update(self):
        st=self.path.stat()
        reset=st.st_size<self.pos or getattr(self,'inode',st.st_ino)!=st.st_ino
        if reset:self.__init__(self.path)
        self.inode=st.st_ino
        if self.skip or self.pos==st.st_size: return reset
        old=self.pos
        with self.path.open('rb') as f:
            f.seek(self.pos)
            for line in f:
                if not line.endswith(b'\n'): break
                self.pos+=len(line)
                if self.id:
                    # The cold scan visits every line, including discarded tool output.
                    # Slice each prefix once rather than allocating two generators per line.
                    if len(line)>8000000:continue
                    head=line[:160]
                    if not (b'"response_item"' in head or b'"event_msg"' in head or b'"turn_context"' in head):
                        continue
                    head=line[:185]
                    if b'"reasoning"' in head or b'"item_completed"' in head:
                        continue
                    if b'"function_call_output"' in head or b'"custom_tool_call_output"' in head:
                        sync = (self.current or {}).get('sync_input', ())
                        if not self.cli_pending and not sync:
                            continue
                        # Avoid parsing unrelated command output, including while
                        # another tool has an outstanding CLI call.
                        m = re.search(rb'"call_id"\s*:\s*"([a-zA-Z0-9_-]+)"', line[:512])
                        if m and m[1].decode('ascii') not in self.cli_pending and m[1].decode('ascii') not in sync:
                            continue
                try: self.accept(read(line))
                except (ValueError,AttributeError,TypeError,KeyError,IndexError): continue
                if self.skip: break
        return reset or old!=self.pos
    def accept(self,d):
        p=d.get('payload',{})
        t=p.get('type',d.get('type'))
        stamp=d.get('timestamp','')
        if t=='session_meta':
            if self.id:return
            source=p.get('source')
            sub=source.get('subagent',{}) if isinstance(source,dict) else {}
            sp=sub.get('thread_spawn',{})
            self.skip=bool(sub and not sp)
            self.parent=sp.get('parent_thread_id') or ''
            self.inferred=bool(self.parent and not sp.get("agent_path"))
            self.pathName=sp.get('agent_path') or ('/root/'+p['id'][:12] if self.parent else '/root')
            self.nick=sp.get('agent_nickname') or ''
            self.role=clip(str(sp.get('agent_role') or sp.get('agent_type') or p.get('agent_role') or ''))[:60]
            self.cwd=p.get('cwd','')
            self.id=p['id']
            return
        if not self.id:return
        if t in ('function_call_output','custom_tool_call_output','exec_command_end'):
            request = p.get('call_id')
            if self.current and request in self.current.get('sync_input', ()):
                self.current['sync_input'].discard(request)
                if request in self.current.get('pending_input', ()):
                    self.current['pending_input'].remove(request)
                    self.current['last']=stamp
                    self.current['events'].append(dict(time=stamp,kind='已确认',src=self.pathName,dst='',text='已确认'))
                return
            cli_result(self,p.get('call_id'),stamp,p.get('output') if t!='exec_command_end' else p,
                       bool(p.get('is_error')))
            return
        if t=='task_started':
            key=p.get('root_turn_id') or p.get('turn_id') or stamp
            self.current=self.turns.setdefault(key,dict(start=stamp,title='',events=[],key=key))
            self.current.update(state='运行中',last=stamp)
        if t=='token_count' and p.get('rate_limits'):
            import fs_usage
            self.usage=fs_usage.codex_snapshot(p['rate_limits'],stamp) or self.usage
        a=self.current
        if not a:return
        kind=''; msg=''; dest=''; src=self.pathName
        if t=='token_count':
            info=p.get('info') or {}
            last=info.get('last_token_usage') or {}
            if a['events'] and last.get('total_tokens'):
                a['events'][-1]['context']=last['total_tokens']
                a['events'][-1]['limit']=info.get('model_context_window') or 0
        if t=='turn_context': a['model']=p.get('model','')
        if t=='message' and p.get('role')=='user' and not a['title']:
            s=body(p).split('# My request for Codex:')[-1].strip()
            if not s.startswith(('<','# AGENTS.md','[Request interrupted')): a['title']=clip(' '.join(s.split()))[:130]
        if t=='agent_message' and p.get('author') and p.get('recipient'):
            s=body(p)
            src=p['author'];dest=p['recipient']
            kind='派工' if 'NEW_TASK' in s[:50] else '回传' if 'FINAL_ANSWER' in s[:50] else '消息'
            msg=s.split('Payload:',1)[-1].strip() or ('正文已加密 · 仅显示通信记录' if any(x.get('type')=='encrypted_content' for x in p.get('content',[])) else '日志无正文')
        elif t in ('custom_tool_call','function_call'):
            kind='工具';msg=p.get('name','')
            request_name=msg.removeprefix('functions.')
            if request_name in ('request_user_input','request_user_input_async'):
                kind='等待确认'
                if request_name=='request_user_input' and p.get('call_id'):
                    a.setdefault('sync_input',set()).add(p['call_id'])
            raw=p.get('input') or p.get('arguments') or ''
            target=cli_request(self,a,msg,raw,p.get('call_id'),stamp)
            if target:
                msg=target
            elif msg in ('exec','exec_command','apply_patch','js') and isinstance(raw,str):
                match=re.search(r'(?:^|[ /"\n])([A-Za-z0-9_.-]+[.](?:swift|ts|tsx|js|py|json|md|sh|html|css|cpp|rs|kt|m4a|wav))(?=\W|$)',raw)
                if match:msg+='  '+match.group(1)
            if msg in ('spawn_agent','send_message','followup_task','wait_agent','interrupt_agent'):
                args=read(p.get('arguments','{}'))
                msg+='  '+str(args.get('target') or args.get('task_name') or '')
        elif t in ('approval_requested','approval_resolved','user_input_received'):
            kind='等待确认' if t=='approval_requested' else '已确认'
            msg=kind
        elif t=='message' and p.get('role')=='user' and a.get('pending_input') and '<send_user_message_question_reply>' in body(p):
            kind='已确认';msg=kind
        elif t=='message' and p.get('role')=='assistant' and body(p):
            kind='进展';msg=body(p)
        elif t in ('task_complete','turn_aborted','task_failed'):
            a.pop('pending_input',None)
            a.pop('sync_input',None)
            kind=a['state']={'task_complete':'完成','turn_aborted':'中断','task_failed':'失败'}[t]
            msg=kind
        elif t=='task_started':kind='启动';msg='开始执行'
        if kind:
            if kind in ('等待确认','已确认'):
                pending=a.setdefault('pending_input',set())
                request=p.get('call_id') or p.get('request_id') or p.get('approval_id') or p.get('id')
                if kind=='等待确认':
                    request=request or ('anonymous',len(a['events']))
                    if request in pending:return
                    pending.add(request)
                else:
                    ids=response_ids(body(p)) if t=='message' else {request} if request else set()
                    if not ids and len(pending)==1:ids=set(pending)
                    resolved=pending.intersection(ids)
                    if not resolved:return
                    pending.difference_update(resolved)
                    for _ in range(len(resolved)-1):
                        a['events'].append(dict(time=stamp,kind=kind,src=src,dst=dest,text=kind))
            a['last']=stamp
            a['events'].append(dict(time=stamp,kind=kind,src=src,dst=dest,text=clip(msg)))

CLAUDE_HOME = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home()/".claude")
RUNTIME = os.environ.get("RELAYCOMB_RUNTIME", "all").lower()


def claude_field(value):
    return ' '.join(clip(value).split()) if isinstance(value,str) else ''


def claude_label(*values):
    for value in values:
        label = ''.join(c for c in claude_field(value) if c.isprintable())[:48]
        if label and label.lower() not in ('agent','general-purpose','default','worker','subagent'):
            return label
    return ''


class ClaudeLog:
    """Incremental Claude Code transcript. Keep only data used by the graph."""

    def __init__(self, path):
        self.path = path
        self.child = path.parent.name == 'subagents'
        self.session = path.parent.parent.name if self.child else path.stem
        self.session_conflict = False
        self.agent = path.stem.removeprefix('agent-') if self.child else ''
        self.agent_name = ''
        self.pos = 0
        self.inode = None
        self.meta = {}
        self.meta_version = None
        self.turns = []
        self.calls = {}
        self.cli_pending = {}
        self.cli_sessions = {}
        self.cwd = self.title = ''

    def update(self):
        stat = self.path.stat()
        reset = self.pos > stat.st_size or self.inode not in (None, stat.st_ino)
        if reset:
            self.__init__(self.path)
        self.inode = stat.st_ino
        changed = reset
        if self.child:
            meta = self.path.with_suffix('.meta.json')
            version = meta.stat().st_mtime_ns if meta.is_file() else None
            if version != self.meta_version:
                val = read(meta.read_bytes()) if version else {}
                self.meta = val if isinstance(val, dict) else {}
                self.meta_version = version
                changed = True
        if self.pos == stat.st_size:
            return changed
        with self.path.open('rb') as f:
            f.seek(self.pos)
            for raw in f:
                if not raw.endswith(b'\n'):
                    break
                self.pos += len(raw)
                if len(raw) > 16_000_000:
                    continue
                try:
                    self.accept(read(raw))
                except (AttributeError, KeyError, TypeError, ValueError):
                    continue
                changed = True
        return changed

    def accept(self, d):
        kind = d.get('type')
        if kind == 'agent-name' and self.child and d.get('agentId',self.agent) == self.agent:
            self.agent_name = claude_label(d.get('agentName'))
            return
        if kind in ('custom-title', 'ai-title'):
            self.title = clip(d.get('customTitle') or d.get('aiTitle') or '')
            return
        if kind not in ('user', 'assistant', 'system') or not d.get('timestamp'):
            return
        stamp = d['timestamp']
        if not self.child and d.get('sessionId') and d['sessionId'] != self.session:
            self.session_conflict = True
        self.cwd = d.get('cwd') or self.cwd
        msg = d.get('message') or {}
        body = msg.get('content', [])
        blocks = [x for x in body if isinstance(x, dict)] if isinstance(body, list) else []
        text = body if isinstance(body, str) else '\n'.join(
            str(x.get('text', '')) for x in blocks if x.get('type') == 'text')
        text = text.strip()
        results = [b for b in blocks if b.get('type') == 'tool_result']
        if kind == 'user' and text.startswith('<task-notification>'):
            match = re.search(r'<tool-use-id>([^<]+)</tool-use-id>', text)
            call = self.calls.get(match[1]) if match else None
            status = re.search(r'<status>([^<]+)</status>', text)
            if match and status and status[1] in ('completed', 'failed', 'killed', 'stopped'):
                cli_result(self,match[1],stamp,None,status[1]!='completed')
                if call:
                    call.update(end=stamp, status='完成' if status[1]=='completed' else '失败')
            return
        if results:
            info = d.get('toolUseResult')
            for b in results:
                cli_result(self,b.get('tool_use_id'),stamp,info if isinstance(info,dict) and len(results)==1 else None,
                           bool(b.get('is_error')),stdout=b.get('content'))
                call = self.calls.get(b.get('tool_use_id'))
                if not call:
                    continue
                if isinstance(info, dict):
                    if len(results)==1:
                        call['agent'] = claude_field(info.get('agentId'))
                        call['name'] = call['name'] or claude_label(info.get('agentName'))
                        call['result_type'] = claude_label(info.get('agentType'))
                        call['desc'] = call['desc'] or claude_field(info.get('description'))
                    if info.get('isAsync') or info.get('status') == 'async_launched':
                        continue
                call.update(end=stamp, status='失败' if b.get('is_error') else '完成')
            return
        if kind == 'user' and not self.child:
            if d.get('isMeta') or d.get('isSidechain') or not text or text.startswith((
                    '<local-command-', '<command-', '<system-reminder>', '<teammate-message',
                    '<bash-', '[Request interrupted')):
                return
            if self.turns and self.turns[-1]['state']=='运行中':
                self.turns[-1]['state']='静默'
            self.turns.append(dict(start=stamp,last=stamp,cwd=self.cwd,title=clip(' '.join(text.split()))[:130],
                                   key=str(d.get('uuid') or self.pos),events=[],state='运行中',calls=[]))
        if not self.turns and self.child:
            self.turns.append(dict(start=stamp,last=stamp,events=[],state='运行中',calls=[]))
        if not self.turns:
            return
        turn = self.turns[-1]

        def emit(label, detail):
            turn['last'] = stamp
            turn['events'].append(dict(time=stamp,kind=label,src='/root',dst='',text=clip(detail)))

        if not turn['events']:
            emit('启动', '开始执行')
        if kind == 'assistant':
            turn['model'] = str(msg.get('model') or '')
            turn.pop('answer', None)
            if isinstance(body, str) and text:
                blocks = [dict(type='text', text=text)]
            first = len(turn['events'])
            for b in blocks:
                if b.get('type') == 'text' and b.get('text'):
                    emit('进展', b['text'])
                if b.get('type') != 'tool_use':
                    continue
                name = str(b.get('name') or 'tool')
                args = b.get('input') or {}
                target = cli_request(self,turn,name,args,b.get('id'),stamp)
                emit('工具', target or name)
                if name in ('Task', 'Agent') and b.get('id'):
                    call = dict(id=b['id'],start=stamp,role=clip(str(args.get('name') or
                        args.get('subagent_type') or 'agent'))[:48],
                        agent_type=clip(str(args.get('subagent_type') or ''))[:60],
                        name=claude_label(args.get('name')),
                        desc=claude_field(args.get('description')))
                    self.calls[call['id']] = call
                    turn['calls'].append(call)
                elif name == 'SendMessage' and (args.get('to') or args.get('recipient')):
                    emit('发送请求', '发送至 '+str(args.get('to') or args.get('recipient')))
            stop = msg.get('stop_reason')
            if stop in ('end_turn', 'stop_sequence', 'max_tokens', 'refusal'):
                turn['state'] = '完成' if stop in ('end_turn','stop_sequence') else '中断'
                # An earlier update followed by a tool call is not a final answer.
                if (turn['state']=='完成' and len(turn['events'])>first
                        and turn['events'][-1]['kind']=='进展'):
                    turn['answer'] = turn['events'][-1]['text']
                emit(turn['state'],turn['state'])
            elif blocks:
                turn['state'] = '运行中'
        if kind == 'system' and d.get('subtype')=='turn_duration' and turn['state']=='运行中':
            turn['state']='完成'
            emit('完成','完成')


def claude_groups(files):
    from types import SimpleNamespace
    by_agent, by_call = {}, {}
    for f in files:
        if f.child:
            by_agent[(f.session,f.agent)] = f
            if isinstance(f.meta.get('toolUseId'),str) and f.meta['toolUseId']:
                by_call[(f.session,f.meta['toolUseId'])] = f

    for root in files:
        if root.child:
            continue
        for turn in root.turns:
            group, seen = [], set()

            def visit(a, path, nick, depth, role='', function=''):
                events = [dict(e,src=path) for e in a['events']]
                group.append((SimpleNamespace(pathName=path, nick=nick, role=role, function=function, session=root.session, native_claude=True,
                                              session_conflict=root.session_conflict),dict(a,events=events)))
                if depth >= 16:
                    return
                for i, call in enumerate(a['calls'],1):
                    if call['id'] in seen:
                        continue
                    seen.add(call['id'])
                    child = (by_call.get((root.session,call['id'])) or
                             by_agent.get((root.session,call.get('agent'))))
                    sub = child.turns[0].copy() if child and child.turns else dict(
                        start=call['start'],last=call['start'],events=[],state='运行中',calls=[])
                    sub["start"]=min(sub["start"],call["start"])
                    # The edge ID comes from the original request. A later sidecar
                    # can refine the label without making a second agent appear.
                    leaf = re.sub(r'[^\w.-]+','_',call['role']) or 'agent'
                    dest = f'{path}/{leaf}-{i}'
                    meta = child.meta if child else {}
                    name = claude_label(call['name'],child and child.agent_name,meta.get('agentName'),meta.get('name'))
                    kind = claude_label(call['agent_type'],meta.get('agentType'),call.get('result_type'))
                    desc = call['desc'] or claude_field(meta.get('description'))
                    label = function_label(kind,name,desc)
                    display = name or (kind if kind and label=='通用执行' else label)
                    events.append(dict(time=call['start'],kind='派工',src=path,dst=dest,text=desc or '委派子任务'))
                    if call.get('end'):
                        sub.update(state=call['status'],last=max(sub['last'],call['end']))
                        events.append(dict(time=call['end'],kind='回传',src=dest,dst=path,
                                           text='子任务'+call['status']))
                    visit(sub,dest,display,depth+1,kind or call['agent_type'],label)

            visit(turn,'/root','Claude Code',0)
            uid = 'claude_'+root.session+'_'+turn['key']
            row = dict(id=uid,runtime='claude',project=root.title or Path(turn['cwd']).name or 'Claude Code',
                       cwd=turn['cwd'],title=turn['title'],start=turn['start'],count=len(group)+sum(len(a.get('cli',())) for _,a in group),
                       last=max(a['last'] for _,a in group),active=any(a['state']=='运行中' for _,a in group))
            yield row,group


class TitleIndex(Log):
    def __init__(self,path):
        super().__init__(path)
        self.names={}

    def accept(self,p):
        self.names[p['id']]=p['thread_name']


# Only these public function names may leave a reporting computer. Infer
# from the declared role first, then the agent's own task name (not its parent).
FUNCTIONS = (
    ("安全审查", "security|compliance|安全|合规"),
    ("代码审查", "reviewer|review|audit|审查|评审"),
    ("代码探索", "explore|explorer|scout|探索|查阅"),
    ("架构设计", "architect|architecture|架构"),
    ("产品规划", "product|planner|plan|产品|规划"),
    ("交互设计", "ux|design|designer|animation|motion|体验设计|交互设计|动效|动画|布局"),
    ("性能优化", "performance|perf|benchmark|性能"),
    ("测试验证", "quality|qa|test|tests|testing|verify|verification|validator|regression|测试|验证|回归|用例"),
    ("文档编写", "doc|docs|documentation|writer|guides|readme|文档|指南"),
    ("版本发布", "release|packaging|publish|发布|打包"),
    ("部署运维", "devops|ops|deploy|infra|deployment|部署|运维"),
    ("数据采集", "collector|reporter|telemetry|采集|上报"),
    ("协议对接", "protocol|mcp|协议"),
    ("图形渲染", "visualization|graph|canvas|render|渲染|可视化"),
    ("数据同步", "sync|relay|同步"),
    ("后台服务", "service|daemon|后台服务"),
    ("服务端开发", "backend|server|api|hub|服务端|后端|接口"),
    ("移动端开发", "ipad|iphone|ios|mobile|android|移动端"),
    ("桌面端开发", "desktop|macos|mac|native|桌面"),
    ("前端开发", "frontend|ui|web|client|前端|界面开发"),
    ("数据存储", "data|db|database|storage|数据库|存储"),
    ("问题排查", "debug|diagnostics|investigate|排查|定位问题"),
    ("信息调研", "research|researcher|调研|调查"),
    ("任务协调", "lead|coordinator|orchestrator|协调"),
    ("代码实现", "coder|developer|implement|implementation|engineer|refactor|实现|开发|重构"),
)
RULES = [(name, re.compile(r'(?<![a-z0-9])(?:'+pattern+r')(?![a-z])',re.I))
         for name,pattern in FUNCTIONS]
PUBLIC_FUNCTIONS = frozenset(name for name,_ in FUNCTIONS) | {'通用执行'}


def function_label(*values):
    for value in values:
        if not isinstance(value,str) or not value:continue
        text=re.sub(r'([a-z])([A-Z])',r'\1 \2',value[:128])
        for label,pattern in RULES:
            if pattern.search(text):return label
    return '通用执行'


def agent_function(node):
    role=node.get('role')
    if isinstance(role,str) and role.startswith(('cli:','cli-linked:')):
        tool=role.partition(':')[2]
        if tool in CLI_NAMES:return CLI_NAMES[tool]
    if node['path']=='/root':
        return '主控协调'
    if node.get('function') in PUBLIC_FUNCTIONS:
        return node['function']
    return function_label(role,node['path'].rsplit('/',1)[-1],node.get('nick'))


def agent_names(nodes, *, local=False):
    counts, names = {}, {}
    for node in sorted(nodes,key=lambda n:(n['start'],n['path'])):
        # A Claude display name belongs only to the direct reader. Reporters
        # always recompute public names, even when summaries are enabled.
        label=node['nick'] if local and node.get('function') else agent_function(node)
        rank=counts[label]=counts.get(label,0)+1
        names[node['path']]=label if rank==1 else f'{label} {rank}'
    return names


def instant(value):
    """Compare ISO timestamps from independent launchers, including offsets."""
    try:
        stamp=datetime.fromisoformat(value.replace('Z','+00:00'))
        if stamp.tzinfo is not None:return stamp.timestamp()
    except (AttributeError,ValueError,TypeError,OverflowError,OSError):
        pass
    return None


def cli_sessions(rows, groups, harnesses=True, *, antigravity=False):
    """Index only local ID references. A child and caller must both be unique."""
    calls=[]
    by_id={r['id']:r for r in rows}
    for uid,group in groups.items():
        for source,turn in group:
            for i,call in enumerate(turn.get('cli',()),1):
                tool=call['tool']
                reason=call.get('blocked')
                if not reason and tool not in ('codex','claude','antigravity','dsh'):
                    reason='unsupported'
                if not reason and (RUNTIME not in ('all',tool) or
                                   (not harnesses and (tool=='dsh' or (tool=='antigravity' and not antigravity)))):
                    reason='filtered'
                if not reason and turn.get('estimated') and call.get('session'):
                    reason='interval'
                if not reason and not call.get('session'):
                    reason='no-id'
                if not reason:
                    cwd=by_id[uid]['cwd']
                    caller=call.get('caller_cwd',turn.get('cwd',getattr(source,'cwd',cwd)))
                    if (not isinstance(caller,str) or not caller or not cwd or not os.path.isabs(cwd) or
                            os.path.normpath(caller)!=os.path.normpath(cwd)):
                        reason='directory'
                call['trace']=reason or 'missing'
                if not reason:
                    calls.append((uid,cli_path(source.pathName,call,i),call))
    if not calls:return {}
    candidates={}
    for row in rows:
        root=next((f for f,_ in groups[row['id']] if f.pathName=='/root'),None)
        session=getattr(root,'id' if row['runtime']=='codex' else 'session',None)
        if isinstance(session,str) and session and row['cwd'] and os.path.isabs(row['cwd']):
            key=(row['runtime'],os.path.normpath(row['cwd']),session)
            candidates.setdefault(key,[]).append(row)
    claims={}
    for uid,path,call in calls:
        cwd=by_id[uid]['cwd']
        options=candidates.get((call['tool'],os.path.normpath(cwd),call['session']),())
        start=instant(call['start'])
        end=instant(call.get('end'))
        if start is None or (call.get('end') and end is None):
            call['trace']='interval'
            continue
        waiting=call['mode'] in ('resume','output') and end is None
        if waiting:call['trace']='waiting'
        if not options:continue
        if any(getattr(f,'session_conflict',False) for row in options for f,_ in groups[row['id']]):
            call['trace']='conflict'
            continue
        first=None
        for row in options:
            t=instant(row['start'])
            last=instant(row['last'])
            if (row['id']!=uid and t is not None and last is not None and
                start<=t<=last and (end is None or last<=end) and
                not any(a.get('estimated') for _,a in groups[row['id']])):
                # An ambiguous or still-open resume blocks competing claims.
                child=row['id']
                if first is not None:claims[first]=None
                claims[child]=None if waiting or first is not None or child in claims else (uid,path,call)
                first=child
        if not waiting:call['trace']='ambiguous' if first is not None else 'interval'
    links={}
    for child,owner in claims.items():
        if not owner:continue
        uid,path,call=owner
        call['trace']='limit'  # Until the bounded expansion actually includes it.
        links.setdefault(uid,[]).append((path,child,'output' if call['mode']=='output' else 'explicit'))
    return links


def claude_dialogue(store,child,base,node,summarize):
    """Keep the CLI lifecycle as the sole source of handoff timing."""
    if not summarize or node['role']!='cli:claude':
        return None
    turn=next((a for f,a in store.groups.get(child,())
               if f.pathName=='/root' and getattr(f,'native_claude',False)),None)
    if not turn:
        return None
    extra=[]
    if turn.get('title'):
        extra.append(dict(kind='任务',time=turn['start'],src=base,dst='',
                          text=summarize('任务',turn['title'])))
    if node['state']=='已返回' and turn['state']=='完成' and turn.get('answer'):
        reply=summarize('消息',turn['answer'])
        if reply.startswith('摘要 · '):
            extra.append(dict(kind='消息',time=node['last'],src=base,
                              dst=base.rpartition('/')[0],text=reply))
    return extra


def expand_cli(store,uid,result,summarize=None):
    """Graft a linked session under its CLI invocation, retaining the
    invocation's own lifecycle. Leave separate source tasks intact.
    summarize(kind,text) must return fixed vocabulary only. With it, a
    native Claude session also projects summaries, never its own text.
    """
    seen={uid}
    nodes={n['path']:n for n in result['nodes']}
    def visit(key,prefix,depth):
        if depth>=6 or len(seen)>=64:return
        for path,child,reason in store.links.get(key,()):
            if child in seen or len(seen)>=64:continue
            base=prefix+path[5:]
            if base not in nodes or not nodes[base].get('role','').startswith('cli:'):continue
            part=store.direct_detail(child)
            dialogue=claude_dialogue(store,child,base,nodes[base],summarize)
            if (len(result['nodes'])+len(part['nodes'])-1>1024 or
                    len(result['events'])+len(part['events'])+len(dialogue or ())>8192):continue
            names={n['path']:base+n['path'][5:] for n in part['nodes']
                   if n['path']=='/root' or n['path'].startswith('/root/')}
            if '/root' not in names or len(names)!=len(part['nodes']):continue
            if any(len(p)>2048 or p.count('/')>64 or (p!=base and p in nodes)
                   for p in names.values()):continue
            seen.add(child)
            nodes[base]['trace']=reason
            nodes[base]['role']=nodes[base]['role'].replace('cli:','cli-linked:',1)
            for n in part['nodes']:
                if n['path']=='/root':continue
                item=dict(n,path=names[n['path']])
                nodes[item['path']]=item
                result['nodes'].append(item)
            if dialogue:
                result['events'].extend(dialogue)
            for event in part['events']:
                if event['src'] not in names or (event['dst'] and event['dst'] not in names):continue
                # Never copy free text from a child into its caller.
                label=event['kind']
                if label in ('调用','返回','调用失败','调用中断'):
                    label=event['text']
                elif dialogue is not None and label in ('进展','派工','消息','回传','任务'):
                    label=summarize(label,event['text'])
                # The native task owns its accounting. Project only graph facts.
                result['events'].append(dict(kind=event['kind'],time=event['time'],src=names[event['src']],
                    dst=names.get(event['dst'],''),text=label,
                    **{k:event[k] for k in ('context','limit') if k in event}))
            visit(child,base,depth+1)
    visit(uid,'/root',0)
    def when(event):
        stamp=instant(event['time'])
        priority={'调用':-1,'返回':1,'调用失败':1,'调用中断':1}.get(event['kind'],0)
        return (stamp if stamp is not None else float('inf'),priority)
    result['events'].sort(key=when)
    labels=agent_names(result['nodes'],local=True)
    for node in result['nodes']:node['nick']=labels[node['path']]
    return result


class Store:
    CACHE_BYTES=8*1024*1024
    CACHE_ENTRIES=12
    def __init__(self, names=None, *, harnesses=True, antigravity=False):
        self.names=names
        self.evidence=None
        self.links={}
        self.adapters=[]
        self.harnesses=harnesses
        self.antigravity=antigravity
        if harnesses or antigravity:
            import fs_extra
            self.adapters=[fs_extra.Extra(antigravity_only=not harnesses)]
            if harnesses:self.adapters.append(fs_harness.Harness())
        self.claude={};self.files={};self.cache={};self.rev=0;self.index=TitleIndex(HOME/'session_index.jsonl')
    def scan(self):
        dirty=False
        paths=set()
        if RUNTIME in ('codex','all'):
            try:dirty=self.index.update()
            except FileNotFoundError:
                if self.index.pos:
                    self.index=TitleIndex(self.index.path)
                    dirty=True
            except OSError:pass
            paths=set((HOME/'sessions').glob('**/rollout-*.jsonl'))
        if RUNTIME in ('claude','all'):
            projects=CLAUDE_HOME/'projects'
            sessions=set(projects.glob('*/*.jsonl')) | set(projects.glob('*/*/subagents/agent-*.jsonl'))
            for path in self.claude.keys()-sessions:
                del self.claude[path]
                dirty=True
            for path in sessions:
                try:dirty=self.claude.setdefault(path,ClaudeLog(path)).update() or dirty
                except OSError:continue
        elif self.claude:
            self.claude.clear()
            dirty=True
        for path in self.files.keys()-paths: del self.files[path];dirty=True
        for path in paths:
            try:dirty=self.files.setdefault(path,Log(path)).update() or dirty
            except OSError:continue
        for adapter in self.adapters:
            dirty=adapter.scan(RUNTIME) or dirty
        evidence={}
        if self.names:
            import fs_ops
            evidence=fs_ops.records()
            if self.names.changed() or evidence!=self.evidence:dirty=True
            self.evidence=evidence
        if dirty or not self.rev:
            self.rev+=1;self.cache={}
            logs={f.id:f for f in self.files.values() if f.id and not f.skip}
            groups={}
            for f in logs.values():
                root=f
                chain=[]
                for _ in range(24):
                    if root.parent not in logs:break
                    chain.append(root)
                    root=logs[root.parent]
                path=root.pathName
                for child in reversed(chain):
                    path=path+'/'+child.id[:12] if child.inferred else child.pathName
                if path!=f.pathName:
                    for turn in f.turns.values():
                        for event in turn['events']:
                            if event['src']==f.pathName:event['src']=path
                    f.pathName=path
                for key,a in f.turns.items():
                    groups.setdefault((root.id,key),[]).append((f,a))
            self.groups={};self.rows=[]
            for (rid,key),group in groups.items():
                root=logs[rid];title=self.index.names.get(rid) or Path(root.cwd).name or rid[:12]
                group.sort(key=lambda x:(x[0]!=root,x[1]['start']))
                first=group[0][1];uid=rid+'_'+key
                row=dict(id=uid,runtime='codex',project=title,cwd=root.cwd,title=first['title'] or title,start=first['start'],last=max(a['last'] for f,a in group),count=len(group)+sum(len(a.get('cli',())) for _,a in group),
                    active=any(a['state']=='运行中' for f,a in group))
                self.groups[uid]=group
                self.rows.append(row)
            for row,group in claude_groups(self.claude.values()):
                self.groups[row['id']]=group
                self.rows.append(row)
            for adapter in self.adapters:
                for row,group in adapter.groups():
                    if row['id'] not in self.groups:
                        self.groups[row['id']]=group
                        self.rows.append(dict(row))
            self.links=cli_sessions(self.rows,self.groups,self.harnesses,antigravity=self.antigravity)
            for row in self.rows:
                if row['id'] in self.links:
                    detail=self.detail(row['id'])
                    row['count']=len(detail['nodes'])
                    index_issues(row,detail)
                else:
                    index_issues(row,dict(nodes=status_nodes(self.groups[row['id']])))
                if self.names:
                    self.names.apply(row)
                    ops=fs_ops.with_costs(row,self.groups[row['id']],evidence.get(fs_ops.task_id(row['id']),{}))
                    if ops:row['ops']=ops
            self.rows.sort(key=lambda r:r['last'],reverse=True)
    def detail(self,uid,summarize=None):
        data=self.direct_detail(uid)
        return expand_cli(self,uid,data,summarize) if uid in self.links else data
    def direct_detail(self,uid):
        nodes=[];events=[]
        for f,a in self.groups.get(uid,[]):
            # Reserved CLI markers can only come from recorded shell calls.
            role = '' if f.role.startswith(('cli:', 'cli-linked:')) else f.role
            if getattr(f,'harness',None) in CLI_NAMES:role='cli:'+f.harness
            nodes.append(dict(path=f.pathName,nick=f.nick,role=role,model=a.get('model') or '',state=turn_state(a),last=a['last'],start=a['start'],tools=sum(e['kind']=='工具' for e in a['events'])))
            if getattr(f,'function',''):nodes[-1]['function']=f.function
            if role.startswith('cli:'):nodes[-1]['trace']='span'
            events.extend(a['events'])
            if a.get('cli'):
                cli_detail(f.pathName,a,nodes,events)
        events.sort(key=lambda e:e['time'])
        names=agent_names(nodes,local=True)
        for node in nodes:node['nick']=names[node['path']]
        return dict(nodes=nodes,events=events)
    def data(self,uid):
        if uid not in self.groups:uid=''
        if uid in self.cache:
            return self.cache[uid]
        payload=json.dumps(dict(rev=self.rev,rows=self.rows,**self.detail(uid)),ensure_ascii=False).encode()
        if len(payload)<=self.CACHE_BYTES:
            while self.cache and (len(self.cache)>=self.CACHE_ENTRIES or
                                  sum(map(len,self.cache.values()))+len(payload)>self.CACHE_BYTES):
                del self.cache[next(iter(self.cache))]
            self.cache[uid]=payload
        return payload

CLI_EVENTS = frozenset(('调用', '返回', '调用失败', '调用中断'))


def event_window(history, limit, link_limit):
    """Keep call edges and per-agent work visible alongside the recent tail."""
    if len(history) <= limit:
        return history
    links, assignments, progress, replies = [], {}, {}, {}
    # Both the reporter and the overview apply a window. Cap the additional
    # reservations so that a wide task cannot displace all recent activity.
    slots = limit // 3
    for i in range(len(history)-1, -1, -1):
        e = history[i]
        if e['kind'] in CLI_EVENTS and len(links)<link_limit:
            links.append(i)
        elif e['kind']=='派工' and e.get('dst') and len(assignments)<slots:
            assignments.setdefault(e['dst'],i)
        elif (e['kind']=='任务' and e.get('src') and not e.get('dst')
              and e.get('text','').startswith('摘要 · ') and len(assignments)<slots):
            assignments.setdefault(e['src'],i)
        elif (e['kind']=='消息' and e.get('src') and e.get('dst')
              and e['src'].rpartition('/')[0]==e['dst']
              and e.get('text','').startswith('摘要 · ') and len(replies)<slots):
            replies.setdefault(e['src'],i)
        elif (e['kind'] in ('进展','任务') and e.get('src') and not e.get('dst')
              and len(progress)<slots and e.get('text') not in
              ('',None,e['kind'],'正文未同步',e['kind']+' · 已省略原文')):
            progress.setdefault(e['src'],i)
        if len(links)>=link_limit and len(assignments)>=slots and len(progress)>=slots:
            break
    work = [*assignments.values(), *progress.values(), *replies.values()]
    # Edges already in the tail use no extra slots. Preserve original event order.
    start = len(history) - limit
    earlier = []
    for i in sorted(links + work[:slots]):
        if i < start:
            earlier.append(history[i])
            start += 1
    return earlier + history[start:]


def dashboard(store,uid):
    """Build a bounded overview from one revision. Namespaces also isolate identical /root paths."""
    if uid=='@first:':
        return store.data(store.rows[0]['id'] if store.rows else '')
    if not uid.startswith('@all:'):
        return store.data(uid)
    import hashlib
    wanted=uid[5:]
    def priority(r):
        return (r['id']==wanted, bool(r.get('active') and not r.get('stale')), r.get('last',r['start']))
    tasks=sorted(store.rows, key=priority, reverse=True)[:4]
    nodes=[];events=[];clusters=[]
    for row in tasks:
        key='g'+hashlib.sha256(row['id'].encode()).hexdigest()[:16]
        info=store.detail(row['id'])
        if not info['nodes']:continue
        clusters.append(dict(key=key,id=row['id'],partial=len(info['events'])>120 or len(info['nodes'])>128 or bool(row.get('truncated'))))
        def address(path):
            return key+path if path.startswith('/') else key+'/'+path
        for n in info['nodes'][:128]:
            nodes.append(dict(n,cluster=key,path=address(n['path'])))
        for e in event_window(info['events'], 120, 24):
            events.append(dict(e,cluster=key,src=address(e['src']),dst=address(e['dst']) if e['dst'] else ''))
    events.sort(key=lambda e:(e['time'],e['cluster']))
    return json.dumps(dict(rows=store.rows,nodes=nodes,events=events,rev=store.rev,
                           clusters=clusters,sync=getattr(store,'sync',None)),ensure_ascii=False).encode()


URI='ui://relaycomb/dashboard.html'
MIME='text/html;profile=mcp-app'
RESOURCE=dict(uri=URI,name='RelayComb',mimeType=MIME)
def widget():
    page=Path(__file__).with_name('index.html').read_text()
    bridge=Path(__file__).with_name('bridge.js').read_text()
    return page.replace('/*BOOT*/ startLocal()',bridge).replace('/*READ*/ localRead(key)','embedded(key)').replace('本地只读','插件只读')

def tool(name,description,props,ui=None):
    obj=dict(name=name,description=description,inputSchema=dict(type='object',properties=props,additionalProperties=False),annotations=dict(readOnlyHint=True,destructiveHint=False,openWorldHint=False))
    if ui:obj['_meta']=dict(ui=ui)
    return obj
ARGS=dict(runtime=dict(type='string',enum=['all',*CLI_NAMES]),project=dict(type='string',description='Filter by project name or working directory. Omit for all projects.'),task_id=dict(type='string'))
TOOLS=[tool('show_flow','Show the latest or a specified harness task as a live agent graph.',ARGS,dict(resourceUri=URI)),tool('list_flows','List recent harness task IDs and node counts. No message contents.',dict(project=ARGS['project'],runtime=ARGS['runtime'])),tool('flow_data','Read dashboard data for the interactive view.',dict(task_id=dict(type='string'),revision=dict(type='integer')),dict(visibility=['app']))]

def mcp(req,store):
    method=req.get('method');p=req.get('params') or {}
    if 'id' not in req:return
    out=dict(jsonrpc='2.0',id=req['id'])
    if method=='initialize':
        v=p.get('protocolVersion')
        result=dict(protocolVersion=v if v in ['2024-11-05','2025-03-26','2025-06-18','2025-11-25'] else '2025-11-25',serverInfo=dict(name='RelayComb',version='5.7.0'),capabilities=dict(tools={},resources={}))
    elif method=='tools/list':result=dict(tools=TOOLS)
    elif method=='ping':result={}
    elif method=='resources/list':result=dict(resources=[RESOURCE])
    elif method=='resources/templates/list':result=dict(resourceTemplates=[])
    elif method=='resources/read' and p.get('uri')==URI:result=dict(contents=[dict(RESOURCE,text=widget(),_meta=dict(ui=dict(prefersBorder=True)))])
    elif method=='tools/call' and p.get('name') in [t['name'] for t in TOOLS]:
        name=p['name'];args=p.get('arguments') or {}
        store.scan()
        query=str(args.get('project','')).strip().casefold()
        rows=[r for r in store.rows if query in ('','all') or query in r['project'].casefold() or query in r['cwd'].casefold()]
        rows=[r for r in rows if args.get('runtime','all') in ('all',r['runtime'])]
        uid=args.get('task_id') or (rows[0]['id'] if rows else '')
        if name=='show_flow' and uid and not any(r['id']==uid for r in rows):
            uid=''
        meta={}
        if name=='flow_data':
            uid=args.get('task_id','')
            meta['snapshot']=dict(unchanged=True) if args.get('revision')==store.rev else json.loads(dashboard(store,uid))
            text='RelayComb dashboard'
        elif name=='list_flows':
            text=json.dumps([{k:r[k] for k in ('id','start','count','runtime','deviceLabel','stale') if k in r} for r in rows[:30]])
        else:
            data=store.detail(uid)
            meta['task_id']=uid
            row=next((r for r in rows if r['id']==uid),{})
            source=CLI_NAMES.get(row.get('runtime'),'Custom')
            if row.get('deviceLabel'):source+=' · '+row['deviceLabel']
            if row.get('stale'):source+=' · 上次快照'
            def label(n):
                role=n.get('role') or ''
                if role.startswith(('cli:','cli-linked:')):
                    return CLI_NAMES.get(role.partition(':')[2],'Custom')+' · CLI'
                return role or ('主控' if n['path']=='/root' else '子 Agent')
            calls=sum((n.get('role') or '').startswith(('cli:','cli-linked:')) for n in data['nodes'])
            counts=str(len(data['nodes'])-calls)+' Agent'+(' · '+str(calls)+' CLI' if calls else '')
            text='RelayComb · '+source+' · '+counts+' · '+str(sum(bool(e['dst']) for e in data['events']))+' 条通信\n'+'\n'.join(n['path']+' · '+n['state']+' · '+label(n) for n in data['nodes'])
            if not data['nodes']:text='没有匹配任务。可指定 project=all。'
        result=dict(content=[dict(type='text',text=text)],_meta=meta)
    else:return dict(out,error=dict(code=-32601,message='Unsupported method or resource'))
    return dict(out,result=result)

class ProtocolReader:
    # Shared by MCP over stdio/HTTP and the SSH dashboard pipe.
    def __init__(self,store):
        self.store=store
        self.owned=None

    def switch(self):
        import fs_sync
        if not fs_sync.reporter_here():return False
        if isinstance(self.store,fs_sync.ClientStore):
            if self.store.local:
                self.store.scan()
                return True
            return False
        previous=self.store.rev
        self.owned=self.store=fs_sync.ClientStore(None,RUNTIME,{'mode':'server'}).start()
        self.store.rev=previous
        self.store._first.wait(2)
        return True

    def read(self,req,raw):
        if not raw:return mcp(req,self.store)
        self.store.scan()
        uid=req.get('task','')
        return dict(unchanged=True) if req.get('rev')==self.store.rev else json.loads(dashboard(self.store,uid))

    def respond(self,req,raw=False):
        self.switch()
        result=self.read(req,raw)
        # Discard a local reply if a writer appeared during indexing.
        return self.read(req,raw) if self.switch() else result

    def close(self):
        if self.owned:self.owned.close()


def lines(store,raw=False):
    reader=ProtocolReader(store)
    try:
        for line in sys.stdin.buffer:
            try:
                result=reader.respond(json.loads(line),raw)
                if result is not None:print(json.dumps(result,ensure_ascii=False),flush=True)
            except (TypeError,ValueError,AttributeError,KeyError):
                print('{"jsonrpc":"2.0","id":null,"error":{"code":-32602,"message":"Invalid parameters"}}',flush=True)
    finally:
        reader.close()

def ssh(host,mode):
    if not re.fullmatch(r'[a-zA-Z0-9_][a-zA-Z0-9_.@-]*',host):raise ValueError('Invalid SSH alias')
    return ['/usr/bin/ssh','-T','-oBatchMode=yes','-oStrictHostKeyChecking=yes','-oConnectTimeout=6',host,'python3 -I -B RelayComb-v5.7.0/src/monitor.py '+mode]

def run():
    import subprocess
    if '--pipe' in sys.argv or '--stdio-local' in sys.argv:
        return lines(Store(), '--pipe' in sys.argv)
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import fs_sync
    config=fs_sync.config_dir()/'ssh-host'
    hostalias=os.environ.get('RELAYCOMB_SSH','') or (config.read_text().strip() if config.exists() else '')
    # The Swift client restores its own Keychain entry via a private pipe.
    # CLI, Web and MCP keep their existing credential files and source selection.
    native=None
    if '--native-reader' in sys.argv and '--native' in sys.argv and not os.getenv('RELAYCOMB_SSH'):
        native=json.loads(sys.stdin.buffer.readline(4096))
        hostalias=''
    settings={'mode':'server'} if native is not None else fs_sync.client_settings()
    if settings and (fs_sync.reporter_here() or not os.environ.get('RELAYCOMB_SSH')):
        if settings['mode']!='ssh':hostalias=''
        elif not hostalias:raise ValueError('Choose a host with Remote.command')
    def create_store():
        if not hostalias and settings.get('mode') in ('server','hybrid'):
            local=Store(fs_sync.LocalNames()) if settings['mode']=='hybrid' and not settings.get('this_device') else None
            return fs_sync.ClientStore(local,RUNTIME,settings,native=native).start()
        return Store(None if hostalias else fs_sync.LocalNames())
    store=create_store()
    if '--stdio' in sys.argv:
        if hostalias:
            cmd=ssh(hostalias,'--stdio-local')
            os.execv(cmd[0],cmd)
        if isinstance(store,fs_sync.ClientStore):store._first.wait(2)
        try:return lines(store)
        finally:
            if isinstance(store,fs_sync.ClientStore):store.close()
    remote=subprocess.Popen(ssh(hostalias,'--pipe'),stdin=subprocess.PIPE,stdout=subprocess.PIPE) if hostalias else None
    lock=threading.Lock()
    indexed=threading.Event()
    initial_ok=False
    token=secrets.token_urlsafe(24)
    view=secrets.token_urlsafe(12)
    template=Path(__file__).with_name('index.html').read_text()
    def page():
        if remote:
            return template.replace('本地只读','SSH 远程只读').encode()
        html=template.replace('<main>', f'<main data-settings="true" data-view="{view}">', 1)
        if isinstance(store,fs_sync.ClientStore) and store.mode=='server':
            html=html.replace('本地只读','服务器快照').replace('正在索引本地会话','正在读取上报快照')
        return html.encode()
    def select_source():
        # Called under lock. A reporter can appear while the initial scan is
        # running, even before the first background refresh.
        nonlocal store,view
        if isinstance(store,fs_sync.ClientStore):
            if store.local and fs_sync.reporter_here():
                store.scan()  # Drops the local side of a hybrid reader.
        elif fs_sync.reporter_here():
            before=store.rev
            view=secrets.token_urlsafe(12)
            store=fs_sync.ClientStore(None,RUNTIME,{'mode':'server'}).start()
            store.rev=before

    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def ready(self):
            # Only static HTML and connection metadata can bypass cold indexing.
            if remote:return True
            indexed.wait()
            if initial_ok:return True
            self.send_error(503)
            return False
        def valid_connection_request(self, path='connection', action='settings'):
            return (not remote and self.path == base+path and
                    self.headers.get_all('Host') == [host] and
                    self.headers.get_all('X-RelayComb') == [action] and
                    self.headers.get('Sec-Fetch-Site','none') in ('none','same-origin') and
                    self.headers.get('Origin','http://'+host) == 'http://'+host)
        def connection_reply(self, code, **obj):
            data=json.dumps(obj,ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header('Content-Type','application/json; charset=utf-8')
            self.send_header('Cache-Control','no-store')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        def rename(self, values):
            if set(values) != {'id','name'} or not isinstance(values['id'],str):
                return self.connection_reply(400)
            uid=values['id']
            name=fs_sync.task_name(values['name'])
            with lock:
                if self.headers.get_all('X-RelayComb-View') != [view]:
                    return self.connection_reply(409)
                row=next((r for r in store.rows if r['id']==uid),None)
                if not row or not row.get('canRename'):
                    return self.connection_reply(403)
                if row.get('origin')!='server':
                    local=store.local if isinstance(store,fs_sync.ClientStore) else store
                    if fs_sync.reporter_here() or not local or not local.names:
                        return self.connection_reply(403)
                    local.names.save(uid,name)
                    store.scan()
                    return self.connection_reply(200)
                reader=store.reader
            # Never block unrelated snapshot polls on a network operation.
            code,_,_=fs_sync.exchange(reader,rename=dict(id=uid,name=name))
            return self.connection_reply(code if code in (200,400,401,403,404,409,429) else 502)
        def operations(self, values=None, history=False, query=''):
            with lock:
                select_source()
                source=store
                server=isinstance(store,fs_sync.ClientStore)
                reader=store.reader if server else None
            if history and not server:return self.connection_reply(404)
            if not server and values is None:
                import fs_engineering
                info=dict(resources=fs_engineering.local_resources(),shared=False)
            elif reader:
                try:
                    status,info,_=fs_sync.exchange(dict(reader),rename=values,continuity=not history,
                                                   history=history,history_query=query)
                except (ValueError,OSError):
                    return self.connection_reply(503)
                if status!=200:return self.connection_reply(status if status in (400,401,403,404,409,429) else 502)
                if history:
                    if not isinstance(info,dict) or not isinstance(info.get('samples'),list):
                        return self.connection_reply(502)
                    if 'nextCursor' in info and info['nextCursor'] is not None:
                        import fs_history
                        try:fs_history.decode_cursor(info['nextCursor'])
                        except ValueError:return self.connection_reply(502)
                    info={k:v for k,v in info.items() if k in ('days','limitPerDevice','samples','nextCursor')}
                    info['samples']=[s for s in info['samples'][:4096] if isinstance(s,dict)
                                     and RUNTIME in ('all',s.get('runtime'))]
                else:info={k:v for k,v in info.items() if k in ('shared','items')}
            else:return self.connection_reply(403)
            with lock:
                select_source()
                if source is not store:return self.connection_reply(409)
            return self.connection_reply(200,**info)

        def do_POST(self):
            nonlocal store,view,native
            rename=self.valid_connection_request('task-name','rename')
            checkpoint=self.valid_connection_request('continuity','operations')
            if not rename and not checkpoint and not self.valid_connection_request():
                self.send_error(403)
                return
            if not self.ready():return
            lengths=self.headers.get_all('Content-Length',[])
            if ('Transfer-Encoding' in self.headers or self.headers.get_content_type()!='application/json'
                or len(lengths)!=1 or not re.fullmatch('[1-9][0-9]{0,3}',lengths[0]) or int(lengths[0])>8192):
                self.send_error(400)
                return
            try:
                values=json.loads(self.rfile.read(int(lengths[0])))
                if not isinstance(values,dict):raise ValueError()
                if checkpoint:return self.operations(values)
                if rename:
                    try:return self.rename(values)
                    except OSError:return self.connection_reply(503)
                if type(values.get('save')) is not bool:raise ValueError()
            except (ValueError,RecursionError):
                return self.connection_reply(400,error='请检查连接参数')
            try:
                action=values.get('pair')
                if action is not None:
                    result=fs_sync.pair_request(values.get('host'),values.get('port'),action,values.get('param'))
                    if action=='claim' or not result:
                        return self.connection_reply(200 if result else 202,**result)
                    values['token']=result['token']
                    values['save']=True
                reader,total=fs_sync.verified_reader(values.get('host'),values.get('port'),values.get('token',''))
            except ValueError as err:
                return self.connection_reply(400,error=str(err))
            if values['save']:
                settings={'mode':'server'}
                try:
                    with lock:
                        if '--native' in sys.argv and values.get('sessionOnly') is True:
                            native=reader
                        else:
                            fs_sync.write_config('reader',reader)
                            fs_sync.write_config('client',settings)
                            native=None
                        previous=store
                        view=secrets.token_urlsafe(12)
                        store=fs_sync.ClientStore(None,RUNTIME,settings,native=native).start()
                        store.rev=previous.rev
                        store.scan()
                        if isinstance(previous,fs_sync.ClientStore):
                            previous.close()
                except OSError:
                    return self.connection_reply(500,error='无法写入查看配置')
            self.connection_reply(200,devices=total)
        def do_GET(self):
            path,marker,query=self.path.partition('?')
            if path==base+'history' and self.valid_connection_request('history'+marker+query,'operations'):
                if marker:
                    import fs_history
                    try:query=fs_history.normalize_query(query)
                    except ValueError:return self.connection_reply(400)
                    if not query:return self.connection_reply(400)
                if not self.ready():return
                return self.operations(history=True,query=query)
            if self.valid_connection_request('operations','operations'):
                if not self.ready():return
                return self.operations()
            if self.valid_connection_request('usage','usage'):
                if not self.ready():return
                with lock:
                    select_source()
                    if isinstance(store,fs_sync.ClientStore):return self.connection_reply(200,items=[])
                    samples=[log.usage for log in store.files.values() if log.usage]
                    source=store
                import fs_usage
                result=fs_usage.read(fs_sync.config_dir(),samples,runtime=RUNTIME)
                with lock:
                    if source is not store or fs_sync.reporter_here():result={'items':[]}
                return self.connection_reply(200,**result)
            if self.valid_connection_request():
                info = fs_sync.connection_info(native or None)
                info["sync"] = store._incoming[0] if isinstance(store,fs_sync.ClientStore) else ""
                return self.connection_reply(200,**info)
            if self.headers.get('Host')!=host or self.path.split('?')[0]!=base or self.headers.get('Sec-Fetch-Site')=='cross-site':
                self.send_error(404);return
            mime='text/html'
            if '?' in self.path:
                if not self.ready():return
                # The network worker is already fetching. Wait briefly without
                # holding the store lock, then use the current source under lock.
                client=store
                if isinstance(client,fs_sync.ClientStore) and client.mode=='server':
                    client._first.wait(0.35)
                from urllib.parse import unquote
                uid=unquote(self.path.split('?',1)[1])
                previous=self.headers.get('If-None-Match','').strip('"')
                with lock:
                    if remote:
                        try:
                            remote.stdin.write(json.dumps(dict(task=uid,rev=int(previous or 0))).encode()+b'\n');remote.stdin.flush()
                            data=remote.stdout.readline()
                            obj=json.loads(data)
                            if obj.get('unchanged'):self.send_response(304);self.end_headers();return
                            tag='"'+str(obj['rev'])+'"'
                        except (ValueError,OSError):self.send_error(503);return
                    else:
                        select_source()
                        if isinstance(store,fs_sync.ClientStore) and store.mode=='server':
                            store.scan()  # Adopt a completed pull before checking the ETag.
                        tag='"'+str(store.rev)+'"'
                        if previous==str(store.rev):
                            self.send_response(304);self.end_headers();return
                        data=dashboard(store,uid)
                mime='application/json'
            else:data=page()
            self.send_response(200)
            if mime=='application/json':self.send_header('ETag',tag)
            self.send_header('Content-Type',mime+'; charset=utf-8')
            self.send_header('Content-Length',str(len(data)))
            self.send_header('Cache-Control','no-store')
            self.send_header('Referrer-Policy','no-referrer')
            self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            try:self.wfile.write(data)
            except (BrokenPipeError,ConnectionResetError):pass  # Superseded task read.
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    host='127.0.0.1:'+str(server.server_port);base='/'+token+'/'
    url='http://'+host+base
    shutdown=threading.Event()
    def watch():
        nonlocal store,initial_ok
        # A failed index never becomes visible. Return 503 until a fresh
        # index succeeds, without requiring the native viewer to relaunch.
        while not initial_ok:
            try:
                store.scan()
                initial_ok=True
            except Exception as error:
                print('Initial index unavailable, retrying:',type(error).__name__,file=sys.stderr)
            finally:
                indexed.set()
            if not initial_ok:
                if shutdown.wait(1):return
                if isinstance(store,fs_sync.ClientStore):store.close()
                store=create_store()
        while not shutdown.wait(1):
            with lock:
                select_source()
                store.scan()
    if not remote:
        threading.Thread(target=watch,daemon=True).start()
    print(url,flush=True)
    if '--native' in sys.argv:
        threading.Thread(target=lambda:(sys.stdin.read(),server.shutdown()),daemon=True).start()
    else:
        import webbrowser
        webbrowser.open(url)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:
        shutdown.set()
        server.server_close()
        if remote:remote.terminate()
        if isinstance(store,fs_sync.ClientStore):store.close()
if __name__=='__main__':run()
