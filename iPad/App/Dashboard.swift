import SwiftUI
import WebKit

// Only a native tap can acquire the foreground idle-timer override. A page
// cannot request it, even when the viewer has an authenticated WebKit session.
@MainActor
private final class Station: ObservableObject {
    enum Mode { case unavailable, ready, entering, active }
    @Published private(set) var mode = Mode.unavailable
    private weak var canvas: WKWebView?
    private var generation = 0
    private var previousIdleSetting: Bool?

    func attach(_ view: WKWebView, workspace: Workspace) {
        detach()
        guard UIDevice.current.userInterfaceIdiom == .pad,
              let url = view.url, workspace.permits(url) else { return }
        let check: String
        switch workspace {
        case .hosted:
            guard url.path(percentEncoded: true) == "/view/" else { return }
            check = "!!document.querySelector('main[data-hosted] #space')"
        case .demo:
            check = "window.demo === true && !!document.getElementById('space')"
        }
        canvas = view
        let page = generation
        view.evaluateJavaScript("typeof window.flowStation === 'function' && \(check)") { [weak self] value, error in
            guard let self, self.generation == page, error == nil, value as? Bool == true else { return }
            self.mode = .ready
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
        canvas?.evaluateJavaScript("window.flowStation?.(false)", completionHandler: nil)
    }

    func detach() {
        canvas = nil
        exit()
        generation += 1
        if mode != .unavailable { mode = .unavailable }
    }

    func detach(ifDisplaying view: WKWebView) {
        if canvas === view { detach() }
    }
}

struct Dashboard: View {
    let workspace: Workspace
    var session: HTTPCookie? = nil
    let onConnected: (Server) -> Void
    let disconnect: () -> Void
    @State private var loading = true
    @State private var problem: String?
    @State private var refresh = 0
    @StateObject private var station = Station()
    @Environment(\.scenePhase) private var phase

    var body: some View {
        NavigationStack {
            ZStack {
                HostedView(workspace: workspace, session: session, onConnected: onConnected,
                           loading: $loading, problem: $problem, refresh: refresh, station: station)
                    .opacity(problem == nil ? 1 : 0)
                    .accessibilityHidden(problem != nil)
                    .allowsHitTesting(problem == nil)
                if loading {
                    ProgressView("正在打开画布…").padding(24).background(.regularMaterial, in: .rect(cornerRadius: 20))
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
            .toolbar(station.mode == .active ? .hidden : .visible, for: .navigationBar)
            .overlay(alignment: .topTrailing) {
                if station.mode == .active {
                    Button(action: station.exit) {
                        ViewThatFits(in: .horizontal) {
                            Label("退出常驻", systemImage: "arrow.down.right.and.arrow.up.left")
                                .fixedSize(horizontal: true, vertical: false)
                            Image(systemName: "arrow.down.right.and.arrow.up.left")
                        }
                        .font(.subheadline.weight(.medium))
                        .padding(.horizontal, 8).frame(width: 112, height: 44)
                        .background(.regularMaterial, in: Capsule())
                    }
                    .accessibilityLabel("退出常驻")
                    .keyboardShortcut(.cancelAction)
                    .padding(10)
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if station.mode != .active {
                        Button(action: disconnect) {
                            Label(workspace == .demo ? "结束演示" : "断开连接", systemImage: "xmark")
                        }.keyboardShortcut(.cancelAction)
                    }
                }
                ToolbarItem(placement: .principal) {
                    switch workspace {
                    case .demo:
                        Label("离线演示", systemImage: "play.circle")
                    case .hosted(let server):
                        Label(server.root.absoluteString.dropLast().description,
                              systemImage: server.root.scheme == "https" ? "lock.fill" : "cable.connector")
                            .font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.middle)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    if station.mode == .ready || station.mode == .entering {
                        Button(action: station.enter) {
                            Label("常驻亮屏", systemImage: "display").labelStyle(.titleAndIcon)
                        }
                        .accessibilityHint("隐藏工具栏，前台保持屏幕常亮")
                        .disabled(phase != .active || station.mode != .ready || loading || problem != nil)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(action: reload) { Label("刷新", systemImage: "arrow.clockwise") }
                        .disabled(loading).keyboardShortcut("r")
                }
            }
        }
        .onChange(of: phase) { if phase != .active { station.exit() } }
        .onDisappear { station.exit() }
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
            ? "FlowScopePad" : "FlowScopePhone"
        // Even older relays can offer a detached window. Keep this client single-window.
        config.userContentController.addUserScript(WKUserScript(
            source: "document.getElementById('pop')?.setAttribute('hidden', '');",
            injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.allowsLinkPreview = false
        view.scrollView.bounces = false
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
        view.navigationDelegate = nil
        view.stopLoading()
        coordinator.cancel()
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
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
                        let list = try await OriginRules.make(for: url)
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
