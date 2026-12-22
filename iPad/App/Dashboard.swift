import SwiftUI
import WebKit

// Only a native tap can acquire the foreground idle-timer override. A page
// cannot request it, even when the viewer has an authenticated WebKit session.
@MainActor
private final class Station: ObservableObject {
    enum Mode { case unavailable, ready, entering, active }
    @Published private(set) var mode = Mode.unavailable
    @Published private(set) var connected = false
    @Published private(set) var name = ""
    @Published private(set) var darkCanvas: Bool?
    @Published private(set) var overview = true
    @Published private(set) var alert = false
    @Published private(set) var supportsOperations = false
    @Published private(set) var supportsHistory = false
    @Published private(set) var canFollow = false
    @Published private(set) var following = false
    @Published private(set) var dimmed = false
    @Published var conserve = true { didSet { wake() } }
    let alerts = MobileAlerts()
    private var idle: Task<Void,Never>?
    private weak var canvas: WKWebView?

    enum Operation: String { case attention, insights, history, delivery, devices, continuity }

    func open(_ tab: Operation) {
        guard connected, supportsOperations else { return }
        exit()
        canvas?.evaluateJavaScript("window.flowOperationsOpen?.('\(tab.rawValue)')")
    }

    func respond(to tap: NoticeTap) {
        guard connected, supportsOperations else { return }
        alerts.resolve(tap) { [weak self] target in
            guard let self, self.connected, self.supportsOperations else { return }
            guard let target else { self.open(.attention); return }
            self.exit()
            self.canvas?.callAsyncJavaScript("""
                if (typeof window.flowFocusNotice === 'function') return window.flowFocusNotice(task,node);
                return window.flowFocusTask?.(task);
                """, arguments: ["task":target.taskID, "node":target.node], in: nil, in: .page) { _ in }
        }
    }

    func toggleFollow() {
        guard connected, canFollow, let canvas else { return }
        wake()
        let page = generation
        canvas.evaluateJavaScript("window.flowFollowLive?.(\(!following))") { [weak self] value, _ in
            guard let self, page == self.generation else { return }
            self.following = (value as? Bool) == true
        }
    }

    func mark() {
        guard connected else { return }
        wake()
        canvas?.evaluateJavaScript("window.flowPencilMark?.()")
    }

    func wake() {
        idle?.cancel()
        idle = nil
        if dimmed {
            dimmed = false
            canvas?.evaluateJavaScript("window.flowEnergySaving?.(false)")
        }
        guard mode == .active, conserve else { return }
        idle = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(90)) } catch { return }
            guard let self, self.mode == .active else { return }
            self.dimmed = true
            _ = try? await self.canvas?.evaluateJavaScript("window.flowEnergySaving?.(true)")
        }
    }

    // Only the native UI can send these commands. The page can update
    // display text, but cannot request navigation or keep the screen awake.
    enum Action: String { case task, swarm, single, recapOpen, toggle, finish }
    func click(_ action: Action) {
        guard connected else { return }
        canvas?.evaluateJavaScript("if (!document.querySelector('dialog[open]')) document.getElementById('\(action.rawValue)')?.click()")
    }
    func signOut() {
        guard connected else { return }
        canvas?.evaluateJavaScript("document.querySelector('form[action=\"/logout\"]')?.requestSubmit()")
    }
    func updateTitle(_ message: WKScriptMessage) {
        guard let canvas, message.webView === canvas, message.frameInfo.isMainFrame,
              let item = message.body as? [String:Any], let text = item["title"] as? String,
              let all = item["overview"] as? Bool, let problem = item["alert"] as? Bool else { return }
        let title = String(text.prefix(128))
        if name != title { name = title }
        let dark = item["darkCanvas"] as? Bool
        if darkCanvas != dark { darkCanvas = dark }
        if overview != all { overview = all }
        if alert != problem { alert = problem }
        if !connected { connected = true }
        let signal = MobileSignal(item)
        if signal?.needsNotice(since: alerts.signal) == true { wake() }
        alerts.accept(signal)
        if let signal, following != signal.following { following = signal.following }
    }

    private var generation = 0
    private var previousIdleSetting: Bool?

    func attach(_ view: WKWebView, workspace: Workspace) {
        detach()
        guard let url = view.url, workspace.permits(url) else { return }
        let check: String
        switch workspace {
        case .hosted(let server):
            guard url.path(percentEncoded: true) == "/view/" else { return }
            alerts.attach(view, server: server)
            check = "!!document.querySelector('main[data-hosted] #space')"
        case .demo:
            check = "window.demo === true && !!document.getElementById('space')"
        }
        canvas = view
        let page = generation
        view.evaluateJavaScript("typeof window.flowStation === 'function' && \(check)") { [weak self] value, error in
            guard let self, self.generation == page, error == nil, value as? Bool == true else { return }
            view.evaluateJavaScript("""
            window.flowEmbedToolbar?.();
            [typeof window.flowOperationsOpen === 'function', typeof window.flowFollowLive === 'function',
             !!document.querySelector('#opTabs [data-tab="history"]')]
            """) { [weak self] result, _ in
                guard let self, self.generation == page,
                      let flags = result as? [Bool], flags.count == 3 else { return }
                self.supportsOperations = flags[0]
                self.canFollow = flags[1]
                self.supportsHistory = flags[2]
            }
            if UIDevice.current.userInterfaceIdiom == .pad { self.mode = .ready }
        }
    }

    func enter() {
        guard mode == .ready, let canvas, !canvas.isLoading,
              canvas.window?.windowScene?.activationState == .foregroundActive else { return }
        mode = .entering
        let page = generation
        canvas.evaluateJavaScript("window.flowStation(true) === true") { [weak self, weak canvas] value, error in
            guard let self, self.generation == page else { return }
            guard error == nil, value as? Bool == true, let canvas, !canvas.isLoading,
                  canvas.window?.windowScene?.activationState == .foregroundActive else {
                self.exit()
                return
            }
            self.previousIdleSetting = UIApplication.shared.isIdleTimerDisabled
            UIApplication.shared.isIdleTimerDisabled = true
            self.mode = .active
            self.wake()
        }
    }

    func exit() {
        guard mode == .entering || mode == .active else { return }
        generation += 1
        if let previousIdleSetting {
            UIApplication.shared.isIdleTimerDisabled = previousIdleSetting
            self.previousIdleSetting = nil
        }
        mode = .ready
        wake()
        canvas?.evaluateJavaScript("window.flowStation?.(false)", completionHandler: nil)
    }

    func detach() {
        alerts.disconnect()
        canvas = nil
        supportsOperations = false
        supportsHistory = false
        canFollow = false
        following = false
        connected = false
        name = ""
        darkCanvas = nil
        overview = true
        alert = false
        exit()
        generation += 1
        if mode != .unavailable { mode = .unavailable }
    }

    func detach(ifDisplaying view: WKWebView) {
        if canvas === view { detach() }
    }
}

private struct BarGlass: ViewModifier {
    @Environment(\.accessibilityReduceTransparency) private var solid
    @ViewBuilder func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), !solid {
            content.background { Capsule().fill(.ultraThinMaterial).opacity(0.36) }
                .glassEffect(.clear.interactive(), in: Capsule())
        } else {
            fallback(content)
        }
        #else
        fallback(content)
        #endif
    }

    private func fallback(_ content: Content) -> some View {
        content.background(solid ? .thickMaterial : .ultraThinMaterial, in: Capsule())
            .overlay(Capsule().stroke(.primary.opacity(0.10), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.07), radius: 5, y: 2)
    }
}

struct Dashboard: View {
    let workspace: Workspace
    var session: HTTPCookie? = nil
    var prepared: OriginRules.Prepared? = nil
    let onConnected: (Server) -> Void
    let disconnect: () -> Void
    @State private var loading = true
    @State private var problem: String?
    @State private var refresh = 0
    @State private var showingAlerts = false
    @StateObject private var station = Station()
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        NavigationStack {
            ZStack {
                HostedView(workspace: workspace, session: session, prepared: prepared, onConnected: onConnected,
                           loading: $loading, problem: $problem, refresh: refresh, station: station)
                    .opacity(problem == nil ? 1 : 0)
                    .accessibilityHidden(problem != nil)
                    .allowsHitTesting(problem == nil)
                if station.dimmed {
                    Button(action: station.wake) {
                        Color.black.opacity(0.55)
                            .overlay(alignment: .bottom) {
                                Label("节能显示 · 点按唤醒", systemImage: "moon.fill")
                                    .font(.subheadline).foregroundStyle(.white).padding(.bottom, 80)
                            }.contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityLabel("唤醒画布")
                }
                if loading {
                    ProgressView("正在打开画布…").padding(24).background(.thinMaterial, in: .rect(cornerRadius: 20))
                } else if let problem {
                    ContentUnavailableView {
                        Label("无法打开画布", systemImage: "network.slash")
                    } description: {
                        Text(problem)
                    } actions: {
                        Button("重试", action: reload).buttonStyle(.borderedProminent)
                        Button("返回服务器设置", action: disconnect)
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.hidden, for: .navigationBar)
            .safeAreaInset(edge: .top, spacing: 0) {
                if !station.connected && station.mode != .active { topBar }
            }
            .overlay(alignment: .top) {
                if station.connected && station.mode != .active { topBar }
            }
            .overlay(alignment: .topTrailing) {
                if station.mode == .active {
                    HStack(spacing: 2) {
                        if station.canFollow {
                            Button(action: station.toggleFollow) {
                                Image(systemName: station.following ? "location.fill" : "location")
                                    .foregroundStyle(station.following ? Color.teal : .primary)
                                    .frame(width: 46, height: 44).contentShape(Rectangle())
                            }.accessibilityLabel(station.following ? "停止跟随" : "跟随实时任务")
                            Divider().frame(height: 20)
                        }
                        Button(action: station.exit) {
                            Image(systemName: "arrow.down.right.and.arrow.up.left")
                                .frame(width: 46, height: 44).contentShape(Rectangle())
                        }
                        .accessibilityLabel("退出常驻")
                        .keyboardShortcut(.cancelAction)
                    }.font(.headline).buttonStyle(.plain)
                    .padding(.horizontal, 4).modifier(BarGlass())
                    .padding(10)
                }
            }
        }
        .onChange(of: phase) { if phase != .active { station.exit() } }
        .onDisappear { station.exit() }
        .onChange(of: station.connected) { if !station.connected { showingAlerts = false } }
        .onReceive(NotificationCenter.default.publisher(for: AlertDelegate.opened)) { notice in
            guard let tap = notice.object as? NoticeTap else { return }
            showingAlerts = false
            station.respond(to: tap)
        }
        .sheet(isPresented: $showingAlerts) {
            if case .hosted(let host) = workspace {
                AlertSettings(alerts: station.alerts, server: host)
            }
        }
    }

    private var endpoint: String {
        switch workspace {
        case .demo: return "离线演示"
        case .hosted(let server): return server.title
        }
    }

    private func goBack() {
        if station.connected && !station.overview {
            station.click(.swarm)
        } else {
            disconnect()
        }
    }

    private var topBar: some View {
        HStack(spacing: 11) {
            Button(action: goBack) {
                Image(systemName: "chevron.left").font(.system(size: 19, weight: .semibold))
                    .frame(width: 44, height: 44).contentShape(Circle())
            }
            .accessibilityLabel(station.connected && !station.overview ? "返回总览" : "返回服务器设置")
            .keyboardShortcut(.cancelAction)
            .modifier(BarGlass())

            Button { station.click(.task) } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(station.connected ? station.name : "RelayComb")
                        .font(.headline).truncationMode(.tail)
                    Text(endpoint).font(.caption).foregroundStyle(.secondary).truncationMode(.middle)
                }
                .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .disabled(!station.connected)
            .accessibilityHint("选择对话")

            HStack(spacing: 0) {
                if station.connected {
                    Button { station.click(.recapOpen) } label: {
                        Image(systemName: "waveform").frame(width: 44, height: 44)
                            .overlay(alignment: .topTrailing) {
                                if station.alert {
                                    Circle().fill(.red).frame(width: 6, height: 6).padding(6)
                                }
                            }
                            .contentShape(Rectangle())
                    }.accessibilityLabel(station.alert ? "回顾，有异常" : "回顾")
                }
                Menu {
                    if station.connected {
                        Button("选择任务", systemImage: "list.bullet") { station.click(.task) }
                        Button(station.overview ? "打开当前对话" : "返回总览",
                               systemImage: "square.grid.2x2") {
                            station.click(station.overview ? .single : .swarm)
                        }
                        Button("显示或收起活动面板", systemImage: "sidebar.right") { station.click(.toggle) }
                        Button("切换画布外观", systemImage: "circle.lefthalf.filled") { station.click(.finish) }
                    }
                    if station.connected, station.supportsOperations {
                        Button("注意力中心", systemImage: "bell.badge") { station.open(.attention) }
                        Menu("协作与交付", systemImage: "chart.bar.xaxis") {
                            Button("效能分析", systemImage: "chart.line.uptrend.xyaxis") { station.open(.insights) }
                            if station.supportsHistory {
                                Button("历史与关键路径", systemImage: "clock.arrow.circlepath") { station.open(.history) }
                            }
                            Button("交付核对", systemImage: "checklist") { station.open(.delivery) }
                            Button("设备健康", systemImage: "desktopcomputer") { station.open(.devices) }
                            Button("接力到 Mac 或其他设备", systemImage: "arrow.triangle.2.circlepath") { station.open(.continuity) }
                        }
                        if case .hosted = workspace {
                            Button("实时活动与通知", systemImage: "livephoto") { showingAlerts = true }
                        }
                    }
                    if station.mode == .ready || station.mode == .entering {
                        if station.canFollow {
                            Button(station.following ? "停止跟随" : "跟随实时任务",
                                   systemImage: station.following ? "location.fill" : "location",
                                   action: station.toggleFollow)
                            Toggle("常驻闲置 90 秒后节能", isOn: $station.conserve)
                        }
                        Button("常驻亮屏", systemImage: "display", action: station.enter)
                            .disabled(phase != .active || station.mode != .ready || loading || problem != nil)
                    }
                    Button("刷新", systemImage: "arrow.clockwise", action: reload)
                        .disabled(loading).keyboardShortcut("r")
                    Divider()
                    if station.connected, case .hosted = workspace {
                        Button("退出登录", systemImage: "rectangle.portrait.and.arrow.right") {
                            station.signOut()
                        }
                    }
                    Button(workspace == .demo ? "结束演示" : "返回服务器设置",
                           systemImage: "chevron.backward", action: disconnect)
                } label: {
                    Image(systemName: "ellipsis").frame(width: 44, height: 44).contentShape(Rectangle())
                }.accessibilityLabel("更多操作")
            }
            .font(.system(size: 18, weight: .medium)).fixedSize()
            .padding(.horizontal, station.connected ? 2 : 0).modifier(BarGlass())
        }
        .buttonStyle(.plain).tint(.primary).foregroundStyle(.primary)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.horizontal, 14).padding(.vertical, 7)
        .background {
            if reduceTransparency || contrast == .increased {
                Color(uiColor: .systemBackground).ignoresSafeArea(edges: .top)
            } else {
                let matched = station.darkCanvas == (scheme == .dark)
                Rectangle().fill(matched ? .thinMaterial : .thickMaterial)
                    .mask(LinearGradient(stops: [
                        .init(color: .black, location: 0),
                        .init(color: .black.opacity(0.9), location: 0.72),
                        .init(color: .clear, location: 1)
                    ], startPoint: .top, endPoint: .bottom))
                    .ignoresSafeArea(edges: .top)
                    .allowsHitTesting(false)
            }
        }
    }


    private func reload() {
        station.detach()
        loading = true
        problem = nil
        refresh += 1
    }
}

private struct HostedView: UIViewRepresentable {
    let workspace: Workspace
    var session: HTTPCookie? = nil
    var prepared: OriginRules.Prepared? = nil
    let onConnected: (Server) -> Void
    @Binding var loading: Bool
    @Binding var problem: String?
    let refresh: Int
    let station: Station

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.applicationNameForUserAgent = UIDevice.current.userInterfaceIdiom == .pad
            ? "RelayCombPad" : "RelayCombPhone"
        // Even older relays can offer a detached window. Keep this client single-window.
        config.userContentController.addUserScript(WKUserScript(
            source: "document.getElementById('pop')?.setAttribute('hidden', '');",
            injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        config.userContentController.add(context.coordinator, name: "flowTitle")
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.allowsLinkPreview = false
        view.scrollView.bounces = false
        if UIDevice.current.userInterfaceIdiom == .pad {
            let pencil = UIPencilInteraction()
            pencil.delegate = context.coordinator
            view.addInteraction(pencil)
            let touch = UITapGestureRecognizer(target: context.coordinator,
                                                action: #selector(Coordinator.touched))
            touch.cancelsTouchesInView = false
            touch.delaysTouchesEnded = false
            touch.delegate = context.coordinator
            view.addGestureRecognizer(touch)
            view.scrollView.panGestureRecognizer.addTarget(context.coordinator,
                                                          action: #selector(Coordinator.pan(_:)))
        }
        context.coordinator.open(view)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        let coordinator = context.coordinator
        let needsReload = coordinator.parent.refresh != refresh
        coordinator.parent = self
        if needsReload { coordinator.open(view) }
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.parent.station.detach(ifDisplaying: view)
        view.configuration.userContentController.removeScriptMessageHandler(forName: "flowTitle")
        view.navigationDelegate = nil
        view.stopLoading()
        coordinator.cancel()
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler,
                             UIPencilInteractionDelegate, UIGestureRecognizerDelegate {
        func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
            parent.station.mark()
        }
        @objc func touched() { parent.station.wake() }
        @objc func pan(_ recognizer: UIPanGestureRecognizer) {
            if recognizer.state == .began || recognizer.state == .ended { touched() }
        }
        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            true
        }

        func userContentController(_ controller: WKUserContentController,
                                   didReceive message: WKScriptMessage) {
            guard message.name == "flowTitle", let url = message.webView?.url,
                  parent.workspace.permits(url) else { return }
            parent.station.updateTitle(message)
        }
        var parent: HostedView
        private var rulesTask: Task<Void, Never>?
        private var installed = false
        private var signedIn = false

        init(_ parent: HostedView) { self.parent = parent }

        func cancel() {
            rulesTask?.cancel()
            rulesTask = nil
        }

        func open(_ view: WKWebView) {
            cancel()
            rulesTask = Task { [weak self, weak view] in
                guard let self, let view, let url = parent.workspace.start else {
                    self?.fail("演示文件不可用，请检查应用是否完整。")
                    return
                }
                if !installed {
                    do {
                        let list: WKContentRuleList
                        if let existing = parent.prepared?.matching(url) {
                            list = existing
                        } else {
                            list = try await OriginRules.make(for: url)
                        }
                        guard !Task.isCancelled else { return }
                        view.configuration.userContentController.add(list)
                        installed = true
                    } catch {
                        if !Task.isCancelled { fail("无法启用连接保护，请重试。") }
                        return
                    }
                }
                if url.isFileURL {
                    view.loadFileURL(url, allowingReadAccessTo: url)
                } else {
                    if !signedIn, let cookie = parent.session, parent.refresh == 0 {
                        await view.configuration.websiteDataStore.httpCookieStore.setCookie(cookie)
                        guard !Task.isCancelled else {return}
                        signedIn = true
                    }
                    // Always use GET. Reloading a failed sign-in must never resubmit the reader.
                    let target = signedIn ? url.appendingPathComponent("view", isDirectory: true) : url
                    view.load(URLRequest(url: target, cachePolicy: .reloadIgnoringLocalCacheData,
                                         timeoutInterval: 20))
                }
            }
        }

        private func fail(_ message: String) {
            parent.station.detach()
            parent.problem = message
            parent.loading = false
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard action.targetFrame?.isMainFrame == true,
                  let url = action.request.url, parent.workspace.permits(url) else {
                decisionHandler(.cancel)
                if action.targetFrame?.isMainFrame == true { fail("已阻止跳转到其他地址。请确认服务器配置。") }
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            guard response.isForMainFrame, let url = response.response.url,
                  parent.workspace.permits(url) else {
                decisionHandler(.cancel)
                fail("请检查服务器地址，已阻止非预期页面。")
                return
            }
            if let http = response.response as? HTTPURLResponse {
                let loginFailure = http.statusCode == 401 && url.path == "/login"
                guard http.mimeType == "text/html", http.statusCode == 200 || loginFailure else {
                    decisionHandler(.cancel)
                    fail(http.statusCode == 429 ? "访问频率过高，请稍后重试。" :
                            "服务器响应异常（\(http.statusCode)）。请检查托管 Web 的地址和端口。")
                    return
                }
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            parent.station.detach()
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            parent.loading = false
            if parent.problem == nil { parent.station.attach(webView, workspace: parent.workspace) }
            if case .hosted(let server) = parent.workspace, let url = webView.url,
               server.permits(url) {
                signedIn = url.path(percentEncoded: true) == "/view/"
                if signedIn { parent.onConnected(server) }
            }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                     withError error: Error) {
            if (error as NSError).code != NSURLErrorCancelled {
                fail("请检查网络、HTTPS 证书和服务器地址。使用本机回环时，请检查此设备的隧道。")
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            if (error as NSError).code != NSURLErrorCancelled { fail("加载中断，请重试。") }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            fail("画布已暂停，请重新载入。")
        }
    }
}
