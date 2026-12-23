"""RelayComb Team's paired HTTP transport. Both TLS connections terminate on a trusted relay."""

import argparse
import asyncio
import hashlib
import os
import re
import ssl
import struct
import sys
import time


LOOPBACK = "127.0.0.1"
HEADER = struct.Struct("!II")  # browser request id, byte count
REQUEST_LIMIT = 81920
REPLY_LIMIT = 8 * 1024 * 1024
SECRET = re.compile(rb"[a-zA-Z0-9_-]{43}")
STATIC = re.compile(rb"/(?:[a-z][a-z0-9_-]{0,40}\.(?:js|css)|state|summary|archive/[0-9]{1,18})?")
FAILURE = b"HTTP/1.0 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n"
FAILURES = (ValueError, OSError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError)


def require(condition):
    if not condition:
        raise ValueError("Invalid RelayComb session")


def address(value):
    host, _, port = value.rpartition(":")
    require(0 < len(host) <= 253 and re.fullmatch(r"[0-9]{1,5}", port) and 0 < int(port) <= 65535)
    require(all(re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?", s) for s in host.split(".")))
    return host, int(port)


async def header(reader, limit):
    key, length = HEADER.unpack(await reader.readexactly(HEADER.size))
    require(key and 0 < length <= limit)
    return key, length


async def send(writer, key, data):
    # One write per frame, even when multiple browser requests complete concurrently.
    writer.write(HEADER.pack(key, len(data)) + data)
    await writer.drain()


async def request(reader, port):
    """Canonicalize on both ends. No opaque TCP stream, forwarding headers or URL authority."""
    raw = await reader.readuntil(b"\r\n\r\n")
    require(len(raw) <= 16384)
    first, *lines = raw[:-4].split(b"\r\n")
    method, path, protocol = first.split(b" ")
    require(protocol in (b"HTTP/1.1", b"HTTP/1.0"))
    require((method == b"GET" and STATIC.fullmatch(path)) or (method == b"POST" and path == b"/command"))
    fields = {}
    for line in lines:
        name, sep, value = line.partition(b":")
        name = name.lower()
        require(sep and re.fullmatch(rb"[a-z0-9-]+", name) and name not in fields)
        require(not re.search(rb"[\x00-\x08\x0a-\x1f\x7f]", value))
        fields[name] = value.strip()
    require(not {"transfer-encoding", "upgrade", "expect"}.intersection(fields))
    authority = f"{LOOPBACK}:{port}".encode()
    require(fields.get(b"host") == authority)
    origin = b"http://" + authority
    if b"origin" in fields or method == b"POST":
        require(fields.get(b"origin") == origin)
    size = fields.get(b"content-length", b"0")
    require(re.fullmatch(rb"[0-9]{1,5}", size))
    length = int(size)
    if method == b"POST":
        require(0 < length <= 65536 and fields.get(b"content-type", b"").split(b";")[0] == b"application/json")
    else:
        require(not length)
    clean = [method + b" " + path + b" HTTP/1.0", b"Host: " + authority, b"Connection: close"]
    for field in (b"origin", b"authorization", b"if-none-match", b"content-type", b"content-length"):
        if field in fields:
            clean.append(field + b": " + fields[field])
    return b"\r\n".join(clean) + b"\r\n\r\n" + await reader.readexactly(length)


async def forward(payload, port):
    packet = asyncio.StreamReader()
    packet.feed_data(payload)
    packet.feed_eof()
    require(await request(packet, port) == payload and packet.at_eof())
    reader, writer = await asyncio.open_connection(LOOPBACK, port)
    try:
        writer.write(payload)
        await writer.drain()
        raw = await reader.readuntil(b"\r\n\r\n")
        require(raw.startswith((b"HTTP/1.0 ", b"HTTP/1.1 ")))
        lengths = re.findall(rb"(?im)^content-length: (\d{1,9})\r$", raw)
        if not lengths and raw.split(b" ", 2)[1] == b"304":
            return raw
        require(len(lengths) == 1 and int(lengths[0]) + len(raw) <= REPLY_LIMIT)
        return raw + await reader.readexactly(int(lengths[0]))
    finally:
        writer.close()


class Link:
    """One multiplexed TLS stream per side, with bounded outstanding work."""

    def __init__(self, reader, writer, port, limit):
        self.reader, self.writer, self.port = reader, writer, port
        self.limit = limit
        self.work = set()
        self.clients = set()
        self.pending = {}
        self.sequence = 0

    async def browser(self, reader, writer):
        task = asyncio.current_task()
        self.clients.add(task)
        try:
            require(len(self.clients) <= self.limit * 2)
            data = await asyncio.wait_for(request(reader, self.port), 10)
            require(len(self.pending) < self.limit and len(data) <= REQUEST_LIMIT)
            self.sequence = self.sequence % 0xFFFFFFFF + 1
            key = self.sequence
            response = asyncio.get_running_loop().create_future()
            self.pending[key] = response
            await send(self.writer, key, data)
            try:
                writer.write(await asyncio.wait_for(response, 125))
            except asyncio.TimeoutError:
                self.writer.close()
                raise
            await writer.drain()
        except FAILURES:
            writer.write(FAILURE)
        finally:
            self.clients.discard(task)
            writer.close()

    async def receive(self):
        while True:
            key, length = await header(self.reader, REPLY_LIMIT)
            require(key in self.pending)
            data = await self.reader.readexactly(length)
            future = self.pending.pop(key)
            if not future.done():
                future.set_result(data)

    async def respond(self, key, data):
        try:
            reply = await asyncio.wait_for(forward(data, self.port), 120)
        except FAILURES:
            reply = FAILURE
        try:
            await send(self.writer, key, reply)
        except OSError:
            self.writer.close()

    async def host(self):
        while True:
            key, length = await header(self.reader, REQUEST_LIMIT)
            data = await self.reader.readexactly(length)
            require(len(self.work) < self.limit)
            task = asyncio.create_task(self.respond(key, data))
            self.work.add(task)
            task.add_done_callback(self.work.discard)

    async def close(self):
        self.writer.close()
        tasks = self.clients | self.work
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self.pending.clear()


async def connect(role, server, port, token):
    require(role in ("host", "join") and SECRET.fullmatch(token) and 1024 <= port <= 65535)
    domain, remote = address(server)
    # Honour an operator-supplied CA bundle also on Python builds linked with LibreSSL.
    tls = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE") or None)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    reader, writer = await asyncio.wait_for(
        asyncio.open_connection(domain, remote, ssl=tls, server_hostname=domain), 12
    )
    try:
        writer.write(f"RC1 {role} {port} ".encode() + token + b"\n")
        await writer.drain()
        result = await asyncio.wait_for(reader.readline(), 8)
        match = re.fullmatch(rb"OK ([1-9]|1[0-6])\n", result)
        require(match)
        return Link(reader, writer, port, int(match[1]))
    except BaseException:
        writer.close()
        raise


async def endpoint(role, server, port, token):
    if role == "join":
        # Reserve the local port before using the host's active invitation.
        def accept(reader, writer):
            return link.browser(reader, writer)

        async with await asyncio.start_server(accept, LOOPBACK, port, start_serving=False) as listener:
            link = await connect(role, server, port, token)
            try:
                await listener.start_serving()
                print("READY", flush=True)
                await link.receive()
            finally:
                await link.close()
    else:
        link = await connect(role, server, port, token)
        try:
            print("READY", flush=True)
            await link.host()
        finally:
            await link.close()


async def client(args):
    # stdin belongs to the launching app. EOF revokes the live link.
    token = sys.stdin.buffer.readline(45)
    require(token.endswith(b"\n"))
    loop = asyncio.get_running_loop()
    task = asyncio.create_task(endpoint(args.mode, args.server, args.port, token[:-1]))
    del token

    def stop():
        loop.remove_reader(sys.stdin.fileno())
        task.cancel()

    loop.add_reader(sys.stdin.fileno(), stop)
    try:
        await task
    except asyncio.CancelledError:
        pass
    finally:
        loop.remove_reader(sys.stdin.fileno())


class Rate:
    def __init__(self, count):
        self.count = self.available = count
        self.at = time.monotonic()

    def take(self):
        now = time.monotonic()
        self.available = min(self.count, self.available + (now - self.at) * self.count)
        self.at = now
        require(self.available >= 1)
        self.available -= 1


class Room:
    def __init__(self, port, writer, rate):
        self.port = port
        self.host = writer
        self.join = None
        self.pending = set()
        self.rate = Rate(rate)


class Relay:
    """No outbound connections. A pair is destroyed as soon as either side leaves."""

    def __init__(self, max_sessions, timeout, rate, concurrency):
        require(1 <= max_sessions <= 512 and 1 <= timeout <= 86400)
        require(1 <= rate <= 1000 and 1 <= concurrency <= 16)
        self.maximum, self.timeout, self.rate, self.limit = max_sessions, timeout, rate, concurrency
        self.arrivals = Rate(max(2, rate))
        self.rooms = {}
        self.connected = 0

    async def accept(self, reader, writer):
        self.connected += 1
        paired = None
        try:
            require(self.connected <= 2 * self.maximum + 2)
            self.arrivals.take()
            hello = await asyncio.wait_for(reader.readline(), min(self.timeout, 8))
            version, role, port, token = hello[:-1].split(b" ")
            require(hello.endswith(b"\n") and version == b"RC1" and role in (b"host", b"join"))
            require(SECRET.fullmatch(token) and re.fullmatch(rb"\d{4,5}", port) and 1024 <= int(port) <= 65535)
            key = hashlib.sha256(token).digest()
            del token, hello
            host = role == b"host"
            if host:
                require(key not in self.rooms and len(self.rooms) < self.maximum)
                room = self.rooms[key] = Room(port, writer, self.rate)
            else:
                room = self.rooms.get(key)
                require(room and room.join is None and room.port == port)
                room.join = writer
            paired = key
            writer.write(f"OK {self.limit}\n".encode())
            await writer.drain()
            while True:
                await asyncio.wait_for(self.transfer(reader, room, host), self.timeout)
        except FAILURES:
            pass
        finally:
            self.connected -= 1
            if paired is not None and self.rooms.get(paired) is room:
                del self.rooms[paired]
                room.host.close()
                if room.join:
                    room.join.close()
            writer.close()

    async def transfer(self, reader, room, host):
        number, length = await header(reader, REPLY_LIMIT if host else REQUEST_LIMIT)
        require(room.join is not None)
        if host:
            require(number in room.pending)
            room.pending.remove(number)
            peer = room.join
        else:
            room.rate.take()
            require(number not in room.pending and len(room.pending) < self.limit)
            room.pending.add(number)
            peer = room.host
        peer.write(HEADER.pack(number, length))
        while length:
            data = await reader.readexactly(min(length, 65536))
            peer.write(data)
            await peer.drain()
            length -= len(data)

    async def listen(self, host, port, cert, key):
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.minimum_version = ssl.TLSVersion.TLSv1_2
        tls.load_cert_chain(cert, key, password=lambda: b"")
        return await asyncio.start_server(
            self.accept,
            host,
            port,
            ssl=tls,
            ssl_handshake_timeout=min(8, self.timeout),
            backlog=min(128, self.maximum * 2 + 2),
        )


async def serve(args):
    relay = Relay(args.max_sessions, args.timeout, args.rate, args.concurrency)
    host, port = address(args.listen)
    async with await relay.listen(host, port, args.cert, args.key) as server:
        print("READY", flush=True)
        await server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description="Trusted RelayComb Team TLS relay")
    modes = parser.add_subparsers(dest="mode", required=True)
    for role in ("host", "join"):
        cmd = modes.add_parser(role)
        cmd.add_argument("server", metavar="HOST:PORT")
        cmd.add_argument("port", type=int, metavar="PORT")
    cmd = modes.add_parser("serve")
    cmd.add_argument("--listen", required=True, metavar="HOST:PORT")
    cmd.add_argument("--cert", required=True)
    cmd.add_argument("--key", required=True)
    cmd.add_argument("--max-sessions", type=int, default=16)
    cmd.add_argument("--timeout", type=int, default=900, help="idle timeout in seconds")
    cmd.add_argument(
        "--rate", type=int, default=60, help="requests per second per pair and connections per second"
    )
    cmd.add_argument("--concurrency", type=int, default=8, help="active requests per pair, 1–16")
    args = parser.parse_args()
    try:
        asyncio.run(serve(args) if args.mode == "serve" else client(args))
    except KeyboardInterrupt:
        pass
    except FAILURES:
        sys.exit("RelayComb connection unavailable or closed.")


if __name__ == "__main__":
    main()
