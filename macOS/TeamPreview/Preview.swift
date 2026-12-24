import CryptoKit
import SwiftUI
import WebKit

private let checkingSample = CommandLine.arguments.contains("--check-sample")

// Only these four opaque identifiers can cross the local page's restoration bridge.
private struct TeamViewState: Codable, Equatable {
    let id, tab, selected, person: String

    var valid: Bool {
        guard id.utf8.count <= 21, tab.utf8.count <= 8, selected.utf8.count <= 32, person.utf8.count <= 40,
              id.range(of: #"\AT-[0-9]{1,19}\z"#, options: .regularExpression) != nil,
              ["graph", "history", "recipe"].contains(tab) else { return false }
        func node(_ key: String) -> Bool {
            ["lead", "pm", "design", "approve", "tech", "handoff", "core", "ui", "integrate", "qa",
             "review", "release", "impact", "art", "change", "chat", "claude", "agy"].contains(key)
                || key.range(of: #"\Arole_[0-9a-f]{12}\z"#, options: .regularExpression) != nil
        }
        guard selected.isEmpty || node(selected) else { return false }
        if person.isEmpty { return true }
        let parts = person.components(separatedBy: ".")
        return parts.count == 2 && node(parts[0]) && ["claude", "agy"].contains(parts[1])
    }

    static func message(_ body: Any) -> Self? {
        guard let fields = body as? [String: String], fields.count == 4,
              let id = fields["id"], let tab = fields["tab"],
              let selected = fields["selected"], let person = fields["person"] else { return nil }
        let state = Self(id: id, tab: tab, selected: selected, person: person)
        return state.valid ? state : nil
    }
}

private struct SavedProject: Codable {
    let path, volume: String
    let inode: UInt64
    var view: TeamViewState?

    // Capture once when opened. A later save must never adopt a replacement directory.
    init?(_ root: URL) {
        let fm = FileManager.default
        guard root.isFileURL, root.path == root.standardizedFileURL.resolvingSymlinksInPath().path,
              let attrs = try? fm.attributesOfItem(atPath: root.path),
              attrs[.type] as? FileAttributeType == .typeDirectory,
              let number = attrs[.systemFileNumber] as? NSNumber,
              let values = try? root.resourceValues(forKeys: [.volumeUUIDStringKey, .volumeIsLocalKey]),
              values.volumeIsLocal == true, let uuid = values.volumeUUIDString, !uuid.isEmpty,
              fm.fileExists(atPath: root.appendingPathComponent(".git").path) else { return nil }
        path = root.path
        volume = uuid
        inode = number.uint64Value
    }

    func matches(_ root: URL) -> Bool {
        guard let found = SavedProject(root) else { return false }
        return path == found.path && volume == found.volume && inode == found.inode
    }
}

private struct WorkspaceSnapshot: Codable {
    let version: Int
    let projects: [SavedProject]
    let current, lastVisited: String?

    static var location: URL? {
        guard !checkingSample, let bundle = Bundle.main.bundleIdentifier else { return nil }
        return URL.applicationSupportDirectory.appending(component: bundle, directoryHint: .isDirectory)
            .appending(component: "workspace-v1.json")
    }

    static func read(_ file: URL) -> Self? {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: file.path),
              attrs[.type] as? FileAttributeType == .typeRegular,
              let size = attrs[.size] as? NSNumber, size.intValue <= 1_048_576,
              let data = try? Data(contentsOf: file),
              let value = try? JSONDecoder().decode(Self.self, from: data), value.version == 1 else { return nil }
        return value
    }

    func write(_ file: URL) throws {
        let fm = FileManager.default, folder = file.deletingLastPathComponent()
        try fm.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try JSONEncoder().encode(self).write(to: file, options: .atomic)
        try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }
}

private struct ProjectSummary: Decodable, Equatable {
    let running, queued, waiting, total, paused, remaining: Int
}

private enum SummaryState {
    case available(ProjectSummary), revoked, unavailable
}

private struct ShareRequest: Encodable {
    let op: String
    let allowRun: Bool?

    init(enable: Bool, allowRun: Bool = false) {
        op = enable ? "shareStart" : "shareStop"
        self.allowRun = enable ? allowRun : nil
    }
}

// Only the owning loopback process can receive this project's read request.
private final class SummaryReader: NSObject, URLSessionTaskDelegate {
    private let request: URLRequest
    private let client: URLSession
    private let port: Int

    init(port: Int, bearer: String) {
        self.port = port
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.connectionProxyDictionary = [:]
        config.timeoutIntervalForResource = 4
        client = URLSession(configuration: config)
        var read = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/summary")!)
        read.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
        read.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        request = read
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }

    func read() async -> SummaryState {
        guard let (data, response) = try? await client.data(for: request, delegate: self),
              let status = (response as? HTTPURLResponse)?.statusCode else { return .unavailable }
        if [401, 403, 410].contains(status) { return .revoked }
        guard status == 200, data.count < 4096,
              let summary = try? JSONDecoder().decode(ProjectSummary.self, from: data) else { return .unavailable }
        return .available(summary)
    }

    // Only the local host can grant a separate, revocable invitation.
    func share(_ enable: Bool, allowRun: Bool = false) async throws -> RelayInvite? {
        var command = request
        let origin = "http://127.0.0.1:\(port)"
        command.url = URL(string: origin + "/command")
        command.httpMethod = "POST"
        command.setValue(origin, forHTTPHeaderField: "Origin")
        command.setValue("application/json", forHTTPHeaderField: "Content-Type")
        command.httpBody = try JSONEncoder().encode(ShareRequest(enable: enable, allowRun: allowRun))
        guard let (body, response) = try? await client.data(for: command, delegate: self),
              (response as? HTTPURLResponse)?.statusCode == 200, body.count < 4096 else { throw RelayFailure.grant }
        if !enable { return nil }
        struct Grant: Decodable { let token: String }
        guard let grant = try? JSONDecoder().decode(Grant.self, from: body),
              request.value(forHTTPHeaderField: "Authorization") != "Bearer " + grant.token,
              let invite = RelayInvite(port: port, token: grant.token) else { throw RelayFailure.grant }
        return invite
    }

    func stop() { client.invalidateAndCancel() }
}

// One process, private WebKit data store, read-only status request and budget per project.
@MainActor private final class Session: ObservableObject, Identifiable {
    let id = UUID()
    let project: URL?
    var savedProject: SavedProject?
    weak var workspace: TeamWorkspace?
    private(set) var restored = false
    let remoteName: String?
    var remote: Bool { remoteName != nil }
    var sample: Bool { project == nil && !remote }
    var name: String { remoteName ?? project?.lastPathComponent ?? "离线示例" }
    @Published private(set) var hosting = false
    @Published private(set) var sharedUntil: Date?
    @Published private(set) var sharedExecution = false
    @Published private(set) var relay: ProjectRelay?
    @Published var relayNotice = ""
    private var invitationStamp: Int?
    @Published private(set) var browser: Workbench.Browser?
    @Published private(set) var error = ""
    @Published private(set) var calls = 0
    @Published private(set) var summary: ProjectSummary?
    @Published private(set) var unavailable = false
    private var reader: SummaryReader?
    private var polling: Task<Void, Never>?
    private var missed = 0
    private var child: Process?
    private var parentPipe: Pipe?
    private let runner = DispatchQueue(label: "app.relaycomb.team.host", qos: .userInitiated)

    init(project: URL?, remoteName: String? = nil, restoring saved: SavedProject? = nil) {
        self.project = project
        self.remoteName = remoteName
        savedProject = saved ?? project.flatMap(SavedProject.init)
        restored = saved != nil
    }

    var sampleProcess: Process? { checkingSample ? child : nil }

    // The session owns the poller, not a transient list row or the selected tab.
    private func watch(_ endpoint: SummaryReader) {
        polling?.cancel()
        reader = endpoint
        missed = 0
        polling = Task { [weak self] in
            while !Task.isCancelled, self?.reader === endpoint {
                let state = await endpoint.read()
                guard !Task.isCancelled, self?.reader === endpoint else { return }
                self?.update(state)
                if let end = self?.sharedUntil, end <= Date(), self?.hosting == true {
                    await self?.stopHosting(expired: true)
                }
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    private func update(_ state: SummaryState) {
        if case .available(let value) = state {
            missed = 0
            if summary != value { summary = value }
            if unavailable { unavailable = false }
            return
        }
        if !unavailable { unavailable = true }
        guard remote else { return }
        missed += 1
        if case .revoked = state {
            disconnect("主机已撤销授权或邀请已过期。请向主机申请新邀请。")
        } else if missed >= 3 {
            disconnect("连续三次未能连接主机，已断开本机通道。请确认主机仍在托管后重新连接。")
        }
    }

    private func disconnect(_ message: String) {
        clearHost()
        error = message
    }

    static func checkRecovery() -> Bool {
        guard checkingSample else { return false }
        let demo = Session(project: nil, remoteName: "模拟远程")
        demo.update(.unavailable)
        demo.update(.unavailable)
        guard demo.error.isEmpty && demo.unavailable else { return false }
        demo.update(.available(ProjectSummary(running: 0, queued: 0, waiting: 0, total: 0, paused: 0, remaining: 0)))
        demo.update(.unavailable)
        guard demo.error.isEmpty else { return false }
        demo.update(.revoked)
        let lost = Session(project: nil, remoteName: "模拟失联")
        for _ in 0..<3 { lost.update(.unavailable) }
        return !demo.error.isEmpty && !lost.error.isEmpty
    }

    private func clearHost() {
        polling?.cancel()
        polling = nil
        clearInvitation()
        reader?.stop()
        reader = nil
        browser?.shutdown()
        browser = nil
        relay?.stop()
        relay = nil
        hosting = false
        sharedUntil = nil
        sharedExecution = false
        summary = nil
        unavailable = false
    }

    func host(_ tunnel: ProjectRelay, allowRun: Bool) async throws -> RelayInvite {
        guard project != nil, !remote, !checkingSample, tunnel.hosting, relay == nil,
              let reader, child?.isRunning == true else { throw RelayFailure.grant }
        relay = tunnel
        relayNotice = ""
        do {
            let expires = Date().addingTimeInterval(8 * 3600)
            guard let invite = try await reader.share(true, allowRun: allowRun),
                  relay === tunnel else { throw RelayFailure.grant }
            try await tunnel.start(invite)
            guard relay === tunnel else { tunnel.stop(); throw RelayFailure.grant }
            sharedExecution = allowRun
            sharedUntil = expires
            hosting = true
            tunnel.onDisconnect = { [weak self, weak tunnel] in
                Task {
                    guard let self, self.relay === tunnel, self.hosting else { return }
                    await self.stopHosting(lost: true)
                }
            }
            return invite
        } catch {
            if relay === tunnel { await stopHosting() }
            throw error
        }
    }

    func stopHosting(lost: Bool = false, expired: Bool = false) async {
        guard !remote, let relay, let reader else { return }
        clearInvitation()
        relay.stop()
        hosting = false
        sharedUntil = nil
        sharedExecution = false
        var notice = lost ? "中继断开，邀请已失效。本机任务仍在运行。" : ""
        if expired { notice = "8 小时授权已到期，托管已停止。本机任务继续运行，远程开发需重新托管并发出新邀请。" }
        do { _ = try await reader.share(false) }
        catch {
            guard self.relay === relay else { return }
            do { _ = try await reader.share(false) }
            catch { notice = "通道已关闭，但未能确认撤销邀请。请关闭此项目以终止本机授权。" }
        }
        guard self.relay === relay else { return }
        self.relay = nil
        relayNotice = notice
    }

    func copyInvitation(_ invite: RelayInvite) -> Bool {
        guard hosting, project != nil, let sharedUntil, sharedUntil > Date() else { return false }
        let board = NSPasteboard.general
        board.prepareForNewContents(with: .currentHostOnly)
        let item = NSPasteboardItem()
        item.setString(invite.value, forType: .string)
        item.setData(Data(), forType: .init("org.nspasteboard.ConcealedType"))
        guard board.writeObjects([item]) else { return false }
        let stamp = board.changeCount
        invitationStamp = stamp
        DispatchQueue.main.asyncAfter(deadline: .now() + 120) { [weak self] in
            if self?.invitationStamp == stamp { self?.clearInvitation() }
        }
        return true
    }

    private func clearInvitation() {
        guard let stamp = invitationStamp else { return }
        invitationStamp = nil
        let board = NSPasteboard.general
        if board.changeCount == stamp { board.clearContents() }
    }

    func join(_ tunnel: ProjectRelay, invite: RelayInvite) async throws {
        guard remote, !tunnel.hosting, !checkingSample else { throw RelayFailure.invite }
        relay = tunnel
        try await tunnel.start(invite)
        guard relay === tunnel else { tunnel.stop(); throw RelayFailure.invite }
        tunnel.onDisconnect = { [weak self] in
            self?.disconnect("与主机的连接已断开。请确认托管状态和邀请有效期，再重新连接。")
        }
        let reader = SummaryReader(port: invite.port, bearer: invite.token)
        self.reader = reader
        guard case .available(let summary) = await reader.read(), relay === tunnel,
              let url = URL(string: "http://127.0.0.1:\(invite.port)/#\(invite.token)") else {
            throw RelayFailure.invite
        }
        self.summary = summary
        watch(reader)
        browser = Workbench.Browser(endpoint: url, port: invite.port)
    }

    func stop() {
        clearHost()
        child = nil
        try? parentPipe?.fileHandleForWriting.close()
        parentPipe = nil
    }

    static var launchPath: String {
        "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:" +
            FileManager.default.homeDirectoryForCurrentUser.path + "/.local/bin"
    }
    static func tools(on path: String) -> [String] {
        [("claude", "Claude Code"), ("agy", "Antigravity")].compactMap { binary, name in
            let found = path.split(separator: ":").contains { folder in
                let file = String(folder) + "/" + binary
                var dir: ObjCBool = false
                return FileManager.default.fileExists(atPath: file, isDirectory: &dir)
                    && !dir.boolValue && FileManager.default.isExecutableFile(atPath: file)
            }
            return found ? name : nil
        }
    }

    func open(budget: Int = 0) {
        guard !remote, !checkingSample || (project == nil && budget == 0) else { return }
        if let project, let savedProject, !savedProject.matches(project) {
            relayNotice = "项目目录已移动或更换。请关闭项目并重新选择可信的 Git 根目录。"
            return
        }
        let path = Self.launchPath
        if budget > 0 && Self.tools(on: path).isEmpty {
            relayNotice = "未找到 Claude Code 或 Antigravity。当前会话已保留，请安装并登录至少一种工具后重新检测。"
            return
        }
        stop()
        calls = budget
        error = ""
        let task = Process(), parent = Pipe(), answer = Pipe()
        child = task
        parentPipe = parent
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = path
        env.removeValue(forKey: "RELAYCOMB_CONFIG_DIR")
        task.environment = env
        task.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        let entry = Bundle.main.resourceURL!.appendingPathComponent("src/fs_team_preview.py")
        task.arguments = ["python3", "-ISB", entry.path] + (project.map { [$0.path, String(budget)] } ?? [])
        task.currentDirectoryURL = Bundle.main.resourceURL!
        task.standardInput = parent
        task.standardOutput = answer
        task.standardError = FileHandle.nullDevice
        // Serialize restarts only within this project, so its store lock is released first.
        runner.async {
            do {
                try task.run()
                let line = String(decoding: answer.fileHandleForReading.availableData, as: UTF8.self)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                DispatchQueue.main.async {
                    guard self.child === task else { return }
                    if let url = URL(string: line), url.host == "127.0.0.1", url.scheme == "http",
                       url.user == nil, url.password == nil, url.query == nil, url.path == "/",
                       let port = url.port, (1...65535).contains(port),
                       let token = url.fragment, !token.isEmpty {
                        if checkingSample { print("PASS · sample service ready") }
                        self.watch(SummaryReader(port: port, bearer: token))
                        self.browser = Workbench.Browser(endpoint: url, port: port, local: self.project == nil ? nil : self)
                        self.restored = self.project != nil
                    } else {
                        self.error = [
                            "tools": "请安装并登录至少一款工具（Claude Code 或 Antigravity CLI），或关闭执行后重试。",
                            "project": "请选择含有提交记录的 Git 根目录，并关闭该项目的其他工作台。",
                            "git": "请安装 Git 或 Xcode 命令行工具后重试。"
                        ][line] ?? "请检查 Python 3、Git 和本机目录权限后重试。"
                        try? self.parentPipe?.fileHandleForWriting.close()
                        if checkingSample { print(self.error) }
                    }
                }
                task.waitUntilExit()
            } catch { }
            DispatchQueue.main.async {
                guard self.child === task else { return }
                self.stop()
                if self.error.isEmpty { self.error = "本机工作台已停止。请检查 Python 3 和 Git 后重新打开。" }
            }
        }
    }
}

@MainActor private final class TeamWorkspace: ObservableObject {
    @Published private(set) var sessions: [Session] = []
    @Published private(set) var current: Session?
    @Published var picking = false
    private(set) var lastVisited: UUID?
    private var lastLocal: String?
    private let snapshot: URL?
    private var connecting: Session?
    private var confirmingClose = false
    private var terminating = false
    var projects: [Session] { sessions.filter { !$0.sample } }

    init(snapshot: URL? = WorkspaceSnapshot.location) {
        self.snapshot = snapshot
    }

    func restore() {
        guard sessions.isEmpty, let snapshot, let state = WorkspaceSnapshot.read(snapshot) else { return }
        var seen = Set<String>()
        for var item in state.projects {
            guard item.path.hasPrefix("/"), !item.path.contains("\0") else { continue }
            let root = URL(fileURLWithPath: item.path, isDirectory: true)
            guard item.matches(root), seen.insert("\(item.volume):\(item.inode)").inserted else { continue }
            if item.view?.valid == false { item.view = nil }
            let session = Session(project: root, restoring: item)
            session.workspace = self
            sessions.append(session)
            if state.current == item.path { current = session }
            if state.lastVisited == item.path {
                lastVisited = session.id
                lastLocal = item.path
            }
            session.open() // Always starts with zero calls and no relay.
        }
        if sessions.count != state.projects.count { save() }
    }

    func save() {
        guard let snapshot else { return }
        let state = WorkspaceSnapshot(version: 1, projects: sessions.compactMap(\.savedProject),
                                      current: current?.savedProject?.path, lastVisited: lastLocal)
        do { try state.write(snapshot) }
        catch { NSLog("RelayComb Team could not save the workspace for next launch.") }
    }

    var exitDetails: String? {
        let active = sessions.filter { $0.browser != nil || $0.error.isEmpty }
        guard !active.isEmpty || connecting != nil else { return nil }
        let local = active.filter { $0.project != nil }
        let hosts = local.filter { $0.relay != nil }.count
        let remote = active.filter(\.remote).count + (connecting == nil ? 0 : 1)
        let samples = active.filter(\.sample).count
        var lines: [String] = []
        if !local.isEmpty {
            let running = local.compactMap { $0.summary?.running }.reduce(0, +)
            let queued = local.compactMap { $0.summary?.queued }.reduce(0, +)
            let counts = local.allSatisfy { $0.summary != nil && !$0.unavailable }
                ? "（\(running) 项运行，\(queued) 项排队）" : ""
            lines.append("\(local.count) 个本机项目\(counts)将停止执行。已登记的需求仍保存在本机。")
            lines.append("下次启动会尝试重新打开原目录中的项目。继续执行前需重新开启调用。")
        }
        if hosts > 0 { lines.append("\(hosts) 个项目的托管和邀请将失效，控制端会断开。") }
        if remote > 0 { lines.append("\(remote) 个远程连接将断开，主机任务继续运行。") }
        if samples > 0 { lines.append("离线示例会重置。") }
        lines.append("所有未提交的草稿会丢失。")
        return lines.joined(separator: "\n")
    }

    func confirmClose(quitting: Bool) -> Bool {
        guard !terminating, let details = exitDetails, !checkingSample else { return true }
        guard !confirmingClose else { return false }
        confirmingClose = true
        defer { confirmingClose = false }
        let alert = NSAlert()
        alert.messageText = quitting ? "退出 RelayComb Team？" : "关闭整个工作台窗口？"
        alert.informativeText = details
        alert.addButton(withTitle: "取消").keyEquivalent = "\r"
        alert.addButton(withTitle: quitting ? "停止并退出" : "停止并关闭").hasDestructiveAction = true
        guard alert.runModal() == .alertSecondButtonReturn else { return false }
        terminating = quitting
        return true
    }

    func join(_ tunnel: ProjectRelay, invite: RelayInvite, replacing previous: Session? = nil) async throws {
        guard connecting == nil, !checkingSample else { throw RelayFailure.invite }
        let session = Session(project: nil, remoteName: "远程 · \(tunnel.target) · \(invite.port)")
        connecting = session
        defer { connecting = nil }
        do {
            try await session.join(tunnel, invite: invite)
            guard connecting === session else { throw RelayFailure.invite }
            if let previous, previous.remote && previous.browser == nil { close(previous) }
            sessions.append(session)
            show(session)
        } catch {
            session.stop()
            throw error
        }
    }

    func show(_ session: Session?) {
        picking = false
        if let session { lastVisited = session.id }
        if let path = session?.savedProject?.path { lastLocal = path }
        current = session
        save()
    }

    func open(_ directory: URL? = nil, secondSample: Bool = false) {
        guard !checkingSample || directory == nil else { return }
        let root = directory?.standardizedFileURL.resolvingSymlinksInPath()
        if !(checkingSample && secondSample), let existing = sessions.first(where: {
            if $0.remote { return false }
            if $0.project?.path == root?.path { return true }
            guard let root, let url = $0.project else { return false }
            // File identities also deduplicate case variants on case-insensitive volumes.
            guard let lhs = try? url.resourceValues(forKeys: [.fileResourceIdentifierKey]).fileResourceIdentifier,
                  let rhs = try? root.resourceValues(forKeys: [.fileResourceIdentifierKey]).fileResourceIdentifier else { return false }
            return lhs.isEqual(rhs)
        }) {
            show(existing)
            return
        }
        let session = Session(project: root)
        session.workspace = self
        sessions.append(session)
        show(session)
        session.open()
    }

    func choose() {
        guard !checkingSample else { return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = true
        panel.prompt = "打开项目"
        panel.message = "可选择多个可信的 Git 根目录。各项目独立运行，默认关闭模型调用，工作记录以明文保存在本机。"
        if panel.runModal() == .OK {
            for url in panel.urls { open(url) }
        }
    }

    func close(_ session: Session) {
        if current === session { current = nil }
        if lastVisited == session.id { lastVisited = nil }
        if lastLocal == session.savedProject?.path { lastLocal = nil }
        sessions.removeAll { $0 === session }
        session.stop()
        save()
    }

    func stopAll() {
        // The window is going away. Keep its last saved selection for next launch.
        connecting?.stop()
        connecting = nil
        for session in sessions { session.stop() }
        sessions.removeAll()
        lastVisited = nil
        lastLocal = nil
        current = nil
    }

    static func checkRestore() throws -> Bool {
        guard checkingSample, WorkspaceSnapshot.location == nil else { return false }
        let fm = FileManager.default
        let folder = fm.temporaryDirectory.resolvingSymlinksInPath().appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: folder) }
        let file = folder.appendingPathComponent("state/workspace-v1.json")
        let one = folder.appendingPathComponent("项目 A"), two = folder.appendingPathComponent("项目 B")
        for root in [one, two] {
            try fm.createDirectory(at: root.appendingPathComponent(".git"), withIntermediateDirectories: true)
        }
        let workspace = TeamWorkspace(snapshot: file)
        let first = Session(project: one), second = Session(project: two)
        workspace.sessions = [first, Session(project: nil), Session(project: nil, remoteName: "test"), second]
        guard let focus = TeamViewState.message(["id": "T-7", "tab": "history", "selected": "design",
                                                 "person": "design.agy"]),
              TeamViewState.message(["id": "T-7", "tab": "graph", "selected": "../", "person": ""]) == nil,
              TeamViewState.message(["id": "T-7", "tab": "graph", "selected": "", "person": "", "draft": "x"]) == nil
        else { return false }
        first.savedProject?.view = focus
        workspace.show(first)
        workspace.stopAll()
        workspace.restore()
        guard workspace.sessions.count == 2, let restored = workspace.current,
              restored.project?.path == one.path, restored.savedProject?.view == focus,
              workspace.sessions.allSatisfy({ $0.calls == 0 && $0.sampleProcess == nil && !$0.hosting }) else { return false }
        workspace.show(nil)
        workspace.stopAll()
        workspace.restore()
        guard workspace.current == nil, let recent = workspace.sessions.first,
              workspace.lastVisited == recent.id else { return false }
        // Replace the second folder at the same path before saving another change.
        try fm.moveItem(at: two, to: folder.appendingPathComponent("old"))
        try fm.createDirectory(at: two.appendingPathComponent(".git"), withIntermediateDirectories: true)
        workspace.show(recent)
        workspace.stopAll()
        workspace.restore()
        guard workspace.sessions.count == 1, let local = workspace.current, local.project?.path == one.path else { return false }
        workspace.close(local)
        workspace.restore()
        guard workspace.sessions.isEmpty else { return false }
        try Data("invalid".utf8).write(to: file)
        workspace.restore()
        return workspace.sessions.isEmpty
    }
}

// Keep WebKit under the translucent titlebar and reserve its actual height in CSS.
final class TeamWebView: WKWebView {
    static let barHeight: CGFloat = 52
    var reportWindowMode: ((Bool) -> Void)?
    private var reportedWindowMode: Bool?
    var minimumInset: CGFloat = 0 {
        didSet { if oldValue != minimumInset { updateInset() } }
    }
    private var appliedInset: Int?

    override func layout() {
        super.layout()
        syncWindowMode()
        updateInset()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        // Returning from the monitor may reattach the same view without a resize.
        reportedWindowMode = nil
        syncWindowMode()
        updateInset()
    }

    private func syncWindowMode() {
        // AppKit can reparent the hosting view during its full-screen transition.
        // Reconcile the live window after layout if a notification was missed.
        guard let window, reportWindowMode != nil else { return }
        let mode = window.styleMask.contains(.fullScreen)
        guard mode != reportedWindowMode else { return }
        reportedWindowMode = mode
        DispatchQueue.main.async { [weak self, weak window] in
            guard let self, let window, self.window === window,
                  window.styleMask.contains(.fullScreen) == mode else { return }
            self.reportWindowMode?(mode)
            self.updateInset()
        }
    }

    func documentReady() {
        appliedInset = -1
        updateInset()
    }

    private func updateInset() {
        guard let window, let appliedInset else { return }
        let overlap = convert(bounds, to: nil).maxY - window.contentLayoutRect.maxY
        let height = Int(max(overlap, safeAreaInsets.top, minimumInset).rounded(.up))
        guard height != appliedInset else { return }
        self.appliedInset = height
        evaluateJavaScript("document.documentElement.style.setProperty('--team-inset','\(height)px')")
    }
}

// Let the OS dictate directly into the focused field. No microphone access,
// shortcut emulation, or transcript forwarding is needed in the native app.
@MainActor private final class TeamDictation: NSObject, WKScriptMessageHandler {
    weak var view: TeamWebView?
    private let port: Int

    init(port: Int, controller: WKUserContentController) {
        self.port = port
        super.init()
        // The main page can request dictation, but cannot manufacture or reuse
        // the trusted click kept in WebKit's isolated client world.
        controller.addUserScript(WKUserScript(source: """
            (() => {
                let click = -Infinity;
                document.addEventListener('click', event => {
                    if (event.isTrusted && event.target.closest?.('[data-team-dictate]'))
                        click = performance.now();
                }, true);
                window.takeTeamDictationClick = () => {
                    const recent = performance.now() - click <= 1000;
                    click = -Infinity;
                    const field = document.activeElement;
                    return recent && document.hasFocus() && document.visibilityState === 'visible'
                        && field instanceof HTMLTextAreaElement && !field.disabled
                        && !field.readOnly && field.getClientRects().length > 0;
                };
            })();
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
        controller.add(self, name: "teamDictate")
    }

    private func active(_ web: TeamWebView) -> Bool {
        guard NSApp.isActive, let window = web.window, window.isKeyWindow,
              window.attachedSheet == nil, !web.isHiddenOrHasHiddenAncestor,
              !web.isLoading, let url = web.url else { return false }
        return url.scheme == "http" && url.host == "127.0.0.1" && url.port == port && url.path == "/"
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.name == "teamDictate", message.body as? String == "start",
              message.frameInfo.isMainFrame, origin.protocol == "http", origin.host == "127.0.0.1",
              origin.port == port, let web = view, message.webView === web, active(web) else { return }
        web.evaluateJavaScript("window.takeTeamDictationClick?.()", in: nil, in: .defaultClient) {
            [weak self, weak web] result in
            guard let self, let web, self.active(web) else { return }
            guard !checkingSample, (try? result.get()) as? Bool == true,
                  let focus = web.window?.firstResponder as? NSView,
                  focus === web || focus.isDescendant(of: web),
                  self.startFromEditMenu() else {
                web.evaluateJavaScript("window.teamDictationHelp?.()")
                return
            }
        }
    }

    private func startFromEditMenu() -> Bool {
        // AppKit exposes this system command in Edit, without a public
        // start-dictation selector. Only dispatch the exact enabled menu item.
        guard let edit = NSApp.mainMenu?.items.compactMap(\.submenu).first(where: {
            $0.items.contains { $0.action == #selector(NSText.copy(_:)) } ||
                ["Edit", "编辑", "編輯"].contains($0.title)
        }) else { return false }
        edit.update()
        guard let item = edit.items.first(where: {
            let title = $0.title.trimmingCharacters(in: CharacterSet(charactersIn: "… ."))
            return ["Start Dictation", "开始听写", "開始聽寫"].contains(title)
        }), item.isEnabled, !item.isHidden, let action = item.action else { return false }
        return NSApp.sendAction(action, to: item.target, from: item)
    }
}

@MainActor private final class TeamViewBridge: NSObject, WKScriptMessageHandler {
    private weak var session: Session?
    private let port: Int

    init(session: Session, port: Int, controller: WKUserContentController) {
        self.session = session
        self.port = port
        super.init()
        controller.add(self, name: "teamView")
        guard session.restored else { return }
        let encoded = session.savedProject?.view.flatMap { try? JSONEncoder().encode($0) }
        let json = encoded.map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        controller.addUserScript(WKUserScript(source: """
            if (location.origin === 'http://127.0.0.1:\(port)' && location.pathname === '/')
                window.relayCombRestoredView = \(json);
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.name == "teamView", message.frameInfo.isMainFrame, origin.protocol == "http",
              origin.host == "127.0.0.1", origin.port == port, let session, let web = session.browser?.view,
              message.webView === web, web.url?.path == "/",
              let value = TeamViewState.message(message.body), value != session.savedProject?.view else { return }
        session.savedProject?.view = value
        session.workspace?.save()
    }
}

struct Workbench: NSViewRepresentable {
    let browser: Browser
    @Binding var fullScreen: Bool
    func makeNSView(context: Context) -> TeamWebView { browser.view }
    func updateNSView(_ view: TeamWebView, context: Context) {
        view.reportWindowMode = { [mode = $fullScreen] enabled in
            if mode.wrappedValue != enabled { mode.wrappedValue = enabled }
        }
        view.minimumInset = fullScreen ? TeamWebView.barHeight : 0
    }
    static func dismantleNSView(_ view: TeamWebView, coordinator: ()) {
        view.reportWindowMode = nil
    }

    @MainActor final class Browser: NSObject, WKNavigationDelegate, WKDownloadDelegate {
        let view: TeamWebView
        private let port: Int

        fileprivate init(endpoint: URL, port: Int, local: Session? = nil) {
            self.port = port
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            let dictation = TeamDictation(port: port, controller: config.userContentController)
            if let local, local.savedProject != nil {
                _ = TeamViewBridge(session: local, port: port, controller: config.userContentController)
            }
            config.userContentController.addUserScript(WKUserScript(source: """
                document.documentElement.classList.add('native-team');
                document.documentElement.style.setProperty('--team-inset','\(Int(TeamWebView.barHeight))px');
                """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            view = TeamWebView(frame: .zero, configuration: config)
            super.init()
            dictation.view = view
            view.navigationDelegate = self
            view.underPageBackgroundColor = .windowBackgroundColor
            view.load(URLRequest(url: endpoint))
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            view.documentReady()
            if checkingSample { print("PASS · WebKit document loaded") }
        }
        func shutdown() {
            view.configuration.userContentController.removeScriptMessageHandler(forName: "teamDictate")
            view.configuration.userContentController.removeScriptMessageHandler(forName: "teamView")
            view.navigationDelegate = nil
            view.stopLoading()
            view.loadHTMLString("", baseURL: nil)
        }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let target = action.request.url
            let download = action.shouldPerformDownload && target?.scheme == "blob"
            let origin = download ? target.flatMap { URL(string: String($0.absoluteString.dropFirst(5))) } : target
            guard origin?.scheme == "http", origin?.host == "127.0.0.1", origin?.port == port,
                  origin?.user == nil, origin?.password == nil else {
                decisionHandler(.cancel)
                return
            }
            decisionHandler(download ? .download : .allow)
        }
        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction,
                     didBecome download: WKDownload) { download.delegate = self }
        func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                      suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
            let panel = NSSavePanel()
            panel.nameFieldStringValue = suggestedFilename
            completionHandler(panel.runModal() == .OK ? panel.url : nil)
        }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    }
}

/// Prefill only: last confirmed call limit per local project. Grants no authority, launches nothing.
private struct CallLimit {
    static let initial = 12, range = 1...100
    var defaults: UserDefaults = .standard
    /// `project` must already be canonical; nil (sample/remote) is never read or written.
    private func key(_ project: URL?) -> String? {
        guard let project, project.isFileURL else { return nil }
        let hex = SHA256.hash(data: Data(project.path.utf8)).map { String(format: "%02x", $0) }
        return "lastCallLimit." + hex.joined()
    }
    func prefill(for project: URL?) -> Int {
        guard let key = key(project), let value = defaults.object(forKey: key) as? Int,
              Self.range.contains(value) else { return Self.initial }
        return value
    }
    func recordConfirmed(_ limit: Int, for project: URL?) {
        guard let key = key(project), Self.range.contains(limit) else { return }
        defaults.set(limit, forKey: key)
    }
}

private struct CallBudget: View {
    @Environment(\.dismiss) private var dismiss
    @State private var input: String
    @State private var available = Session.tools(on: Session.launchPath)
    let projectName: String
    let hosting: Bool
    let confirm: (Int) -> Void

    init(projectName: String, hosting: Bool, initialLimit: Int, confirm: @escaping (Int) -> Void) {
        self.projectName = projectName
        self.hosting = hosting
        self.confirm = confirm
        _input = State(initialValue: String(initialLimit))
    }

    private var limit: Int? {
        guard let count = Int(input), CallLimit.range.contains(count) else { return nil }
        return count
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 9) {
                Image(systemName: "bolt.fill").foregroundStyle(.teal)
                Text("开启模型调用").font(.title3.weight(.semibold))
                Spacer(minLength: 8)
                Text(projectName).foregroundStyle(.secondary)
                    .lineLimit(1).truncationMode(.middle).help(projectName)
            }
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("本次上限").fontWeight(.medium)
                    Text(limit == nil ? "请输入 1 至 100 的整数" : "下次为此项目预填，仍需确认")
                        .font(.caption).foregroundStyle(limit == nil ? Color.orange : Color.secondary)
                }
                Spacer(minLength: 4)
                TextField("1–100", text: $input)
                    .labelsHidden().multilineTextAlignment(.center)
                    .monospacedDigit().frame(width: 56)
                    .accessibilityLabel("调用上限，1 至 100 次")
                Text("次").foregroundStyle(.secondary)
                Stepper("调整次数", value: Binding(
                    get: { limit ?? CallLimit.initial },
                    set: { input = String($0) }
                ), in: CallLimit.range).labelsHidden()
            }
            .padding(12)
            .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
            VStack(alignment: .leading, spacing: 8) {
                if available.isEmpty {
                    Label("未检测到工具，请安装并登录 Claude Code 或 Antigravity。", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.orange)
                    Button("重新检测工具") { available = Session.tools(on: Session.launchPath) }
                } else {
                    Label("允许按节点配置向 \(available.joined(separator: "、")) 发送需求、交接材料、选定文件和候选差异。", systemImage: "arrow.up.right.square")
                }
                Label("调用可能收费，失败也计次。", systemImage: "creditcard")
                Label("仅重启此项目，运行中的任务会停止，未发送的草稿会丢失。", systemImage: "arrow.clockwise")
                if hosting {
                    Label("托管将停止。再次托管后需发送新邀请。", systemImage: "network")
                        .foregroundStyle(.orange)
                }
            }
            .font(.callout).foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                Spacer()
                Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("确认并开启") {
                    guard let limit else { return }
                    let detected = Session.tools(on: Session.launchPath)
                    guard detected == available, !detected.isEmpty else {
                        available = detected
                        return
                    }
                    dismiss()
                    confirm(limit)
                }
                .disabled(limit == nil || available.isEmpty)
                .buttonStyle(.borderedProminent).tint(.teal)
            }
            .controlSize(.large).buttonBorderShape(.capsule)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(20).frame(width: 400)
        .presentationBackground(.ultraThinMaterial)
    }
}

private struct RelaySheet: View {
    @ObservedObject var workspace: TeamWorkspace
    let project: Session?
    var replacing: Session? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var kind: RelayKind = .ssh
    @State private var target = ""
    @State private var entered = ""
    @State private var granted: RelayInvite?
    @State private var consent = false
    @State private var allowRun = false
    @State private var copied = false
    @State private var busy = false
    @State private var failure = ""

    private var valid: Bool {
        !checkingSample && !busy && consent && kind.accepts(target) &&
            (project != nil || RelayInvite(entered) != nil)
    }

    private func connect() {
        guard valid else { return }
        let tunnel = ProjectRelay(kind: kind, target: target, hosting: project != nil)
        let invite = RelayInvite(entered)
        busy = true
        failure = ""
        entered = ""
        Task {
            defer { busy = false }
            do {
                if let project {
                    granted = try await project.host(tunnel, allowRun: allowRun)
                } else if let invite {
                    try await workspace.join(tunnel, invite: invite, replacing: replacing)
                    dismiss()
                }
            } catch {
                let failed = (error as? RelayFailure) ?? (tunnel.kind == .tls ? .tls : .connection)
                failure = failed.rawValue
            }
        }
    }

    @ViewBuilder private var settings: some View {
        Picker("中转方式", selection: $kind) {
            ForEach(RelayKind.allCases, id: \.self) { mode in Text(mode.rawValue).tag(mode) }
        }.pickerStyle(.segmented).labelsHidden()
        .onChange(of: kind) { target = ""; consent = false; failure = "" }
        VStack(alignment: .leading, spacing: 6) {
            Text(kind == .ssh ? "受信任的 SSH 别名" : "受信任的 TLS 中继地址").font(.headline)
            TextField(kind == .ssh ? "示例  home-relay" : "server.example.com:443", text: $target)
                .autocorrectionDisabled().onChange(of: target) { consent = false }
            if !target.isEmpty && !kind.accepts(target) {
                Text(kind == .ssh ? "别名须以英文字母开头，可含数字、点、下划线和短横线，最长 63 个字符。" :
                        "请填写主机名与端口，例如 server.example.com:443。")
                    .foregroundStyle(.orange).font(.callout)
            }
            Text(kind == .ssh
                 ? "请先配好 SSH 免交互登录并核验主机密钥。中转机须设置 GatewayPorts=no，只监听回环。"
                 : "TLS 在中继服务器解密。中继管理员能读取项目内容和邀请令牌，也能在授权范围内提交变更。授权执行后，还可动用主机调用额度。")
                .font(.callout).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let project {
            VStack(alignment: .leading, spacing: 8) {
                Text("授权范围 · 最长 8 小时").font(.headline)
                Text("默认只允许查看项目内容和登记需求。无法修改项目默认配置、管理托管或发布。")
                Toggle("允许使用主机额度执行任务和调整当前需求成员", isOn: $allowRun)
                    .onChange(of: allowRun) { consent = false }
                if allowRun {
                    Text(project.calls > 0
                         ? "将消耗本项目的调用额度，可能产生费用。"
                         : "主机调用已关闭，仅可调整当前需求成员。建议先开启调用，再托管以避免重启断线。")
                        .foregroundStyle(.orange)
                }
            }
            .font(.callout).fixedSize(horizontal: false, vertical: true)
            .padding(12).background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
        } else {
            SecureField("粘贴主机发来的邀请", text: $entered).onChange(of: entered) { consent = false }
            if !entered.isEmpty && RelayInvite(entered) == nil {
                Text("邀请格式不正确，请重新复制完整邀请。").foregroundStyle(.orange)
            }
        }
        Toggle(isOn: $consent) {
            Text(project == nil
                 ? "我信任这台中转机和项目主机。将通过本机同端口访问远程项目，断开后主机任务继续运行。"
                 : "我信任该中转机，同意持有邀请的人按上述范围访问此项目。")
                .fixedSize(horizontal: false, vertical: true)
        }
        if !failure.isEmpty { Text(failure).foregroundStyle(.orange) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Label(project == nil ? "连接远程开发" : "远程托管 · " + (project?.name ?? ""),
                  systemImage: "network").font(.title2.weight(.semibold)).lineLimit(1)
            if let granted {
                Label("托管已开启", systemImage: "checkmark.shield.fill").foregroundStyle(.teal)
                Text(allowRun ? "已授权查看、登记、执行和调整当前需求成员。" : "只允许查看和登记需求。")
                Text("授权最长 8 小时。到期自动停止，请重新托管并发送新邀请。").foregroundStyle(.secondary)
                Text("请通过安全渠道把邀请交给受信任的控制端，并单独告知中转地址。关闭此面板后无法再次查看邀请。停止托管或主机中继断开后，邀请失效。")
                Text("本机剪贴板中的本次复制将于两分钟后清除。")
                    .foregroundStyle(.secondary).font(.callout)
                HStack {
                    Spacer()
                    Button(copied ? "再次复制邀请" : "复制邀请") {
                        copied = project?.copyInvitation(granted) == true
                    }
                    Button("完成") { dismiss() }.buttonStyle(.borderedProminent).tint(.teal)
                }
            } else {
                settings.disabled(busy)
                HStack {
                    if busy { ProgressView().controlSize(.small); Text("正在连接…") }
                    Spacer()
                    Button("取消") { dismiss() }.keyboardShortcut(.cancelAction).disabled(busy)
                    Button(project == nil ? "连接" : "授权并托管", action: connect)
                        .buttonStyle(.borderedProminent).tint(.teal).disabled(!valid)
                }
            }
        }
        .controlSize(.large).buttonBorderShape(.capsule)
        .padding(24).frame(width: 466).presentationBackground(.ultraThinMaterial)
        .interactiveDismissDisabled(busy)
    }
}

private struct ProjectRow: View {
    @ObservedObject var session: Session
    let selected: Bool
    let highlighted: Bool
    let recent: Bool
    let parentName: String?
    let choose: () -> Void
    let close: () -> Void
    @State private var confirming = false
    @State private var hovering = false

    private func counter(_ value: Int, _ title: String, _ color: Color) -> some View {
        VStack(alignment: .trailing, spacing: 3) {
            Text("\(value)").font(.headline.monospacedDigit()).foregroundStyle(value > 0 ? color : .secondary)
            Text(title).font(.caption).foregroundStyle(.secondary)
        }.frame(minWidth: 42, alignment: .trailing)
    }

    @ViewBuilder private var status: some View {
        if !session.error.isEmpty {
            Label(session.remote ? "已断开" : "打开失败", systemImage: "exclamationmark.circle").foregroundStyle(.orange)
        } else if session.unavailable {
            Text("正在重试…").foregroundStyle(.secondary)
        } else if let summary = session.summary {
            counter(summary.running, "运行", .teal)
            counter(summary.queued, "排队", .indigo)
            counter(summary.waiting, "待处理", .orange)
        } else {
            Text("正在连接…").foregroundStyle(.secondary)
        }
    }

    private var detail: String {
        if session.sample { return "模拟回复 · 关闭后重置" }
        var info = [String]()
        if session.hosting { info.append("远程托管中") }
        if session.remote { info.append("远程连接") }
        if let parentName { info.append(parentName) }
        if let summary = session.summary {
            info.append("\(summary.total) 项需求")
            if summary.paused > 0 { info.append("\(summary.paused) 项暂停") }
        }
        if session.remote {
            if let summary = session.summary { info.append("余 \(summary.remaining) 次") }
        } else if session.calls == 0 {
            info.append("调用已关闭")
        } else if let summary = session.summary {
            info.append("余 \(summary.remaining) / \(session.calls) 次")
        }
        return info.joined(separator: " · ")
    }

    var body: some View {
        HStack(spacing: 12) {
            Button(action: choose) {
                HStack(spacing: 14) {
                    Image(systemName: session.remote ? "network" : session.sample ? "play.rectangle.fill" : "folder.fill")
                        .font(.title2).foregroundStyle(.teal.gradient)
                        .frame(width: 38, height: 38)
                        .background(.teal.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text(session.name).font(.headline).truncationMode(.middle)
                            if recent {
                                Text("上次访问").font(.caption.weight(.medium))
                                    .padding(.horizontal, 8).padding(.vertical, 3)
                                    .background(.teal.opacity(0.12), in: Capsule())
                                    .fixedSize()
                            } else if selected {
                                Image(systemName: "checkmark.circle.fill").foregroundStyle(.teal)
                                    .accessibilityLabel("当前项目")
                            }
                        }
                        Text(detail).font(.caption).foregroundStyle(.secondary)
                    }.lineLimit(1)
                    Spacer(minLength: 0)
                    status
                }
                .contentShape(Rectangle())
            }.buttonStyle(.plain)
            Button("关闭项目", systemImage: "xmark.circle.fill") { confirming = true }
                .buttonStyle(.plain).labelStyle(.iconOnly)
                .foregroundStyle(.secondary).help("关闭\(session.name)")
        }
        .padding(.horizontal, 14).padding(.vertical, 11)
        .background(.teal.opacity(highlighted ? 0.14 : hovering ? 0.07 : 0), in: RoundedRectangle(cornerRadius: 14))
        .onHover { hovering = $0 }
        .alert("关闭「\(session.name)」？", isPresented: $confirming) {
            Button("取消", role: .cancel) {}
            Button("关闭", role: .destructive, action: close)
        } message: {
            Text(session.remote ? "只断开本机连接，主机上的任务会继续运行。" :
                session.sample ? "此示例的任务与草稿会清空。" :
                (session.hosting ? "托管将停止，邀请将失效。" : "") +
                "该项目下次不会自动打开。正在执行的任务会停止，未提交的输入会丢失。已登记的需求和其他项目不受影响。")
        }
    }
}

private struct ProjectList: View {
    @ObservedObject var workspace: TeamWorkspace
    let sessions: [Session]
    var highlight: UUID?

    var body: some View {
        LazyVStack(spacing: 2) {
            ForEach(sessions) { item in
                let duplicate = workspace.projects.contains { $0 !== item && $0.name == item.name }
                ProjectRow(session: item, selected: item === workspace.current,
                           highlighted: highlight == item.id,
                           recent: !workspace.picking && workspace.lastVisited == item.id,
                           parentName: duplicate ? item.project?.deletingLastPathComponent().lastPathComponent : nil,
                           choose: { workspace.show(item) }, close: { workspace.close(item) })
            }
        }
    }
}

private struct ProjectPicker: View {
    @ObservedObject var workspace: TeamWorkspace
    @State private var query = ""
    @State private var index = 0
    @FocusState private var focused: Bool

    private var results: [Session] {
        workspace.sessions.filter { query.isEmpty || $0.name.localizedStandardContains(query) }
    }

    var body: some View {
        VStack(spacing: 14) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("切换项目", text: $query).textFieldStyle(.plain).font(.title3)
                    .focused($focused)
                    .onSubmit { if results.indices.contains(index) { workspace.show(results[index]) } }
                    .onKeyPress(.upArrow) { index = max(0, index - 1); return .handled }
                    .onKeyPress(.downArrow) { index = max(0, min(results.count - 1, index + 1)); return .handled }
                Button("完成") { workspace.picking = false }.keyboardShortcut(.cancelAction)
            }.padding(.horizontal, 8)
            Divider()
            if results.isEmpty {
                Text(query.isEmpty ? "打开项目后，可在这里快速切换" : "没有匹配的项目")
                    .foregroundStyle(.secondary).frame(height: 75)
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        ProjectList(workspace: workspace, sessions: results,
                                    highlight: results.indices.contains(index) ? results[index].id : nil)
                    }
                    .frame(height: min(322, CGFloat(results.count) * 64))
                    .onChange(of: index) {
                        if results.indices.contains(index) { proxy.scrollTo(results[index].id) }
                    }
                }
            }
            Divider()
            HStack {
                Button("项目总览", systemImage: "house") { workspace.show(nil) }
                Button("离线示例", systemImage: "play.rectangle") { workspace.open() }
                Spacer()
                Button("打开项目…", systemImage: "folder.badge.plus") { workspace.choose() }
                    .buttonStyle(.borderedProminent).tint(.teal)
            }
            .controlSize(.large).buttonBorderShape(.capsule)
        }
        .padding(18).frame(width: 590)
        .presentationBackground(.ultraThinMaterial)
        .onChange(of: results.map(\.id)) { index = 0 }
        .onAppear {
            index = results.firstIndex { $0 === workspace.current } ?? 0
            focused = true
        }
    }
}

private struct QueueButton: View {
    @ObservedObject var workspace: TeamWorkspace
    var body: some View {
        Button("项目队列 · \(workspace.projects.count)", systemImage: "square.stack.3d.up") {
            workspace.picking = true
        }
        .labelStyle(.titleAndIcon).keyboardShortcut("k").help("切换项目 (⌘K)")
    }
}

// Decorative brand artwork, independent of project activity and team membership.
private struct HomeOrbit: View {
    @Environment(\.colorScheme) private var scheme
    private let symbols = ["chevron.left.forwardslash.chevron.right", "checkmark", "paperplane.fill",
                           "bubble.left.and.bubble.right.fill", "paintbrush.pointed.fill", "point.3.connected.trianglepath.dotted"]
    private var links: [CGPoint] {
        [CGPoint(x: 40, y: 94), CGPoint(x: 92, y: 25), CGPoint(x: 196, y: 25),
         CGPoint(x: 248, y: 94), CGPoint(x: 196, y: 163), CGPoint(x: 92, y: 163)]
    }

    var body: some View {
        ZStack {
            let center = CGPoint(x: 144, y: 94)
            Path { path in
                path.addLines(links)
                path.closeSubpath()
            }
            .stroke(.teal.opacity(0.28), style: StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: [1, 6]))
            Path { path in
                for point in links {
                    path.move(to: point)
                    path.addLine(to: center)
                }
            }
            .stroke(.teal.opacity(0.32), lineWidth: 1.5)
            ForEach(symbols.indices, id: \.self) { index in
                Image(systemName: symbols[index])
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(index.isMultiple(of: 3) ? Color.indigo :
                        scheme == .dark ? Color.mint : Color(red: 0.02, green: 0.42, blue: 0.39))
                    .frame(width: 44, height: 44)
                    .background(.regularMaterial, in: Circle())
                    .overlay(Circle().strokeBorder(.white.opacity(scheme == .dark ? 0.20 : 0.85)))
                    .shadow(color: .teal.opacity(0.13), radius: 8, y: 5)
                    .position(links[index])
            }
            Image(nsImage: NSApp.applicationIconImage)
                .resizable().frame(width: 100, height: 100)
                .shadow(color: .teal.opacity(0.18), radius: 14, y: 8)
        }
        .frame(width: 288, height: 188)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

private struct HomeEntry: View {
    let symbol: String
    let title: String
    let detail: String
    let accent: Color
    var primary = false
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var opaque
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false
    private let shape = RoundedRectangle(cornerRadius: 22, style: .continuous)

    @ViewBuilder private var plate: some View {
        if primary {
            shape.fill(LinearGradient(colors: [Color(red: 0.02, green: 0.50, blue: 0.43),
                                               Color(red: 0.01, green: 0.32, blue: 0.32)],
                                      startPoint: .topLeading, endPoint: .bottomTrailing))
        } else if opaque {
            shape.fill(Color(nsColor: .controlBackgroundColor))
        } else {
            #if compiler(>=6.2)
            if #available(macOS 26, *) {
                shape.fill(.clear).glassEffect(.regular.interactive(), in: shape)
            } else {
                shape.fill(.regularMaterial)
            }
            #else
            shape.fill(.regularMaterial)
            #endif
        }
    }

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Image(systemName: symbol)
                        .font(.system(size: 19, weight: .medium))
                        .foregroundStyle(primary ? .white : accent)
                        .frame(width: 38, height: 38)
                        .background(primary ? .white.opacity(0.15) : accent.opacity(0.12), in: Circle())
                    Spacer()
                    Image(systemName: "arrow.up.right")
                        .font(.body.weight(.semibold))
                        .offset(x: hovering && !reduceMotion ? 2 : 0, y: hovering && !reduceMotion ? -2 : 0)
                }
                .padding(.bottom, 10)
                Text(title).font(.system(size: 17, weight: .semibold))
                Text(detail).font(.callout)
                    .foregroundStyle(primary ? Color.white.opacity(0.93) : .secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .foregroundStyle(primary ? Color.white : .primary)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(20)
            .background { plate }
            .overlay(shape.strokeBorder(primary ? .white.opacity(0.24) :
                .primary.opacity(contrast == .increased ? 0.48 : 0.06)))
            .shadow(color: (primary ? accent : .black).opacity(hovering ? 0.14 : 0.06), radius: 12, y: 5)
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .offset(y: hovering && !reduceMotion ? -2 : 0)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.17), value: hovering)
        .onHover { hovering = $0 && enabled }
        .accessibilityLabel(title).accessibilityHint(detail)
    }
}

private struct ProjectHome: View {
    @ObservedObject var workspace: TeamWorkspace
    let showMonitor: () -> Void
    @State private var joining = false
    @State private var query = ""
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceTransparency) private var opaque

    private var visible: [Session] {
        var items = workspace.sessions.filter { query.isEmpty || $0.name.localizedStandardContains(query) }
        if let index = items.firstIndex(where: { $0.id == workspace.lastVisited }) {
            let latest = items.remove(at: index)
            items.insert(latest, at: 0)
        }
        return items
    }

    private var hero: some View {
        HStack(spacing: 24) {
            VStack(alignment: .leading, spacing: 12) {
                Label("团队工作台", systemImage: "hexagon.fill")
                    .font(.headline)
                    .foregroundStyle(scheme == .dark ? Color.mint : Color(red: 0.02, green: 0.40, blue: 0.36))
                Text("项目总览")
                    .font(.system(size: 40, weight: .bold)).accessibilityAddTraits(.isHeader)
                Text(workspace.sessions.isEmpty ? "选择一个项目，或先用离线示例体验团队协作。" :
                        "切换项目时，任务继续运行，草稿独立保留。")
                    .font(.title3).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            HomeOrbit()
        }
    }

    private var entries: some View {
        HStack(spacing: 16) {
            HomeEntry(symbol: "folder.badge.plus", title: "打开项目…", detail: "选择一个或多个 Git 仓库",
                      accent: .teal, primary: true) { workspace.choose() }
                .keyboardShortcut("o")
            HomeEntry(symbol: "network", title: "连接远程开发", detail: "通过 SSH 或 TLS 中继加入",
                      accent: .indigo) { joining = true }
                .disabled(checkingSample)
            HomeEntry(symbol: "play.fill", title: "离线示例", detail: "模拟团队协作，关闭后重置",
                      accent: .teal) { workspace.open() }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private var queue: some View {
        VStack(spacing: 12) {
            HStack(spacing: 10) {
                Text("继续工作").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                Text("\(workspace.sessions.count)").font(.headline.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(.primary.opacity(0.06), in: Capsule())
                Spacer()
                if workspace.sessions.count > 3 || !query.isEmpty {
                    HStack(spacing: 6) {
                        Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                        TextField("搜索项目", text: $query)
                            .textFieldStyle(.plain)
                            .onSubmit { if let first = visible.first { workspace.show(first) } }
                        if !query.isEmpty {
                            Button("清除搜索", systemImage: "xmark.circle.fill") { query = "" }
                                .labelStyle(.iconOnly).buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 7)
                    .frame(width: 200)
                    .background(.thinMaterial, in: Capsule())
                }
            }
            Group {
                if visible.isEmpty {
                    Text("没有匹配的项目").foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, minHeight: 64)
                } else {
                    ProjectList(workspace: workspace, sessions: visible)
                }
            }
            .padding(8)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).stroke(.primary.opacity(0.06)))
        }
    }

    var body: some View {
        GeometryReader { geometry in
            ScrollView {
                VStack(alignment: .leading, spacing: 32) {
                    hero
                    if !workspace.sessions.isEmpty { queue }
                    entries
                }
                .frame(maxWidth: 940)
                .padding(.horizontal, 44).padding(.vertical, 38)
                .frame(maxWidth: .infinity, minHeight: geometry.size.height,
                       alignment: workspace.sessions.isEmpty ? .center : .top)
            }
        }
        .background {
            ZStack {
                Color(nsColor: .windowBackgroundColor)
                if !opaque {
                    LinearGradient(colors: [.mint.opacity(0.10), .clear, .indigo.opacity(0.07)],
                                   startPoint: .bottomLeading, endPoint: .topTrailing)
                    RadialGradient(colors: [.teal.opacity(0.17), .clear],
                                   center: UnitPoint(x: 0.74, y: 0.29), startRadius: 0, endRadius: 390)
                }
            }.ignoresSafeArea()
        }
        .frame(minWidth: 820, minHeight: 580)
        .navigationTitle("RelayComb Team")
        .sheet(isPresented: $joining) { RelaySheet(workspace: workspace, project: nil) }
        .toolbarBackground(.hidden, for: .windowToolbar)
        .toolbar {
            ToolbarItem(placement: .navigation) {
                Button("监控", systemImage: "waveform.path.ecg", action: showMonitor)
                    .labelStyle(.titleAndIcon).keyboardShortcut("2")
            }
            ToolbarItem(placement: .primaryAction) { QueueButton(workspace: workspace) }
        }
    }
}

private struct TeamSurface: View {
    @ObservedObject var workspace: TeamWorkspace
    @ObservedObject var session: Session
    let showMonitor: () -> Void
    @State private var fullScreen = false
    @State private var budget = false
    @State private var disabling = false
    @State private var sharing = false
    @State private var reconnecting = false
    @State private var disconnecting = false
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    private var title: String { session.sample ? "离线示例 · 模拟回复" : session.name }
    private var subtitle: String {
        if session.remote {
            if !session.error.isEmpty { return "远程连接已断开" }
            if session.unavailable { return "主机暂时无法访问，正在重试…" }
            return "RelayComb Team β · 远程连接"
        }
        if session.hosting { return "RelayComb Team β · 远程托管中" }
        return session.sample ? "RelayComb Team β · 关闭后重置" : "RelayComb Team β · 本机项目"
    }

    @ViewBuilder private var navigationButtons: some View {
        Button("项目总览", systemImage: "house") { workspace.show(nil) }
            .labelStyle(.iconOnly).keyboardShortcut("0").help("项目总览 (⌘0)")
        if !checkingSample {
            Button("监控", systemImage: "waveform.path.ecg", action: showMonitor)
                .labelStyle(.titleAndIcon).keyboardShortcut("2")
                .help("打开监控，保留工作台会话 (⌘2)")
        }
    }

    @ViewBuilder private var projectButtons: some View {
        QueueButton(workspace: workspace)
        if session.remote {
            Button("断开", systemImage: "network.slash") { disconnecting = true }
                .labelStyle(.titleAndIcon)
        }
        if session.project != nil {
            Menu {
                if session.hosting {
                    Text(session.sharedExecution ? "允许执行与调整当前需求成员" : "仅查看与登记")
                    if let end = session.sharedUntil {
                        Text("到期时间 " + end.formatted(date: .abbreviated, time: .shortened))
                    }
                    Divider()
                    Button("停止托管", systemImage: "stop.circle") { Task { await session.stopHosting() } }
                } else {
                    Button("远程托管…", systemImage: "network") { sharing = true }
                        .disabled(session.browser == nil || session.relay != nil)
                }
            } label: {
                Label(session.hosting ? "托管中" : "远程", systemImage: "network")
            }.labelStyle(.titleAndIcon)
            Button(session.calls == 0 ? "开启调用…" : "关闭调用",
                   systemImage: session.calls == 0 ? "bolt" : "bolt.fill") {
                if session.calls == 0 { budget = true } else { disabling = true }
            }.labelStyle(.titleAndIcon)
        }
        Button("打开项目…", systemImage: "folder") { workspace.choose() }
            .labelStyle(.titleAndIcon).keyboardShortcut("o")
    }

    private var material: some View {
        GeometryReader { proxy in
            let inset = proxy.safeAreaInsets.top
            let top = fullScreen ? max(inset, TeamWebView.barHeight) : inset
            let tint = Color(nsColor: .windowBackgroundColor)
            if top > 0 {
                if reduceTransparency || contrast == .increased {
                    tint.frame(height: top).offset(y: -inset)
                } else {
                    Rectangle().fill(.ultraThinMaterial)
                        .overlay(tint.opacity(0.08))
                        .mask(LinearGradient(stops: [
                            .init(color: .black, location: 0),
                            .init(color: .black.opacity(0.76), location: 0.60),
                            .init(color: .clear, location: 1)
                        ], startPoint: .top, endPoint: .bottom))
                        .frame(height: top + 6).offset(y: -inset)
                }
            }
        }
        .allowsHitTesting(false).accessibilityHidden(true)
    }

    private var fullScreenBar: some View {
        HStack(spacing: 10) {
            navigationButtons
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                Text(subtitle).font(.caption).foregroundStyle(.secondary)
            }.lineLimit(1)
            Spacer(minLength: 8)
            projectButtons
        }
        .teamBarButtons()
        .controlSize(.large)
        .padding(.horizontal, 12)
        .frame(height: TeamWebView.barHeight)
    }

    var body: some View {
        ZStack {
            if let browser = session.browser {
                Workbench(browser: browser, fullScreen: $fullScreen)
                    .id(ObjectIdentifier(browser))
                    .ignoresSafeArea(.container, edges: .top)
            } else if !session.error.isEmpty {
                ContentUnavailableView {
                    Label(session.remote ? "远程连接已断开" : "工作台未能打开", systemImage: "exclamationmark.triangle")
                } description: { Text(session.error) } actions: {
                    if session.remote {
                        Button("重新连接…") { reconnecting = true }
                        Button("回到项目总览") { workspace.close(session) }
                    } else {
                        Button(session.calls > 0 ? "关闭调用并重新打开" : "重试") { session.open() }
                    }
                }
            } else {
                ProgressView("正在打开团队工作台…")
            }
        }
        .frame(minWidth: 820, maxWidth: .infinity, minHeight: 580, maxHeight: .infinity)
        .trackTeamFullscreen($fullScreen)
        .overlay { material }
        .overlay(alignment: .top) {
            if fullScreen {
                VStack(spacing: 0) {
                    fullScreenBar
                    Spacer(minLength: 0)
                }.ignoresSafeArea(.container, edges: .top)
            }
        }
        .navigationTitle(title).navigationSubtitle(subtitle)
        .toolbarBackground(.hidden, for: .windowToolbar)
        .toolbar(fullScreen ? .hidden : .automatic, for: .windowToolbar)
        .toolbar {
            ToolbarItemGroup(placement: .navigation) { navigationButtons }
            ToolbarItemGroup(placement: .primaryAction) { projectButtons }
        }
        .sheet(isPresented: $budget) {
            CallBudget(projectName: session.name, hosting: session.hosting,
                       initialLimit: CallLimit().prefill(for: session.project)) { limit in
                CallLimit().recordConfirmed(limit, for: session.project)
                session.open(budget: limit)
            }
        }
        .sheet(isPresented: $reconnecting) { RelaySheet(workspace: workspace, project: nil, replacing: session) }
        .sheet(isPresented: $sharing) { RelaySheet(workspace: workspace, project: session) }
        .onChange(of: session.hosting) { if !session.hosting { sharing = false } }
        .alert("断开与远程项目的连接？", isPresented: $disconnecting) {
            Button("取消", role: .cancel) {}
            Button("断开", role: .destructive) { workspace.close(session) }
        } message: { Text("仅断开本机的通道，主机上的任务会继续运行。") }
        .alert("工作台提示", isPresented: Binding(
            get: { !session.relayNotice.isEmpty }, set: { if !$0 { session.relayNotice = "" } }
        )) { Button("知道了") {} } message: { Text(session.relayNotice) }
        .alert("关闭「\(session.name)」的模型调用？", isPresented: $disabling) {
            Button("取消", role: .cancel) {}
            Button("关闭调用", role: .destructive) { session.open() }
        } message: {
            Text("这个项目会重新打开，运行中的任务会停止，未提交的输入会丢失。" +
                 (session.hosting ? "远程托管会停止，控制端将断开，需要重新托管并发出新邀请。" : "其他项目不受影响。"))
        }
    }
}

// Defer creating the monitor (and reading its settings) until the user requests it.
private struct PreviewMonitor: View {
    @StateObject private var monitor = Monitor()
    @StateObject private var bridge = CanvasBridge()
    let onBack: () -> Void

    var body: some View {
        Studio(returnToTeam: onBack, m: monitor, bridge: bridge)
    }
}

@MainActor private final class TeamTermination: NSObject, NSApplicationDelegate {
    weak var workspace: TeamWorkspace?
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        workspace?.confirmClose(quitting: true) == false ? .terminateCancel : .terminateNow
    }
}

// NSWindow uses a single delegate. Intercept just the close decision while
// forwarding SwiftUI's existing window and full-screen behavior.
private struct TeamCloseObserver: NSViewRepresentable {
    let workspace: TeamWorkspace
    final class Anchor: NSView {
        let gate = Gate()
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            gate.attach(window)
            DispatchQueue.main.async { [weak self, weak window] in
                guard let self, let window, self.window === window, window.delegate !== self.gate else { return }
                self.gate.attach(window)
            }
        }
    }

    final class Gate: NSObject, NSWindowDelegate {
        weak var workspace: TeamWorkspace?
        private weak var observed: NSWindow?
        private weak var previous: NSWindowDelegate?

        func attach(_ window: NSWindow?) {
            if let observed, observed.delegate === self { observed.delegate = previous }
            observed = window
            previous = window?.delegate
            window?.delegate = self
        }

        func windowShouldClose(_ sender: NSWindow) -> Bool {
            guard workspace?.confirmClose(quitting: false) != false else { return false }
            return previous?.windowShouldClose?(sender) != false
        }

        override func responds(to selector: Selector!) -> Bool {
            super.responds(to: selector) || previous?.responds(to: selector) == true
        }

        override func forwardingTarget(for selector: Selector!) -> Any? {
            previous?.responds(to: selector) == true ? previous : super.forwardingTarget(for: selector)
        }
    }

    func makeNSView(context: Context) -> Anchor {
        let anchor = Anchor()
        anchor.gate.workspace = workspace
        return anchor
    }
    func updateNSView(_ view: Anchor, context: Context) {}
    static func dismantleNSView(_ view: Anchor, coordinator: ()) { view.gate.attach(nil) }
}

private struct TeamWindow: View {
    let termination: TeamTermination
    @StateObject private var workspace = TeamWorkspace()
    @State private var monitoring = false
    @State private var sampleBridge: CanvasBridge?
    @State private var homeVisible = false

    private func showMonitor() { monitoring = true }
    private func showTeam() { monitoring = false }

    var body: some View {
        ZStack {
            if monitoring {
                if checkingSample {
                    // Never initialize Monitor, read settings, or run a collector during QA.
                    if let sampleBridge {
                        RelayCombCanvas(minimumTopInset: 0, url: nil, bridge: sampleBridge)
                            .ignoresSafeArea(.container, edges: .top)
                            .navigationTitle("离线监控")
                    }
                } else {
                    PreviewMonitor(onBack: showTeam)
                }
            } else if let active = workspace.current {
                TeamSurface(workspace: workspace, session: active, showMonitor: showMonitor)
                    .id(active.id)
            } else {
                ProjectHome(workspace: workspace, showMonitor: showMonitor)
                    .onAppear { homeVisible = true }
                    .onDisappear { homeVisible = false }
            }
        }
        .background { TeamCloseObserver(workspace: workspace) }
        .onAppear {
            termination.workspace = workspace
            workspace.restore()
        }
        .sheet(isPresented: $workspace.picking) { ProjectPicker(workspace: workspace) }
        .task {
            if checkingSample {
                DispatchQueue.main.asyncAfter(deadline: .now() + 65) { exit(1) }
                await checkSample()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
            workspace.stopAll()
        }
        .onDisappear { workspace.stopAll() }
    }

    private func checkSample() async {
        func verify(_ message: String, attempts: Int = 70, _ check: () async -> Bool) async {
            for _ in 0..<attempts {
                if await check() { print("PASS · \(message)"); return }
                try? await Task.sleep(for: .milliseconds(100))
            }
            print("FAIL · \(message)")
            exit(1)
        }
        // Optional offline fixture only. Render this view, never the desktop or another window.
        func captureHome(_ name: String) async {
            guard checkingSample, CommandLine.arguments.contains("--capture-home") else { return }
            try? await Task.sleep(for: .milliseconds(320))
            await verify("offline project home " + name) {
                guard homeVisible, !monitoring, workspace.current == nil,
                      workspace.sessions.allSatisfy(\.sample),
                      let root = NSApp.windows.first(where: {
                          ($0.delegate as? TeamCloseObserver.Gate)?.workspace === workspace
                      })?.contentView,
                      let bitmap = root.bitmapImageRepForCachingDisplay(in: root.bounds) else { return false }
                root.cacheDisplay(in: root.bounds, to: bitmap)
                guard let data = bitmap.representation(using: .png, properties: [:]) else { return false }
                let url = FileManager.default.temporaryDirectory
                    .appendingPathComponent("RelayComb-home-\(name)-\(UUID()).png")
                do { try data.write(to: url, options: .withoutOverwriting) } catch { return false }
                print("QA · \(url.path)")
                return true
            }
        }
        await captureHome("start")
        await verify("project-specific call limit prefill, bounded, no grant", attempts: 1) {
            let key = "app.relaycomb.team.limit-test." + UUID().uuidString
            guard let defaults = UserDefaults(suiteName: key) else { return false }
            defer { defaults.removePersistentDomain(forName: key) }
            let pref = CallLimit(defaults: defaults)
            let a = URL(fileURLWithPath: "/tmp/a/App"), b = URL(fileURLWithPath: "/tmp/b/App")
            guard pref.prefill(for: a) == 12 else { return false }
            pref.recordConfirmed(100, for: a)
            pref.recordConfirmed(1, for: b)
            for bad in [-1, 0, 101] { pref.recordConfirmed(bad, for: a) }
            pref.recordConfirmed(50, for: nil)
            return CallLimit(defaults: defaults).prefill(for: a) == 100 &&
                pref.prefill(for: b) == 1 && pref.prefill(for: nil) == 12 &&
                Session(project: a).calls == 0
        }
        await verify("isolated project restore, home, recency, zero calls, replaced folder and explicit close", attempts: 1) {
            (try? TeamWorkspace.checkRestore()) == true
        }
        await verify("offline invitation validation, loopback SSH and TLS launch options") { ProjectRelay.checkOffline() }
        await verify("opt-in remote execution, missing tools, transient failure, revocation and disconnection") {
            ShareRequest(enable: true).allowRun == false && ShareRequest(enable: true, allowRun: true).allowRun == true &&
            ShareRequest(enable: false).allowRun == nil && Session.tools(on: "").isEmpty && Session.checkRecovery()
        }
        workspace.open()
        guard let session = workspace.current else { exit(1) }
        await verify("sample tasks and team graph rendered in WKWebView") {
            guard let view = session.browser?.view, view.window != nil else { return false }
            return (try? await view.evaluateJavaScript("""
                document.querySelectorAll('.ticket').length === 2 &&
                !!document.querySelector('#canvas .rc6g-port') &&
                typeof window.webkit?.messageHandlers?.teamDictate?.postMessage === 'function' &&
                !window.webkit?.messageHandlers?.teamView && !window.relayCombRestoredView &&
                document.querySelector('#rail').textContent.includes('离线示例')
                """)) as? Bool == true
        }
        guard let browser = session.browser, let window = browser.view.window, let firstHost = session.sampleProcess,
              let demo = Bundle.main.url(forResource: "Demo", withExtension: "html"),
              let html = try? String(contentsOf: demo, encoding: .utf8),
              let start = html.firstIndex(of: "\n") else {
            print("FAIL · missing team window or offline Demo.html")
            exit(1)
        }
        let view = browser.view
        await verify("all members, 13 direct contacts, Shift+Enter and keyboard mention without a sheet") {
            (try? await view.evaluateJavaScript("""
                (() => {
                    const input = document.querySelector('#dock textarea[name=command]');
                    if (!input || !input.offsetWidth) return false;
                    const fill = text => { input.value = text; input.dispatchEvent(new Event('input')); };
                    fill('＠设计');
                    const option = [...document.querySelectorAll('#dock .target')].find(b =>
                        b.querySelector('span')?.textContent === '设计师');
                    if (!option) return false;
                    const rows = [...document.querySelectorAll('#canvas [data-member]')];
                    const links = [...document.querySelectorAll('#canvas path[data-contact]')];
                    const press = (options = {}) => input.dispatchEvent(new KeyboardEvent(
                        'keydown', { key:'Enter', cancelable:true, bubbles:true, ...options }
                    ));
                    const untouched = press({shiftKey:true}) && input.value === '＠设计';
                    const choose = !press() && input.value.trim() === '@设计师';
                    const ok = untouched && choose && rows.length === 14 && links.length === 13 &&
                        !!document.querySelector('[data-contact=design].rc6g-direct') &&
                        !!document.querySelector('[data-member^="design."].rc6g-mentioned') &&
                        document.querySelector('#dock .route small')?.textContent.includes('@') &&
                        !document.querySelector('dialog[open]');
                    fill('');
                    return ok;
                })()
                """)) as? Bool == true
        }
        await verify("member-first inspector in WebKit, including member and node controls") {
            (try? await view.evaluateJavaScript("""
                (() => {
                    document.querySelector('#canvas [data-stage="design"]')?.click();
                    const lens = document.querySelector('#lens');
                    const profile = lens.querySelector('.member-info details');
                    const settings = lens.querySelector('.node-settings');
                    if (!profile || !settings) return false;
                    const size = sel => getComputedStyle(lens.querySelector(sel)).fontSize;
                    const ready = !profile.open && !profile.querySelector('.member-actions')?.offsetHeight &&
                        !profile.innerText.includes('Antigravity') && size('.node-title h2') === '13px' &&
                        size('.member-id b') === '13px' && size('.member-state') === '12px' &&
                        lens.scrollWidth <= lens.clientWidth + 1 &&
                        profile.getBoundingClientRect().bottom <= lens.getBoundingClientRect().bottom;
                    profile.open = settings.open = true;
                    const actions = [...profile.querySelectorAll('.member-actions button')].map(b => b.getBoundingClientRect());
                    const icons = [...profile.querySelectorAll('.member-actions button')].every(b =>
                        b.querySelector('svg') && b.title && b.getAttribute('aria-label') && !b.textContent);
                    const visible = icons && actions.length === 2 && Math.abs(actions[0].top - actions[1].top) <= 1 &&
                        profile.scrollWidth <= profile.clientWidth + 1 &&
                        !!profile.querySelector('.member-duty')?.offsetHeight &&
                        !!settings.querySelector('[data-act="template:design"]')?.offsetHeight;
                    profile.open = settings.open = false;
                    return ready && visible;
                })()
                """)) as? Bool == true
        }

        await verify("local Markdown and exact original text in WebKit", attempts: 1) {
            (try? await view.callAsyncJavaScript("""
                const { bindDelivery } = await import(location.origin + '/delivery.js');
                const section = document.createElement('details');
                const body = document.createElement('div');
                body.className = 'details';
                section.append(body);
                section.open = true;
                const text = '# 标题\\n\\n- **验收**\\n\\n<img src="bad">';
                bindDelivery(section, text);
                const ok = body.querySelector('h1')?.textContent === '标题' &&
                    body.querySelector('li strong')?.textContent === '验收' && !body.querySelector('img');
                body.querySelector('button').click();
                return ok && body.querySelector('.delivery-raw')?.textContent === text;
                """, arguments: [:], in: nil, contentWorld: .page)) as? Bool == true
        }
        await verify("floating local query keeps history folded, graph size and main draft intact") {
            (try? await view.evaluateJavaScript("""
                (() => {
                    const panel = document.querySelector('#team-ask');
                    const graph = document.querySelector('#canvas');
                    const draft = document.querySelector('#dock textarea');
                    if (!panel || !graph || !draft) return false;
                    const frame = () => JSON.stringify(graph.getBoundingClientRect());
                    const before = frame(), text = draft.value;
                    document.querySelector('[data-act="ask-panel"]').click();
                    panel.querySelector('.askList [data-index="0"]').click();
                    panel.querySelector('[data-ask=more]').click();
                    panel.querySelector('.moreAsk [data-index="1"]').click();
                    const ok = panel.offsetWidth > 0 && panel.querySelector('.askPrevious')?.hidden &&
                        panel.querySelector('.askQ')?.textContent === '查看当前分工' &&
                        frame() === before && draft.value === text;
                    panel.querySelector('[data-ask=close]').click();
                    return ok;
                })()
                """)) as? Bool == true
        }
        await verify("close and quit guards attached to the live workspace") {
            window.delegate is TeamCloseObserver.Gate && termination.workspace === workspace &&
            workspace.exitDetails?.contains("草稿") == true
        }
        func verifyChrome(_ message: String, fullScreen: Bool) async {
            var stable = 0
            var last = ""
            await verify(message, attempts: 140) {
                let full = window.styleMask.contains(.fullScreen)
                let overlap = view.convert(view.bounds, to: nil).maxY - window.contentLayoutRect.maxY
                let top = Int(max(overlap, view.safeAreaInsets.top, view.minimumInset).rounded(.up))
                let metrics = try? await view.evaluateJavaScript("""
                    (() => {
                        const bg = getComputedStyle(document.body).backgroundColor;
                        const y = document.querySelector('#top').getBoundingClientRect().top;
                        const inset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--team-inset'));
                        return {
                            ok: document.documentElement.classList.contains('native-team') &&
                                inset === \(top) && y >= \(top) - 1 &&
                                bg === 'rgba(0, 0, 0, 0)',
                            details: [innerWidth, innerHeight, inset, y, bg].join(' / ')
                        };
                    })()
                    """) as? [String: Any]
                let details = metrics?["details"] as? String ?? "no DOM"
                let current = "full=\(full) visible=\(window.isVisible) active=\(NSApp.isActive) key=\(window.isKeyWindow) " +
                    "min=\(view.minimumInset) top=\(top) web=\(details)"
                if current != last {
                    print("QA · \(current)")
                    stable = 0
                    last = current
                }
                guard view.window === window, window.isVisible, full == fullScreen,
                      fullScreen ? view.minimumInset >= TeamWebView.barHeight : view.minimumInset == 0,
                      top > 0, metrics?["ok"] as? Bool == true else {
                    stable = 0
                    return false
                }
                stable += 1
                return stable >= 5
            }
        }
        let testFullScreen = CommandLine.arguments.contains("--check-fullscreen")
        var observers: [NSObjectProtocol] = []
        defer { for observer in observers { NotificationCenter.default.removeObserver(observer) } }
        if testFullScreen {
            for name in [NSWindow.willEnterFullScreenNotification, NSWindow.didEnterFullScreenNotification,
                         NSWindow.willExitFullScreenNotification, NSWindow.didExitFullScreenNotification] {
                observers.append(NotificationCenter.default.addObserver(
                    forName: name, object: window, queue: .main
                ) { event in print("QA · \(event.name.rawValue)") })
            }
            // A direct command-line launch can create a visible background window.
            // AppKit can roll a Space transition back before didEnter in this state.
            // Normal launches never take focus programmatically.
            if NSApp.activationPolicy() != .regular { NSApp.setActivationPolicy(.regular) }
            NSApp.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
            await verify("foreground QA window ready for Space transition") {
                NSApp.isActive && window.isKeyWindow && window.isVisible && !window.inLiveResize
            }
            if window.styleMask.contains(.fullScreen) { window.toggleFullScreen(nil) }
        }
        await verifyChrome("team content clears the native title bar",
                           fullScreen: !testFullScreen && window.styleMask.contains(.fullScreen))
        if testFullScreen {
            window.toggleFullScreen(nil)
            await verifyChrome("full-screen controls clear the workbench", fullScreen: true)
            // Wait for the AppKit space transition to finish before reversing it.
            try? await Task.sleep(for: .milliseconds(1250))
            window.toggleFullScreen(nil)
            await verifyChrome("window restored after full screen", fullScreen: false)
        }

        await verify("unsent workbench draft") {
            (try? await view.evaluateJavaScript("""
                (() => {
                    if (!document.querySelector('#modal[open]'))
                        document.querySelector('#rail [data-act="new"]')?.click();
                    const field = document.querySelector('#modal[open] input:not([type=hidden]), #modal[open] textarea');
                    if (!field) return false;
                    field.value = 'RelayComb QA draft';
                    return true;
                })()
                """)) as? Bool == true
        }
        workspace.open(secondSample: true)
        guard let second = workspace.current, second !== session,
              let secondHost = second.sampleProcess, secondHost !== firstHost else { exit(1) }
        await verify("two isolated team hosts and no shared draft") {
            guard let other = second.browser?.view, other.window === window,
                  other.configuration.websiteDataStore !== view.configuration.websiteDataStore,
                  view.window == nil, firstHost.isRunning, secondHost.isRunning else { return false }
            return (try? await other.evaluateJavaScript("""
                document.querySelectorAll('.ticket').length === 2 && !document.querySelector('#modal[open]')
                """)) as? Bool == true
        }
        workspace.show(nil)
        await verify("project home shows both active summaries") {
            homeVisible && workspace.sessions.count == 2 && session.summary?.total == 2 &&
                second.summary?.total == 2 && firstHost.isRunning && secondHost.isRunning &&
                workspace.lastVisited == second.id
        }
        await captureHome("queue")
        workspace.show(session)
        await verify("first workbench and draft restored after visiting project home") {
            guard session.browser === browser, view.window === window else { return false }
            return (try? await view.evaluateJavaScript("""
                document.querySelector('#modal[open] input:not([type=hidden]), #modal[open] textarea')?.value === 'RelayComb QA draft'
                """)) as? Bool == true
        }
        workspace.close(second)
        await verify("closing just the second project leaves the first host active") {
            workspace.sessions.count == 1 && workspace.current === session && firstHost.isRunning &&
                workspace.lastVisited == session.id && session.sampleProcess === firstHost && second.browser == nil && !secondHost.isRunning
        }
        let bridge = CanvasBridge()
        sampleBridge = bridge
        showMonitor()
        await verify("same window switched to the isolated monitor canvas") {
            view.window == nil && bridge.view?.window === window
        }
        // The bundled demo supplies data in memory. Block all network loads as well.
        let policy = """
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:">
            """
        bridge.view?.loadHTMLString(String(html[..<start]) + policy + html[start...], baseURL: demo)
        await verify("offline monitor demo rendered") {
            guard bridge.ready, let canvas = bridge.view else { return false }
            return (try? await canvas.evaluateJavaScript("""
                window.demo === true && document.querySelector('#space').width > 0
                """)) as? Bool == true
        }
        showTeam()
        await verify("same workbench and draft restored after returning from monitor") {
            guard bridge.view == nil, session.browser === browser, view.window === window else { return false }
            return (try? await view.evaluateJavaScript("""
                document.querySelector('#modal[open] input:not([type=hidden]), #modal[open] textarea')?.value === 'RelayComb QA draft' &&
                document.querySelectorAll('.ticket').length === 2
                """)) as? Bool == true
        }
        NSApp.terminate(nil)
    }
}

@main struct Preview: App {
    @NSApplicationDelegateAdaptor(TeamTermination.self) private var termination
    var body: some Scene {
        Window("RelayComb Team", id: "workbench") { TeamWindow(termination: termination) }
            .defaultSize(width: 1320, height: 840)
            .windowToolbarStyle(.unified)
    }
}
