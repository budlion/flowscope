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
                print("WebKit demo, foreground recovery, station controls, mobile notification focus, cross-session node handoff, isolated hosted sign-in, rename and logout passed")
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

    func view(url: URL, size: CGSize, session: CanvasSession? = nil) async throws -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = session?.store ?? .nonPersistent()
        config.userContentController.add(self, name: "flowTitle")
        if size.width < 1200 {
            config.applicationNameForUserAgent = size.width < 500 ? "RelayCombPhone" : "RelayCombPad"
        }
        let view = WKWebView(frame: CGRect(origin: .zero, size: size), configuration: config)
        view.navigationDelegate = self
        // As in HostedView, a direct GET of /view/ still uses the rules for
        // the selected server root so /logout and / remain reachable.
        let root = url.isFileURL ? url : server.root
        let prepared = try await OriginRules.Prepared(for: root)
        guard let rules = prepared.matching(root),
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

    func isolatedScript(_ view: WKWebView, _ body: String) async throws -> Bool {
        let result: Any = try await withCheckedThrowingContinuation { continuation in
            view.callAsyncJavaScript(body, arguments: [:], in: nil, in: .defaultClient) {
                continuation.resume(with: $0)
            }
        }
        return result as? Bool == true
    }

    func assertHealthy(_ view: WKWebView, _ label: String) async throws {
        guard try await isolatedScript(view, CanvasRecovery.check) else {
            print("Incorrect blank-page detection on \(label)")
            throw URLError(.cannotParseResponse)
        }
    }

    func verifyResume(_ view: WKWebView) async throws {
        var opens = 0, failures = 0
        let session = CanvasSession()
        func coordinator() -> CanvasRecovery {
            CanvasRecovery(session: session, reopen: { opens += 1 }, failed: { _ in failures += 1 })
        }
        var recovery = coordinator()
        func expect(_ condition: Bool, _ label: String) throws {
            guard condition else {
                print("Resume check failed: \(label)")
                throw URLError(.cannotParseResponse)
            }
        }
        recovery.loading(view, active: true)
        recovery.finished(view)
        recovery.foreground(false, view: view)
        recovery.terminated(view)
        try await Task.sleep(for: .milliseconds(80))
        try expect(opens == 0 && recovery.phase == .terminated, "no background navigation")
        recovery.foreground(true, view: view)
        try await Task.sleep(for: .milliseconds(100))
        try expect(opens == 1 && recovery.phase == .idle, "one reopen on return")
        recovery = coordinator()
        recovery.loading(view, active: true)
        recovery.finished(view)
        recovery.terminated(view)
        try await Task.sleep(for: .milliseconds(100))
        try expect(opens == 1 && failures == 1 && recovery.phase == .idle, "no crash loop")

        // Withhold frame callbacks. Only a native deadline can make progress
        // when the content process cannot acknowledge the foreground check.
        session.manualRetry()
        _ = try await isolatedScript(view, """
            Object.defineProperty(document, "hidden", {value:false, configurable:true});
            window.requestAnimationFrame = callback => { window.heldFrame = callback; return 1; };
            return true;
            """)
        recovery.loading(view, active: true)
        recovery.finished(view)
        for _ in 0..<70 where opens == 1 { try await Task.sleep(for: .milliseconds(80)) }
        try expect(opens == 2 && failures == 1, "unresponsive renderer deadline")
        let pending = try await isolatedScript(view, """
            const held = !!window.heldFrame;
            window.heldFrame?.(); window.heldFrame?.();
            delete document.hidden;
            return held;
            """)
        try expect(pending && recovery.phase == .idle, "late frame was discarded")

        // Discard only this disposable demo's DOM. A dead renderer can still
        // have the last URL and a completed navigation.
        session.manualRetry()
        _ = try await view.evaluateJavaScript("document.body.replaceChildren()")
        recovery.loading(view, active: true)
        recovery.finished(view)
        recovery.foreground(false, view: view)
        try await Task.sleep(for: .milliseconds(450))
        try expect(opens == 2, "probe cancelled in background")
        recovery.foreground(true, view: view)
        for _ in 0..<25 where opens == 2 { try await Task.sleep(for: .milliseconds(80)) }
        try expect(opens == 3 && failures == 1, "blank foreground recovered")
        recovery.stop()
    }

    func exercise() async throws {
        let reader = readLine()!
        let demo = URL(fileURLWithPath: CommandLine.arguments[2])
        let tablet = try await view(url: demo, size: CGSize(width: 820, height: 1060))
        try await wait(tablet, "window.demo === true && document.querySelector('#space').width > 0 && document.querySelector('#status').textContent.includes('演示')", step: "offline demo")
        try await assertHealthy(tablet, "offline demo")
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
        try await verifyResume(tablet)
        tablet.configuration.userContentController.removeScriptMessageHandler(forName:"flowTitle")
        let session = CanvasSession()
        let phoneSize = CGSize(width: 390, height: 725)
        var phone = try await view(url: server.root, size: phoneSize, session: session)
        try await wait(phone, "!!document.getElementById('token') && typeof window.flowStation === 'undefined'", step: "reader form")
        try await assertHealthy(phone, "login")
        _ = try await phone.evaluateJavaScript("token.value='invalid';token.form.requestSubmit()")
        try await wait(phone, "location.pathname==='/login' && !!document.querySelector('#notice').textContent", step: "invalid reader")
        _ = try await phone.evaluateJavaScript("token.value='\(reader)';token.form.requestSubmit()")
        try await wait(phone, "location.pathname==='/view/' && !!document.querySelector('main[data-hosted]')", step: "authenticated view")
        try await wait(phone, "document.querySelector('#status').textContent.includes('已同步')", step: "snapshot")
        try await assertHealthy(phone, "hosted page")
        phone.configuration.userContentController.removeScriptMessageHandler(forName: "flowTitle")
        phone = try await view(url: server.root.appendingPathComponent("view", isDirectory: true),
                               size: phoneSize, session: session)
        try await wait(phone, "location.pathname === '/view/' && document.querySelector('#status')?.textContent.includes('已同步')",
                       step: "new WebView reuses only this dashboard's ephemeral login")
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
