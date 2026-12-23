import SwiftUI
import WebKit

private let checkingSample = CommandLine.arguments.contains("--check-sample")

private struct ProjectSummary: Decodable, Equatable {
    let running, queued, waiting, total, paused, remaining: Int
}

// Only the owning loopback process can receive this project's read request.
private final class SummaryReader: NSObject, URLSessionTaskDelegate {
    private let request: URLRequest
    private let client: URLSession

    init(port: Int, bearer: String) {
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

    func read() async -> ProjectSummary? {
        guard let (data, response) = try? await client.data(for: request, delegate: self),
              (response as? HTTPURLResponse)?.statusCode == 200, data.count < 4096 else { return nil }
        return try? JSONDecoder().decode(ProjectSummary.self, from: data)
    }

    func stop() { client.invalidateAndCancel() }
}

// One process, private WebKit data store, read-only status request and budget per project.
@MainActor private final class Session: ObservableObject, Identifiable {
    let id = UUID()
    let project: URL?
    var name: String { project?.lastPathComponent ?? "离线示例" }
    @Published private(set) var browser: Workbench.Browser?
    @Published private(set) var error = ""
    @Published private(set) var calls = 0
    @Published private(set) var summary: ProjectSummary?
    @Published private(set) var unavailable = false
    private var reader: SummaryReader?
    private var child: Process?
    private var parentPipe: Pipe?
    private let runner = DispatchQueue(label: "app.relaycomb.team.host", qos: .userInitiated)

    init(project: URL?) { self.project = project }

    var sampleProcess: Process? { checkingSample ? child : nil }

    func refresh() async {
        guard let reader else { return }
        let next = await reader.read()
        guard !Task.isCancelled, self.reader === reader else { return }
        if summary != next { summary = next }
        if unavailable != (next == nil) { unavailable = next == nil }
    }

    private func clearHost() {
        reader?.stop()
        reader = nil
        browser?.view.stopLoading()
        browser = nil
        summary = nil
        unavailable = false
    }

    func stop() {
        clearHost()
        child = nil
        try? parentPipe?.fileHandleForWriting.close()
        parentPipe = nil
    }

    func open(budget: Int = 0) {
        guard !checkingSample || (project == nil && budget == 0) else { return }
        stop()
        calls = budget
        error = ""
        let task = Process(), parent = Pipe(), answer = Pipe()
        child = task
        parentPipe = parent
        let path = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:" +
            FileManager.default.homeDirectoryForCurrentUser.path + "/.local/bin"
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
                        self.reader = SummaryReader(port: port, bearer: token)
                        self.browser = Workbench.Browser(endpoint: url, port: port)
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
    var projects: [Session] { sessions.filter { $0.project != nil } }
    var sample: Session? { sessions.first { $0.project == nil } }

    func show(_ session: Session?) {
        picking = false
        current = session
    }

    func open(_ directory: URL? = nil, secondSample: Bool = false) {
        guard !checkingSample || directory == nil else { return }
        let root = directory?.standardizedFileURL.resolvingSymlinksInPath()
        if !(checkingSample && secondSample), let existing = sessions.first(where: {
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
        sessions.removeAll { $0 === session }
        session.stop()
    }

    func stopAll() {
        for session in sessions { session.stop() }
        sessions.removeAll()
        current = nil
    }
}

// Keep WebKit under the translucent titlebar and reserve its actual height in CSS.
final class TeamWebView: WKWebView {
    static let barHeight: CGFloat = 52
    var minimumInset: CGFloat = 0 {
        didSet { if oldValue != minimumInset { updateInset() } }
    }
    private var appliedInset: Int?

    override func layout() {
        super.layout()
        updateInset()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        // Returning from the monitor may reattach the same view without a resize.
        updateInset()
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

struct Workbench: NSViewRepresentable {
    let browser: Browser
    let minimumInset: CGFloat
    func makeNSView(context: Context) -> TeamWebView { browser.view }
    func updateNSView(_ view: TeamWebView, context: Context) { view.minimumInset = minimumInset }

    @MainActor final class Browser: NSObject, WKNavigationDelegate, WKDownloadDelegate {
        let view: TeamWebView
        private let port: Int

        init(endpoint: URL, port: Int) {
            self.port = port
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            config.userContentController.addUserScript(WKUserScript(source: """
                document.documentElement.classList.add('native-team');
                document.documentElement.style.setProperty('--team-inset','\(Int(TeamWebView.barHeight))px');
                """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            view = TeamWebView(frame: .zero, configuration: config)
            super.init()
            view.navigationDelegate = self
            view.underPageBackgroundColor = .windowBackgroundColor
            view.load(URLRequest(url: endpoint))
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            view.documentReady()
            if checkingSample { print("PASS · WebKit document loaded") }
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

private struct CallBudget: View {
    @Environment(\.dismiss) private var dismiss
    @State private var input = "12"
    let projectName: String
    let confirm: (Int) -> Void

    private var limit: Int? {
        guard let count = Int(input), (1...100).contains(count) else { return nil }
        return count
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Label("为「\(projectName)」开启模型调用", systemImage: "bolt.fill")
                .font(.title2.weight(.semibold)).lineLimit(2).truncationMode(.middle)
            Text("按各节点配置，需求、交接材料、选定文件和候选差异可能会发送给 Claude Code 或 Antigravity。请确认项目允许共享这些内容。")
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("本次调用上限")
                    Text("可设为 1 到 100 次").font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                TextField("调用次数", text: $input)
                    .labelsHidden().multilineTextAlignment(.center)
                    .monospacedDigit().frame(width: 54)
                    .accessibilityLabel("本次调用次数上限")
                Stepper("调整次数", value: Binding(
                    get: { limit ?? 12 },
                    set: { input = String($0) }
                ), in: 1...100)
                .labelsHidden()
            }
            .padding(12)
            .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
            Text("调用可能产生费用，失败也计入次数。仅重启此项目的会话，当前任务会停止，未提交的输入会丢失。")
                .foregroundStyle(.secondary)
            HStack(spacing: 12) {
                Spacer()
                Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("确认并开启") {
                    guard let limit else { return }
                    dismiss()
                    confirm(limit)
                }
                .disabled(limit == nil)
                .buttonStyle(.borderedProminent).tint(.teal)
            }
            .controlSize(.large).buttonBorderShape(.capsule)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(24).frame(width: 400)
        .presentationBackground(.ultraThinMaterial)
    }
}

private struct ProjectRow: View {
    @ObservedObject var session: Session
    let selected: Bool
    let highlighted: Bool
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
            Label("打开失败", systemImage: "exclamationmark.circle").foregroundStyle(.orange)
        } else if let summary = session.summary {
            counter(summary.running, "运行", .teal)
            counter(summary.queued, "排队", .indigo)
            counter(summary.waiting, "待处理", .orange)
        } else {
            Text(session.unavailable ? "状态不可用" : "正在连接…").foregroundStyle(.secondary)
        }
    }

    private var detail: String {
        if session.project == nil { return "模拟回复 · 关闭后重置" }
        var info = [String]()
        if let parentName { info.append(parentName) }
        if let summary = session.summary {
            info.append("\(summary.total) 项需求")
            if summary.paused > 0 { info.append("\(summary.paused) 项暂停") }
        }
        if session.calls == 0 {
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
                    Image(systemName: session.project == nil ? "play.rectangle.fill" : "folder.fill")
                        .font(.title2).foregroundStyle(.teal.gradient)
                        .frame(width: 38, height: 38)
                        .background(.teal.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text(session.name).font(.headline).truncationMode(.middle)
                            if selected {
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
            Text(session.project == nil ? "此示例的任务与草稿会清空。" :
                "这个项目正在执行的任务会停止，未提交的输入会丢失。已登记的需求和其他项目不受影响。")
        }
        .task(id: session.browser.map(ObjectIdentifier.init)) {
            while !Task.isCancelled, session.browser != nil {
                await session.refresh()
                try? await Task.sleep(for: .seconds(3))
            }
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

private struct ProjectHome: View {
    @ObservedObject var workspace: TeamWorkspace
    let showMonitor: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                HStack(spacing: 18) {
                    Image(nsImage: NSApp.applicationIconImage)
                        .resizable().frame(width: 76, height: 76)
                    VStack(alignment: .leading, spacing: 5) {
                        Text("项目总览").font(.largeTitle.bold())
                        Text(workspace.projects.isEmpty ? "打开一个或多个 Git 项目，开始团队协作" :
                             "\(workspace.projects.count) 个项目 · 切换时保持运行")
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("离线示例", systemImage: "play.rectangle") { workspace.open() }
                        .teamBarButtons()
                    Button("打开项目…", systemImage: "folder.badge.plus") { workspace.choose() }
                        .buttonStyle(.borderedProminent).tint(.teal).keyboardShortcut("o")
                }
                .controlSize(.large).buttonBorderShape(.capsule)
                if workspace.sessions.isEmpty {
                    ContentUnavailableView {
                        Label("从项目文件夹开始", systemImage: "folder.badge.plus")
                    } description: {
                        Text("各项目独立保留任务、草稿和调用额度。也可以先体验离线示例。")
                    }
                    .frame(maxWidth: .infinity, minHeight: 244)
                } else {
                    ProjectList(workspace: workspace, sessions: workspace.sessions)
                        .padding(8)
                        .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 22))
                        .overlay(RoundedRectangle(cornerRadius: 22).stroke(.primary.opacity(0.06)))
                }
            }
            .frame(maxWidth: 920)
            .padding(.horizontal, 40).padding(.vertical, 54)
            .frame(maxWidth: .infinity)
        }
        .background {
            LinearGradient(colors: [.teal.opacity(0.10), .clear, .indigo.opacity(0.07)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
                .ignoresSafeArea()
        }
        .frame(minWidth: 820, minHeight: 580)
        .navigationTitle("RelayComb Team")
        .navigationSubtitle("本机项目")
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
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    private var title: String { session.project?.lastPathComponent ?? "离线示例 · 模拟回复" }
    private var subtitle: String {
        session.project == nil ? "RelayComb Team β · 关闭后重置" : "RelayComb Team β · 本机项目"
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
        if session.project != nil {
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
                Workbench(browser: browser, minimumInset: fullScreen ? TeamWebView.barHeight : 0)
                    .id(ObjectIdentifier(browser))
                    .ignoresSafeArea(.container, edges: .top)
            } else if !session.error.isEmpty {
                ContentUnavailableView {
                    Label("工作台未能打开", systemImage: "exclamationmark.triangle")
                } description: { Text(session.error) } actions: {
                    Button("重试") { session.open() }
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
            CallBudget(projectName: session.name) { limit in session.open(budget: limit) }
        }
        .alert("关闭「\(session.name)」的模型调用？", isPresented: $disabling) {
            Button("取消", role: .cancel) {}
            Button("关闭调用", role: .destructive) { session.open() }
        } message: {
            Text("这个项目会重新打开，运行中的任务会停止，未提交的输入会丢失。其他项目不受影响。")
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

private struct TeamWindow: View {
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
        .sheet(isPresented: $workspace.picking) { ProjectPicker(workspace: workspace) }
        .task {
            if checkingSample {
                DispatchQueue.main.asyncAfter(deadline: .now() + 40) { exit(1) }
                await checkSample()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
            workspace.stopAll()
        }
        .onDisappear { workspace.stopAll() }
    }

    private func checkSample() async {
        func verify(_ message: String, _ check: () async -> Bool) async {
            for _ in 0..<70 {
                if await check() { print("PASS · \(message)"); return }
                try? await Task.sleep(for: .milliseconds(100))
            }
            print("FAIL · \(message)")
            exit(1)
        }
        workspace.open()
        guard let session = workspace.current else { exit(1) }
        await verify("sample tasks and team graph rendered in WKWebView") {
            guard let view = session.browser?.view, view.window != nil else { return false }
            return (try? await view.evaluateJavaScript("""
                document.querySelectorAll('.ticket').length === 2 &&
                !!document.querySelector('#canvas .rc6g-port') &&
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
        await verify("team content clears the native title bar") {
            let overlap = view.convert(view.bounds, to: nil).maxY - window.contentLayoutRect.maxY
            let top = Int(max(overlap, view.safeAreaInsets.top, view.minimumInset).rounded(.up))
            guard top > 0 else { return false }
            return (try? await view.evaluateJavaScript("""
                document.documentElement.classList.contains('native-team') &&
                parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--team-inset')) === \(top) &&
                document.querySelector('#top').getBoundingClientRect().top >= \(top) - 1
                """)) as? Bool == true
        }
        if CommandLine.arguments.contains("--check-fullscreen") {
            window.toggleFullScreen(nil)
            await verify("full-screen controls clear the workbench") {
                guard window.styleMask.contains(.fullScreen), view.minimumInset >= TeamWebView.barHeight
                    else { return false }
                return (try? await view.evaluateJavaScript("""
                    document.querySelector('#top').getBoundingClientRect().top >= 51 &&
                    getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)'
                    """)) as? Bool == true
            }
            try? await Task.sleep(for: .milliseconds(1250))
            window.toggleFullScreen(nil)
            await verify("window restored after full screen") {
                !window.styleMask.contains(.fullScreen) && view.minimumInset == 0
            }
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
                second.summary?.total == 2 && firstHost.isRunning && secondHost.isRunning
        }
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
                session.sampleProcess === firstHost && second.browser == nil && !secondHost.isRunning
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
    var body: some Scene {
        Window("RelayComb Team", id: "workbench") { TeamWindow() }
            .defaultSize(width: 1320, height: 840)
            .windowToolbarStyle(.unified)
    }
}
