"""Stateless Streamable HTTP MCP endpoint for a private SSH tunnel."""
import sys, os, threading, secrets, json
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from monitor import Store,ProtocolReader
key=os.environ.get('RELAYCOMB_TOKEN','')
if len(key)<32:sys.exit('Set RELAYCOMB_TOKEN to at least 32 random characters')
port=int(os.environ.get('RELAYCOMB_PORT','8767'))
lock=threading.Lock()
reader=ProtocolReader(Store())
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):self.send_error(405)
    def do_POST(self):
        if self.path!='/mcp' or self.headers.get('Host') not in ('127.0.0.1:'+str(port),'localhost:'+str(port)) or self.headers.get('Origin'):
            self.send_error(403);return
        if not secrets.compare_digest(self.headers.get('Authorization','').encode(),('Bearer '+key).encode()):
            self.send_error(401);return
        try:
            n=int(self.headers['Content-Length'])
            if not 0<n<=1048576:raise ValueError()
            request=json.loads(self.rfile.read(n))
            with lock:result=reader.respond(request)
        except (ValueError,AttributeError,TypeError,KeyError):
            self.send_error(400);return
        data=json.dumps(result,ensure_ascii=False).encode() if result else b''
        self.send_response(200 if data else 202)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(data)
try:
    with ThreadingHTTPServer(('127.0.0.1',port),Handler) as server:
        server.serve_forever()
finally:
    reader.close()
