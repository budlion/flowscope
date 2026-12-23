import Combine
import WebKit

/// Scoped to a single dashboard. Replacing an unresponsive WebKit view must
/// not lose its ephemeral cookies or reset the automatic recovery limit.
@MainActor
final class CanvasSession: ObservableObject {
    let store = WKWebsiteDataStore.nonPersistent()
    var signedIn = false
    fileprivate var lastReopen: TimeInterval?

    func manualRetry() { lastReopen = nil }
}

/// One foreground check per scene transition. A normal resume never navigates.
@MainActor
final class CanvasRecovery {
    enum Phase { case idle, loading, ready, terminated }
    private(set) var phase = Phase.idle
    private var active = false
    private var generation = 0
    private var timer: Task<Void, Never>?
    private let session: CanvasSession
    private let reopen: () -> Void
    private let failed: (String) -> Void

    init(session: CanvasSession, reopen: @escaping () -> Void, failed: @escaping (String) -> Void) {
        self.session = session
        self.reopen = reopen
        self.failed = failed
    }

    private func invalidate() {
        generation += 1
        timer?.cancel()
        timer = nil
    }

    func stop() {
        invalidate()
        phase = .idle
    }

    func loading(_ view: WKWebView, active: Bool) {
        phase = .loading
        foreground(active, view: view)
    }

    func finished(_ view: WKWebView) {
        guard phase == .loading else { return }
        phase = .ready
        foreground(active, view: view)
    }

    func terminated(_ view: WKWebView) {
        guard phase != .idle else { return }
        phase = .terminated
        foreground(active, view: view)
    }

    func foreground(_ active: Bool, view: WKWebView) {
        invalidate()
        self.active = active
        guard active, phase != .idle else { return }
        // SwiftUI may still be laying out the window. Never mutate its
        // bindings synchronously from updateUIView.
        switch phase {
        case .idle: break
        case .terminated: after(.zero, view) { recovery, _ in recovery.restore() }
        case .loading:
            after(.seconds(25), view) { recovery, canvas in
                canvas.stopLoading()
                recovery.fail("画布加载超时，请重试。")
            }
        case .ready:
            after(.milliseconds(300), view) { $0.probe($1) }
        }
    }

    private func after(_ delay: Duration, _ view: WKWebView,
                       _ action: @escaping @MainActor (CanvasRecovery, WKWebView) -> Void) {
        timer?.cancel()
        timer = Task { [weak self, weak view] in
            do { try await Task.sleep(for: delay) } catch { return }
            guard !Task.isCancelled, let self, let view, self.active else { return }
            action(self, view)
        }
    }

    // Return only a Boolean. A login form and a canvas with zero tasks are
    // both valid. Ask for a fresh frame without resetting the camera/playhead.
    static let check = """
    const body = document.body;
    if (!body || !body.childElementCount) return false;
    const surface = document.querySelector('main #space');
    if (!surface) return !!document.querySelector('form[action="/login"]');
    const rect = surface.getBoundingClientRect();
    if (!rect.width || !rect.height || !surface.width || !surface.height) return false;
    const context = surface.getContext('2d');
    if (!context || context.isContextLost?.()) return false;
    window.dispatchEvent(new Event('resize'));
    // WebKit suspends animation frames under an occluding sheet. The
    // canvas already invalidates itself on the next visibilitychange.
    if (document.hidden) return true;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    return surface.isConnected && !context.isContextLost?.();
    """

    private func probe(_ view: WKWebView) {
        if view.isLoading { loading(view, active: active); return }
        let token = generation
        // JavaScript itself cannot time out a suspended content process.
        after(.seconds(4), view) { recovery, _ in recovery.restore() }
        view.callAsyncJavaScript(Self.check, arguments: [:], in: nil, in: .defaultClient) {
            [weak self, weak view] result in
            guard let self, self.generation == token, view != nil else { return }
            self.invalidate()
            if case .success(let ok) = result, ok as? Bool == true { return }
            self.restore()
        }
    }

    private func restore() {
        stop()
        let now = ProcessInfo.processInfo.systemUptime
        if let lastReopen = session.lastReopen, now - lastReopen < 30 {
            fail("画布未能恢复，请重新载入。")
            return
        }
        session.lastReopen = now
        reopen()
    }

    private func fail(_ message: String) {
        stop()
        failed(message)
    }
}
