// macOS WebKit integration probe. Uses only the disposable loopback hub in webkit.py.
import AppKit
import WebKit

@main
@MainActor
final class Probe: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    private var receivedOverview = false
    private var liveTask = false
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "flowTitle", message.frameInfo.isMainFrame,
              let fields = message.body as? [String:Any],
              let signal = MobileSignal(fields) else { return }
        if signal.overview && fields["title"] as? String == "任务总览" { receivedOverview = true }
        if message.webView?.url?.isFileURL == false, signal.live, !signal.overview,
           signal.active == 1 && !signal.taskID.isEmpty { liveTask = true }
    }

    let server = Server(address: "127.0.0.1", port: CommandLine.arguments[1])!

    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        Task {
            do {
                let probe = Probe()
                try await probe.exercise()
                print("WebKit demo, station controls, mobile notification focus, cross-session node handoff, isolated hosted sign-in, rename and logout passed")
                exit(0)
            } catch {
                print("WebKit check failed: \((error as NSError).code)")
                exit(1)
            }
        }
        app.run()
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, url.isFileURL || server.permits(url) else {
            print("Unexpected navigation")
            exit(1)
        }
        decisionHandler(.allow)
    }

    func view(url: URL, size: CGSize) async throws -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "flowTitle")
        if size.width < 1200 {
            config.applicationNameForUserAgent = size.width < 500 ? "RelayCombPhone" : "RelayCombPad"
        }
        let view = WKWebView(frame: CGRect(origin: .zero, size: size), configuration: config)
        view.navigationDelegate = self
        let prepared = try await OriginRules.Prepared(for: url)
        guard let rules = prepared.matching(url),
              prepared.matching(URL(string: "https://other.example.org/")!) == nil,
              prepared.matching(URL(string: "http://127.0.0.1:1/")!) == nil
        else { throw URLError(.badURL) }
        view.configuration.userContentController.add(rules)
        if url.isFileURL { view.loadFileURL(url, allowingReadAccessTo: url) }
        else { view.load(URLRequest(url: url)) }
        return view
    }

    func wait(_ view: WKWebView, _ js: String, step: String) async throws {
        for _ in 0..<80 {
            try await Task.sleep(nanoseconds: 100_000_000)
            if let result = try? await view.evaluateJavaScript(js) as? Bool, result { return }
        }
        print("Timeout at \(step)")
        throw URLError(.timedOut)
    }

    func verifyStation(_ view: WKWebView) async throws {
        for enabled in [true, false] {
            let check = """
            typeof window.flowStation === 'function' &&
            window.flowStation(\(enabled)) === \(enabled) &&
            document.querySelector('main').classList.contains('station') === \(enabled)
            """
            guard try await view.evaluateJavaScript(check) as? Bool == true else {
                print("Station toggle did not match the requested canvas state")
                throw URLError(.cannotParseResponse)
            }
        }
    }

    func verifyDirectory(_ view: WKWebView) async throws {
        try await wait(view, """
            document.querySelector('#locate')?.getAttribute('aria-haspopup') === 'dialog' &&
            document.querySelector('#locate').offsetWidth > 0
            """, step: "native toolbar keeps node search reachable")
        _ = try await view.evaluateJavaScript("document.querySelector('#locate').click()")
        try await wait(view, """
            document.querySelector('#nodeDirectory dialog')?.open &&
            document.querySelector('.rc-nav-item')?.offsetHeight >= 44 &&
            document.querySelectorAll('.rc-nav-item').length <= 30 &&
            document.querySelector('.rc-nav-filters').offsetHeight >= 44
            """, step: "accessible node results")
        _ = try await view.evaluateJavaScript("""
            const directoryField = document.querySelector('.rc-nav-search');
            directoryField.value = 'absent-fixture-node';
            directoryField.dispatchEvent(new Event('input'))
            """)
        try await wait(view, "!!document.querySelector('.rc-nav-empty')", step: "empty node search")
        _ = try await view.evaluateJavaScript("document.querySelector('.rc-nav-close').click()")
        try await wait(view, """
            !document.querySelector('#nodeDirectory dialog').open &&
            !document.querySelector('.rc-nav-search').value &&
            !document.querySelector('.rc-nav-item')
            """, step: "clear transient node results")
    }

    func exercise() async throws {
        let reader = readLine()!
        let demo = URL(fileURLWithPath: CommandLine.arguments[2])
        let tablet = try await view(url: demo, size: CGSize(width: 820, height: 1060))
        try await wait(tablet, "window.demo === true && document.querySelector('#space').width > 0 && document.querySelector('#status').textContent.includes('演示')", step: "offline demo")
        try await wait(tablet, "window.flowEmbedToolbar?.() === true && !document.querySelector('#toolbar').offsetHeight", step: "use one native toolbar")
        try await verifyDirectory(tablet)
        try await wait(tablet, "document.querySelector('#recapOpen').click(), document.querySelector('#recap').open", step: "native review")
        _ = try await tablet.evaluateJavaScript("document.querySelector('#recapClose').click()")
        try await wait(tablet, """
            window.flowFollowLive?.(true) === true && window.flowIsFollowing?.() === true &&
            window.flowFollowLive?.(false) === false && window.flowEnergySaving?.(true) === true &&
            window.flowEnergySaving?.(false) === false && typeof window.flowPencilMark === 'function' &&
            typeof window.flowOperationsOpen === 'function' && typeof window.flowFocusTask === 'function'
            """, step: "follow, idle display, operations and Pencil bridge")
        try await wait(tablet, """
            window.flowPencilMark() === true && window.flowPencilMark() === false
            """, step: "toggle selected branch from Pencil")
        for tab in ["attention","delivery","devices","continuity","insights"] {
            try await wait(tablet, """
                window.flowOperationsOpen('\(tab)') === true &&
                  document.querySelector('#operations').open &&
                  document.querySelector('#opTabs [aria-pressed=true]')?.dataset.tab === '\(tab)'
                """, step: "open native menu destination " + tab)
        }
        _ = try await tablet.evaluateJavaScript("document.querySelector('#opClose').click()")
        try await verifyStation(tablet)
        guard receivedOverview else { throw URLError(.cannotParseResponse) }
        tablet.configuration.userContentController.removeScriptMessageHandler(forName:"flowTitle")
        let phone = try await view(url: server.root, size: CGSize(width: 390, height: 725))
        try await wait(phone, "!!document.getElementById('token') && typeof window.flowStation === 'undefined'", step: "reader form")
        _ = try await phone.evaluateJavaScript("token.value='invalid';token.form.requestSubmit()")
        try await wait(phone, "location.pathname==='/login' && !!document.querySelector('#notice').textContent", step: "invalid reader")
        _ = try await phone.evaluateJavaScript("token.value='\(reader)';token.form.requestSubmit()")
        try await wait(phone, "location.pathname==='/view/' && !!document.querySelector('main[data-hosted]')", step: "authenticated view")
        try await wait(phone, "document.querySelector('#status').textContent.includes('已同步')", step: "snapshot")
        try await wait(phone, "window.flowEmbedToolbar?.() === true", step: "phone toolbar")
        try await verifyDirectory(phone)
        _ = try await phone.evaluateJavaScript("""
            void window.flowFocusNotice('sync.fixture.demo','/root/review')
            """)
        try await wait(phone, "document.querySelector('#heading').textContent === '示例任务' && !document.querySelector('#renameTask').hidden", step: "open task")
        // On a phone the inspector starts collapsed and deliberately has no event DOM.
        // Open it without selecting a node so this verifies the notification's selection.
        _ = try await phone.evaluateJavaScript("if (document.querySelector('#dock').hidden) document.querySelector('#toggle').click()")
        try await wait(phone, "!document.querySelector('#dock').hidden && document.querySelector('#context').textContent.includes('示例审查')", step: "specific notification node")
        _ = try await phone.evaluateJavaScript("document.querySelector('#toggle').click()")
        try await wait(phone, "!document.querySelector('#context').textContent", step: "discard hidden inspector")
        // Opening the sheet must not publish. An explicit action shares the exact node.
        _ = try await phone.evaluateJavaScript("window.flowOperationsOpen('continuity')")
        try await wait(phone, "!!document.querySelector('#opContent .opLine:enabled') && !document.querySelector('.opForget')", step: "handoff opt-in")
        _ = try await phone.evaluateJavaScript("document.querySelector('#opContent .opLine').click()")
        try await wait(phone, "!!document.querySelector('.opForget:enabled')", step: "share review node")
        _ = try await phone.evaluateJavaScript("document.querySelector('#opClose').click()")
        let desktop = try await view(url: server.root, size: CGSize(width: 1280, height: 820))
        try await wait(desktop, "!!document.getElementById('token')", step: "second viewer")
        _ = try await desktop.evaluateJavaScript("token.value='\(reader)';token.form.requestSubmit()")
        try await wait(desktop, "document.querySelector('#status')?.textContent.includes('已同步')", step: "desktop snapshot")
        _ = try await desktop.evaluateJavaScript("window.flowOperationsOpen('continuity')")
        try await wait(desktop, "!!document.querySelector('.opForget:enabled')", step: "desktop marker")
        _ = try await desktop.evaluateJavaScript("document.querySelector('.opForget').previousElementSibling.click()")
        try await wait(desktop, "document.querySelector('#context').textContent.includes('示例审查')", step: "desktop node")
        desktop.configuration.userContentController.removeScriptMessageHandler(forName:"flowTitle")
        _ = try await phone.evaluateJavaScript("document.querySelector('#renameTask').click()")
        try await wait(phone, "document.querySelector('#rename').open", step: "editor")
        _ = try await phone.evaluateJavaScript("document.querySelector('#newTitle').value='改名示例';document.querySelector('#renameForm').requestSubmit()")
        try await wait(phone, "document.querySelector('#heading').textContent === '改名示例' && !document.querySelector('#rename').open", step: "rename")
        _ = try await phone.evaluateJavaScript("document.querySelector('form[action=\"/logout\"]').requestSubmit()")
        try await wait(phone, "location.pathname==='/' && !!document.getElementById('token') && typeof window.flowStation === 'undefined'", step: "logout")
        phone.configuration.userContentController.removeScriptMessageHandler(forName:"flowTitle")
        guard liveTask else {
            print("Phone did not receive a live task signal for the synthetic running agent")
            throw URLError(.cannotParseResponse)
        }
    }
}
