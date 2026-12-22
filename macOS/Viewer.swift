import SwiftUI
import WebKit
import Security

@main
struct RelayCombViewer: App {
    var body: some Scene {
        WindowGroup("RelayComb") {
            Viewer().frame(minWidth: 620, minHeight: 540)
        }
        .defaultSize(width: 1120, height: 760)
        .windowToolbarStyle(.unifiedCompact)
    }
}

private struct Viewer: View {
    @AppStorage("lastHost") private var host = ""
    @AppStorage("lastPort") private var port = 443
    @AppStorage("paired") private var paired = false
    @State private var space: Workspace? = CommandLine.arguments.contains("--demo") ? .demo : nil
    @State private var cookie: HTTPCookie?
    @State private var error: String?
    @State private var loading = true
    @State private var generation = UUID()

    var body: some View {
        Group {
            if let space {
                ZStack {
                    Browser(space: space, session: cookie, error: $error, loading: $loading)
                        .id(generation)
                        .privacySensitive()
                    if let error {
                        ContentUnavailableView {
                            Label("连接中断", systemImage: "network.slash")
                        } description: {
                            Text(error)
                        } actions: {
                            Button("重新载入", action: reload)
                            Button("返回连接", action: leave)
                        }.background(.regularMaterial)
                    } else if loading {
                        ProgressView("正在载入").padding(20).background(.regularMaterial, in: .rect(cornerRadius: 18))
                    }
                }
                .navigationSubtitle(space == .demo ? "离线演示" : host)
                .toolbar {
                    ToolbarItem(placement: .navigation) {
                        Button("服务器与设备", systemImage: "chevron.left", action: leave)
                            .help("返回服务器与设备")
                    }
                    ToolbarItem {
                        Button("重新载入", systemImage: "arrow.clockwise", action: reload)
                            .keyboardShortcut("r")
                    }
                }
            } else {
                ScrollView {
                    VStack(spacing: 18) {
                        Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 80, height: 80)
                        Text("RelayComb").font(.system(.largeTitle, design: .rounded).bold())
                        ConnectionPanel(host: host, port: port, saved: paired, connect: connect)
                            .id(host + String(port))
                            .padding(24).background(.regularMaterial, in: .rect(cornerRadius: 24))
                        Text("连接已部署的服务器，查看上报设备的任务。")
                            .font(.callout).foregroundStyle(.secondary)
                        HStack(spacing: 20) {
                            Button("离线演示", systemImage: "play.circle") { space = .demo }
                            if !host.isEmpty {
                                Button("忘记服务器", role: .destructive) {
                                    if let server = Server(address: host, port: String(port)) {
                                        SecItemDelete(Vault.query(server, false) as CFDictionary)
                                    }
                                    host = ""
                                    port = 443
                                    paired = false
                                }
                            }
                        }.buttonStyle(.link)
                    }.frame(maxWidth: 420).padding(32).frame(maxWidth: .infinity)
                }.background {
                    LinearGradient(colors: [.mint.opacity(0.14), .clear, .indigo.opacity(0.1)],
                                   startPoint: .topLeading, endPoint: .bottomTrailing)
                        .ignoresSafeArea()
                }
            }
        }.tint(.teal)
    }

    private func leave() {
        space = nil
        cookie = nil
        error = nil
        loading = true
    }

    private func reload() {
        error = nil
        loading = true
        generation = UUID()
    }

    private func connect(_ server: Server, _ key: String) async throws {
        if !key.isEmpty {
            let value = try await PairAPI.login(server, key: key)
            try Task.checkCancellation()
            try Vault.put(key, for: server)
            cookie = value
        }
        host = server.host
        port = server.port
        paired = cookie != nil
        space = .hosted(server)
    }
}

private struct Browser: NSViewRepresentable {
    let space: Workspace
    let session: HTTPCookie?
    @Binding var error: String?
    @Binding var loading: Bool

    func makeCoordinator() -> Navigation { Navigation(self) }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        context.coordinator.open(view)
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {}

    static func dismantleNSView(_ view: WKWebView, coordinator: Navigation) {
        coordinator.task?.cancel()
        view.navigationDelegate = nil
        view.stopLoading()
    }

    @MainActor final class Navigation: NSObject, WKNavigationDelegate {
        let pane: Browser
        var task: Task<Void, Never>?

        init(_ pane: Browser) { self.pane = pane }

        func open(_ view: WKWebView) {
            task = Task { [weak self, weak view] in
                guard let self, let view, let root = pane.space.start else { return }
                do {
                    let rules = try await OriginRules.make(for: root)
                    try Task.checkCancellation()
                    view.configuration.userContentController.add(rules)
                    if root.isFileURL {
                        view.loadFileURL(root, allowingReadAccessTo: root)
                        return
                    }
                    var url = root
                    if let cookie = pane.session {
                        await view.configuration.websiteDataStore.httpCookieStore.setCookie(cookie)
                        try Task.checkCancellation()
                        url = root.appendingPathComponent("view", isDirectory: true)
                    }
                    view.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20))
                } catch {
                    if !Task.isCancelled { pane.error = "无法启用连接保护，请重试。" }
                }
            }
        }

        func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard action.targetFrame?.isMainFrame == true, let url = action.request.url,
                  pane.space.permits(url) else { decisionHandler(.cancel); return }
            decisionHandler(.allow)
        }

        func webView(_ view: WKWebView, decidePolicyFor response: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            let http = response.response as? HTTPURLResponse
            guard response.isForMainFrame, let url = response.response.url,
                  pane.space.permits(url), response.response.mimeType == "text/html",
                  url.isFileURL || http?.statusCode == 200 || (http?.statusCode == 401 && url.path == "/login")
            else {
                decisionHandler(.cancel)
                pane.error = "请确认服务器地址和访问权限。"
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) { pane.loading = false }

        func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                     withError error: Error) {
            if (error as? URLError)?.code != .cancelled { pane.error = "请检查网络与服务器设置。" }
        }

        func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            webView(view, didFailProvisionalNavigation: navigation, withError: error)
        }

        func webViewWebContentProcessDidTerminate(_ view: WKWebView) { pane.error = "页面需要重新载入。" }
    }
}
