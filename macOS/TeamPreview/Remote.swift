import SwiftUI

enum RelayKind: String, CaseIterable {
    case ssh = "SSH"
    case tls = "TLS 中继"

    func accepts(_ target: String) -> Bool {
        switch self {
        case .ssh:
            return target.wholeMatch(of: #/[a-zA-Z][a-zA-Z0-9_.-]{0,62}/#) != nil
        case .tls:
            let pair = target.split(separator: ":", omittingEmptySubsequences: false)
            guard pair.count == 2, pair[0].count <= 253,
                  let number = UInt16(pair[1]), number > 0, String(number) == pair[1] else { return false }
            return pair[0].split(separator: ".", omittingEmptySubsequences: false).allSatisfy {
                $0.wholeMatch(of: #/[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?/#) != nil
            }
        }
    }
}

struct RelayInvite {
    let port: Int
    let token: String
    var value: String { "relaycomb-team:\(port):\(token)" }

    init?(port: Int, token: String) {
        guard (1024...65535).contains(port),
              token.wholeMatch(of: #/[a-zA-Z0-9_-]{43}/#) != nil else { return nil }
        self.port = port
        self.token = token
    }

    init?(_ value: String) {
        let parts = value.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0] == "relaycomb-team",
              let port = Int(parts[1]), String(port) == parts[1] else { return nil }
        self.init(port: port, token: String(parts[2]))
    }
}

enum RelayFailure: String, Error {
    case connection = "SSH 连接失败。请检查别名、免交互登录和已信任的主机密钥。"
    case tunnel = "无法建立转发。端口可能已被占用，或服务器禁止转发。"
    case tls = "TLS 中继连接失败。请检查地址、证书、端口占用和邀请是否有效。"
    case grant = "托管授权失败，请确认本机项目正在运行。"
    case invite = "远程项目未响应，请核对中转地址和邀请，并确认主机仍在托管。"
}

// Each project owns a private transport. A successful SSH login alone does
// not establish the requested port: wait for an explicit mux forwarding ACK.
@MainActor final class ProjectRelay {
    let kind: RelayKind
    let target: String
    let hosting: Bool
    var onDisconnect: (() -> Void)?
    private var connected = false
    private var master: Process?
    private var forwarder: Process?
    private var controlDir: URL?
    private var input: Pipe?
    private var ready = false

    init(kind: RelayKind, target: String, hosting: Bool) {
        self.kind = kind
        self.target = target
        self.hosting = hosting
    }

    private static let flags = [
        "-NT", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
        "-o", "PasswordAuthentication=no", "-o", "KbdInteractiveAuthentication=no",
        "-o", "ForwardAgent=no", "-o", "ForwardX11=no", "-o", "ExitOnForwardFailure=yes",
        "-o", "PermitLocalCommand=no", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=10",
        "-o", "ServerAliveCountMax=2", "-o", "GatewayPorts=no"
    ]

    private func sshArgs(socket: String, port: Int, forward: Bool) -> [String] {
        let binding = "127.0.0.1:\(port):127.0.0.1:\(port)"
        let options = forward
            ? ["-F", "/dev/null", "-O", "forward", hosting ? "-R" : "-L", binding]
            : ["-o", "ControlMaster=yes", "-o", "ControlPersist=no", "-o", "ClearAllForwardings=yes"]
        return Self.flags + ["-S", socket] + options + ["--", target]
    }

    private func tlsArgs(script: String, port: Int) -> [String] {
        ["-ISB", script, hosting ? "host" : "join", target, String(port)]
    }

    private func launch(_ task: Process, executable: String, args: [String], primary: Bool) throws {
        task.executableURL = URL(fileURLWithPath: executable)
        task.arguments = args
        task.environment = ProcessInfo.processInfo.environment.filter {
            ["PATH", "HOME", "SSH_AUTH_SOCK", "LANG", "USER", "LOGNAME", "TMPDIR"].contains($0.key)
        }
        if kind == .ssh {
            task.standardInput = FileHandle.nullDevice
            task.standardOutput = FileHandle.nullDevice
        }
        task.standardError = FileHandle.nullDevice
        if primary {
            master = task
            task.terminationHandler = { [weak self] process in
                DispatchQueue.main.async {
                    guard let self, self.master === process, self.connected else { return }
                    let notify = self.onDisconnect
                    self.stop()
                    notify?()
                }
            }
        } else {
            forwarder = task
        }
        try task.run()
    }

    func start(_ invite: RelayInvite) async throws {
        guard !CommandLine.arguments.contains("--check-sample"), kind.accepts(target) else {
            throw RelayFailure.invite
        }
        defer { if !connected { stop() } }
        let process = Process()
        if kind == .ssh {
            let dir = URL(fileURLWithPath: "/private/tmp/rc-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false,
                                                     attributes: [.posixPermissions: 0o700])
            controlDir = dir
            let socket = dir.appendingPathComponent("ctl").path
            try launch(process, executable: "/usr/bin/ssh",
                       args: sshArgs(socket: socket, port: invite.port, forward: false), primary: true)
            try await waitUntil(.connection) { FileManager.default.fileExists(atPath: socket) }
            let forward = Process()
            try launch(forward, executable: "/usr/bin/ssh",
                       args: sshArgs(socket: socket, port: invite.port, forward: true), primary: false)
            try await waitUntil(.tunnel) { !forward.isRunning }
            guard forward.terminationStatus == 0 else { throw RelayFailure.tunnel }
            forwarder = nil
        } else {
            let pipe = Pipe(), output = Pipe()
            input = pipe
            process.standardInput = pipe
            process.standardOutput = output
            let script = Bundle.main.resourceURL!.appendingPathComponent("src/fs_team_tunnel.py").path
            guard let python = ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"]
                .first(where: FileManager.default.isExecutableFile(atPath:)) else { throw RelayFailure.tls }
            try launch(process, executable: python, args: tlsArgs(script: script, port: invite.port), primary: true)
            try pipe.fileHandleForWriting.write(contentsOf: Data((invite.token + "\n").utf8))
            DispatchQueue.global(qos: .utility).async { [weak self] in
                let ok = output.fileHandleForReading.readData(ofLength: 6) == Data("READY\n".utf8)
                DispatchQueue.main.async { [weak self] in self?.ready = ok }
            }
            try await waitUntil(.tls) { ready }
        }
        guard master === process, process.isRunning else { throw RelayFailure.invite }
        connected = true
    }

    private func waitUntil(_ failure: RelayFailure, condition: () -> Bool) async throws {
        // The TLS helper allows 12 s to connect and another 8 s for its handshake.
        for _ in 0..<(kind == .tls ? 220 : 130) {
            guard master?.isRunning == true, !Task.isCancelled else { throw failure }
            if condition() { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw failure
    }

    func stop() {
        connected = false
        onDisconnect = nil
        try? input?.fileHandleForWriting.close()
        input = nil
        for process in [forwarder, master].compactMap({ $0 }) where process.isRunning { process.terminate() }
        forwarder = nil
        master = nil
        if let controlDir { try? FileManager.default.removeItem(at: controlDir) }
        controlDir = nil
    }

    static func checkOffline() -> Bool {
        let token = String(repeating: "z", count: 43)
        guard let invitation = RelayInvite("relaycomb-team:45678:" + token),
              RelayInvite(invitation.value + ":host") == nil, RelayInvite("relaycomb-team:0:" + token) == nil,
              !RelayKind.ssh.accepts("-F"), !RelayKind.ssh.accepts("host user"), RelayKind.ssh.accepts("home-1"),
              RelayKind.tls.accepts("relay.example.org:443"), !RelayKind.tls.accepts("host/a:44") else { return false }
        for hosting in [true, false] {
            let relay = ProjectRelay(kind: .ssh, target: "sample", hosting: hosting)
            let args = relay.sshArgs(socket: "sample", port: invitation.port, forward: true)
            guard args.contains(hosting ? "-R" : "-L"), args.contains("127.0.0.1:45678:127.0.0.1:45678"),
                  args.contains("ExitOnForwardFailure=yes"), args.contains("BatchMode=yes"),
                  args.contains("StrictHostKeyChecking=yes"), args.contains("ForwardAgent=no"),
                  !args.joined().contains(token) else { return false }
            let tls = ProjectRelay(kind: .tls, target: "relay.example.org:443", hosting: hosting)
            guard tls.tlsArgs(script: "helper", port: invitation.port) ==
                ["-ISB", "helper", hosting ? "host" : "join", "relay.example.org:443", "45678"] else { return false }
        }
        return true
    }
}
