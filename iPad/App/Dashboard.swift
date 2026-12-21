import SwiftUI
import WebKit

struct Dashboard: View {
    let workspace: Workspace
    let onConnected: (Server) -> Void
    let disconnect: () -> Void
    @State private var loading = true
    @State private var problem: String?
    @State private var refresh = 0

    var body: some View {
        NavigationStack {
            ZStack {
                HostedView(workspace: workspace, onConnected: onConnected,
                           loading: $loading, problem: $problem, refresh: refresh)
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
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(action: disconnect) {
                        Label(workspace == .demo ? "结束演示" : "断开连接", systemImage: "xmark")
                    }.keyboardShortcut(.cancelAction)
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
                    Button(action: reload) { Label("刷新", systemImage: "arrow.clockwise") }
                        .disabled(loading).keyboardShortcut("r")
                }
            }
        }
    }

    private func reload() {
        loading = true
        problem = nil
        refresh += 1
    }
}

private struct HostedView: UIViewRepresentable {
    let workspace: Workspace
    let onConnected: (Server) -> Void
    @Binding var loading: Bool
    @Binding var problem: String?
    let refresh: Int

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
                    // Always use GET. Reloading a failed sign-in must never resubmit the reader.
                    let target = signedIn ? url.appendingPathComponent("view", isDirectory: true) : url
                    view.load(URLRequest(url: target, cachePolicy: .reloadIgnoringLocalCacheData,
                                         timeoutInterval: 20))
                }
            }
        }

        private func fail(_ message: String) {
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

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            parent.loading = false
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
