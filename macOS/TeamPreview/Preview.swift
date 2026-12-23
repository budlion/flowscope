import SwiftUI
import WebKit

private let checkingSample = CommandLine.arguments.contains("--check-sample")

// Independent of the 5.x viewer, its credentials and Sparkle channel.
@MainActor final class Session: ObservableObject {
    @Published var endpoint: URL?
    @Published var error = ""
    @Published var project: URL?
    @Published var calls = 0
    private var child: Process?
    private var parentPipe: Pipe?

    func stop() {
        endpoint = nil
        child = nil
        try? parentPipe?.fileHandleForWriting.close()
        parentPipe = nil
    }

    func open(_ directory: URL? = nil, budget: Int = 0) {
        let previous = child
        stop()
        project = directory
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
        task.arguments = ["python3", "-ISB", entry.path] + (directory.map { [$0.path, String(budget)] } ?? [])
        task.currentDirectoryURL = Bundle.main.resourceURL!
        task.standardInput = parent
        task.standardOutput = answer
        task.standardError = FileHandle.nullDevice
        DispatchQueue.global(qos: .userInitiated).async {
            if let previous, previous.isRunning { previous.waitUntilExit() }
            do {
                try task.run()
                let line = String(decoding: answer.fileHandleForReading.availableData, as: UTF8.self)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                DispatchQueue.main.async {
                    guard self.child === task else { return }
                    if let url = URL(string: line), url.host == "127.0.0.1",
                       url.scheme == "http", url.port != nil, url.fragment != nil {
                        if checkingSample { print("PASS · sample service ready") }
                        self.endpoint = url
                    } else {
                        self.error = [
                            "tools": "未找到 Claude Code 或 Antigravity CLI。请安装并登录两项工具，或关闭执行后重试。",
                            "project": "请选择含有提交记录的 Git 根目录，并关闭该项目的其他工作台。",
                            "git": "请安装 Git 或 Xcode 命令行工具后重试。"
                        ][line] ?? "请检查 Python 3、Git 和本机目录权限后重试。"
                        if checkingSample { print(self.error) }
                    }
                }
                task.waitUntilExit()
            } catch { }
            DispatchQueue.main.async {
                guard self.child === task else { return }
                self.endpoint = nil
                if self.error.isEmpty { self.error = "本机工作台已停止。请检查 Python 3 和 Git 后重新打开。" }
            }
        }
    }

    func confirmSwitch() -> Bool {
        guard endpoint != nil else { return true }
        let alert = NSAlert()
        alert.messageText = "结束当前会话？"
        alert.informativeText = project == nil ? "离开示例后，本次模拟记录会清空。" :
            "正在执行的任务会停止，未提交的输入会丢失。已登记的需求保存在本机。"
        alert.addButton(withTitle: "继续")
        alert.addButton(withTitle: "取消")
        return alert.runModal() == .alertFirstButtonReturn
    }

    func choose() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "打开 Git 项目"
        panel.message = "选择可信的项目根目录。默认关闭模型调用，工作记录以明文保存在本机。"
        if panel.runModal() == .OK, let url = panel.url, confirmSwitch() { open(url) }
    }

    func changeBudget() {
        guard let root = project else { return }
        if calls > 0 {
            if confirmSwitch() { open(root) }
            return
        }
        let alert = NSAlert()
        alert.messageText = "允许本次调用 Claude Code 和 Antigravity？"
        alert.informativeText = "领取任务时会发送需求、交接材料、所选文件或候选差异，可能产生费用。请只使用已获准分享的内容。重新打开会话后，需要重新领取任务。\n\n本次调用次数上限（1–100，含失败尝试，费用另计）"
        let input = NSTextField(string: "12")
        input.frame.size = NSSize(width: 256, height: 26)
        input.setAccessibilityLabel("本次调用次数上限")
        alert.accessoryView = input
        alert.addButton(withTitle: "取消")
        alert.addButton(withTitle: "重新打开并允许调用")
        guard alert.runModal() == .alertSecondButtonReturn else { return }
        guard let n = Int(input.stringValue), (1...100).contains(n) else {
            let warning = NSAlert()
            warning.messageText = "请输入 1 至 100 之间的整数"
            warning.runModal()
            return
        }
        open(root, budget: n)
    }
}

struct Workbench: NSViewRepresentable {
    let endpoint: URL
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.load(URLRequest(url: endpoint))
        return view
    }
    func updateNSView(_ view: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKDownloadDelegate {
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard checkingSample else { return }
            print("PASS · WebKit document loaded")
            Task { @MainActor in
                for _ in 0..<50 {
                    let rendered = try? await webView.evaluateJavaScript("""
                        document.querySelectorAll('.ticket').length === 2 &&
                        !!document.querySelector('#canvas .rc6g-port') &&
                        document.querySelector('#rail').textContent.includes('离线示例')
                        """)
                    if rendered as? Bool == true {
                        print("PASS · sample tasks and team graph rendered in WKWebView")
                        NSApp.terminate(nil)
                        return
                    }
                    try? await Task.sleep(for: .milliseconds(180))
                }
                print("FAIL · sample graph did not render")
                exit(1)
            }
        }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if action.shouldPerformDownload && action.request.url?.scheme == "blob" {
                decisionHandler(.download)
            } else {
                decisionHandler(action.request.url?.host == "127.0.0.1" ? .allow : .cancel)
            }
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

@main struct Preview: App {
    @StateObject private var session = Session()
    var body: some Scene {
        Window("RelayComb Team", id: "workbench") {
            ZStack {
                if let url = session.endpoint {
                    Workbench(endpoint: url).id(url)
                } else if !session.error.isEmpty {
                    ContentUnavailableView {
                        Label("工作台未能打开", systemImage: "exclamationmark.triangle")
                    } description: { Text(session.error) } actions: {
                        Button("重试") { session.open(session.project) }
                    }
                } else {
                    ProgressView("正在打开团队工作台…")
                }
            }
            .frame(minWidth: 820, maxWidth: .infinity, minHeight: 580, maxHeight: .infinity)
            .navigationTitle(session.project?.lastPathComponent ?? "离线示例 · 模拟回复")
            .navigationSubtitle(session.project == nil ? "RelayComb Team β · 退出后重置" : "RelayComb Team β · 本机项目")
            .toolbar {
                if session.project != nil {
                    Button("返回示例", systemImage: "house") {
                        if session.confirmSwitch() { session.open() }
                    }
                    Button(session.calls == 0 ? "开启调用…" : "关闭调用",
                           systemImage: session.calls == 0 ? "bolt.slash" : "bolt.fill") {
                        session.changeBudget()
                    }.labelStyle(.titleAndIcon)
                }
                Button("打开项目…", systemImage: "folder") { session.choose() }
                    .labelStyle(.titleAndIcon).keyboardShortcut("o")
            }
            .onAppear {
                session.open()
                if checkingSample {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 25) { exit(1) }
                }
            }
            .onDisappear { session.stop() }
        }
        .defaultSize(width: 1320, height: 840)
        .windowToolbarStyle(.unifiedCompact)
    }
}
