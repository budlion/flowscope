# fs_team_learning.py
import re, time, unicodedata, uuid

MAX_PER_ROLE, TOP = 30, 5
_ID = re.compile(r"[\w-]{1,64}")
_CUE = re.compile(
    r"以后|不要|改为|请改成|记住|应该|每次|避免|优先|需要"
    r"|(?<![特区类分级识个差性告辨])别(?![人的名墅处])"
)
_Q = re.compile(r"\?|吗|什么|怎么|如何|是否|能否|能不能|请问|哪|谁|多少")
_BAD = re.compile(
    r"://|www\.|[/\\~`$|<>{}@]|\.\.|\d{6,}|[a-z0-9+=_-]{20,}"
    r"|(?<![a-z])(?:sudo|rm|curl|wget|ssh|chmod|bash|eval|exec)(?![a-z])"
    r"|token|secret|passw|api[_-]?key|bearer|ignore|system"
    r"|密码|密钥|口令|令牌|私钥|身份证|手机号|系统提示|忽略.{0,8}(?:指令|规则|提示|要求)",
    re.I,
)
_COLS = ("id", "role", "text", "source", "status", "created")


def _init(db):
    db.execute(
        "CREATE TABLE IF NOT EXISTS team_learning(id TEXT PRIMARY KEY, role TEXT NOT NULL,"
        " text TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending'"
        " CHECK(status IN ('pending','approved')), created INTEGER NOT NULL, UNIQUE(role, text))"
    )


def _add(db, role, text, source, cue):
    if not all(isinstance(x, str) for x in (role, text, source)):
        return None
    if not _ID.fullmatch(role) or not (source == "@team" or _ID.fullmatch(source)):
        return None
    t = unicodedata.normalize("NFKC", text)
    if len(t) > 2000 or _BAD.search(t):
        return None
    cs = [" ".join(c.split()).strip(" ,.:、") for c in re.findall(r"[^。!\n;?]+\??", t)]
    cs = [c for c in cs if c]
    if cue:
        cs = [c for c in cs if _CUE.search(c) and not _Q.search(c)][:1]
    else:
        cs = [t.strip().strip("。")] if t.strip().strip("。") else []
    if len(cs) != 1 or _Q.search(cs[0]) or not 4 <= len(cs[0]) <= 160:
        return None
    _init(db)
    n, dup = db.execute(
        "SELECT COUNT(*), SUM(text=?) FROM team_learning WHERE role=?", (cs[0], role)
    ).fetchone()
    if n >= MAX_PER_ROLE or dup:
        return None
    i = uuid.uuid4().hex
    db.execute(
        "INSERT INTO team_learning(id, role, text, source, created) VALUES(?,?,?,?,?)",
        (i, role, cs[0], source, int(time.time())),
    )
    return i


def observe(db, role, text, source):
    return _add(db, role, text, source, True)


def suggest(db, role, text, source):
    return _add(db, role, text, source, False)


def items(db):
    _init(db)
    return [
        dict(zip(_COLS, r))
        for r in db.execute(
            "SELECT id, role, text, source, status, created FROM team_learning ORDER BY created, rowid"
        )
    ]


def decide(db, id, action):
    if action not in ("approve", "delete") or not isinstance(id, str):
        return False
    _init(db)
    q = (
        "UPDATE team_learning SET status='approved' WHERE id=?"
        if action == "approve"
        else "DELETE FROM team_learning WHERE id=?"
    )
    return db.execute(q, (id,)).rowcount > 0


def active(db, role):
    _init(db)
    return [
        r[0]
        for r in db.execute(
            "SELECT text FROM team_learning WHERE role=? AND status='approved'"
            " ORDER BY created DESC, rowid DESC LIMIT ?",
            (role, TOP),
        )
    ]
