import ActivityKit
import SwiftUI
import UserNotifications
import WebKit

@MainActor
final class AlertDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static let opened = Notification.Name("FlowScope.openAttention")
    private static var pending: ((Data?) -> Void)?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey:Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        // A relaunched app has no previous ephemeral viewer session.
        for activity in Activity<FlowActivity>.activities {
            Task { await activity.end(nil, dismissalPolicy: .immediate) }
        }
        return true
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let id = response.notification.request.identifier
        await MainActor.run {
            NotificationCenter.default.post(name: AlertDelegate.opened, object: id)
        }
    }

    static func register() async -> Data? {
        guard pending == nil else { return nil }
        return await withCheckedContinuation { continuation in
            let timeout = Task {
                do { try await Task.sleep(for: .seconds(15)) } catch { return }
                resolve(nil)
            }
            pending = { token in
                timeout.cancel()
                continuation.resume(returning: token)
            }
            UIApplication.shared.registerForRemoteNotifications()
        }
    }

    private static func resolve(_ token: Data?) {
        let completion = pending
        pending = nil
        completion?(token)
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        Self.resolve(token)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Self.resolve(nil)
    }
}

@MainActor
final class MobileAlerts: ObservableObject {
    @Published private(set) var signal: MobileSignal?
    @Published private(set) var presenting = false
    @Published private(set) var notices = false
    @Published private(set) var subscribed = false
    @Published private(set) var changing = false
    @Published var feedback = ""
    private var activity: Activity<FlowActivity>?
    private var listener: Task<Void,Never>?
    private var update: Task<Void,Never>?
    private var generation = 0
    private var lastNotice: Date = .distantPast
    private var noticeID = UUID().uuidString
    private var noticeTask = ""
    private var unsubscribe: URLRequest?
    private weak var view: WKWebView?
    private var host: Server?

    var supportsPush: Bool {
        Bundle.main.object(forInfoDictionaryKey: "FlowRemotePush") as? String == "YES" &&
            host?.root.scheme == "https"
    }

    func attach(_ canvas: WKWebView, server: Server) {
        view = canvas
        host = server
    }

    func accept(_ next: MobileSignal?) {
        guard view != nil, signal != next else { return }
        let previous = signal
        signal = next
        guard let next, next.live else { stop(); return }
        if next.needsNotice(since: previous), notices, !subscribed,
           Date().timeIntervalSince(lastNotice) >= 60 {
            lastNotice = Date()
            noticeTask = next.taskID
            let content = UNMutableNotificationContent()
            content.title = "FlowScope"
            content.body = "有 \(next.attention) 项动态需要关注。点按查看。"
            let request = UNNotificationRequest(identifier: noticeID, content: content, trigger: nil)
            UNUserNotificationCenter.current().add(request) { _ in }
        }
        guard let activity, let previous else { return }
        guard next.hasSameScope(as: previous) else { stop(); return }
        // Coalesce dense canvas updates without letting a busy stream delay
        // the next refresh indefinitely.
        guard update == nil else { return }
        update = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(1)) } catch { return }
            guard let self, let current = self.signal, self.activity?.id == activity.id else { return }
            self.update = nil
            await activity.update(self.content(current))
        }
    }

    func taskForNotice(_ identifier: String) -> String? {
        guard notices, identifier == noticeID else { return nil }
        return noticeTask
    }

    private func content(_ value: MobileSignal) -> ActivityContent<FlowActivity.ContentState> {
        let now = Date()
        let info = FlowActivity.ContentState(active: value.active, completed: value.completed,
                                            attention: value.attention, observedAt: now)
        return ActivityContent(state: info, staleDate: now.addingTimeInterval(90))
    }

    func start() {
        feedback = ""
        guard let signal, signal.live, activity == nil,
              UIApplication.shared.applicationState == .active else { return }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            feedback = "系统未允许实时活动。请检查设备支持情况和系统设置。"
            return
        }
        do {
            let current = try Activity.request(attributes: FlowActivity(overview: signal.overview),
                                               content: content(signal), pushType: nil)
            activity = current
            presenting = true
            listener = Task { [weak self] in
                for await state in current.activityStateUpdates {
                    guard !Task.isCancelled else { return }
                    if state == .dismissed || state == .ended {
                        if self?.activity?.id == current.id { self?.clearActivity() }
                        return
                    }
                }
            }
        } catch { feedback = "无法开始实时活动，请确认设备与签名配置后重试。" }
    }

    private func clearActivity() {
        listener?.cancel()
        listener = nil
        update?.cancel()
        update = nil
        activity = nil
        presenting = false
    }

    func stop() {
        if let activity { Task { await activity.end(nil, dismissalPolicy: .immediate) } }
        clearActivity()
    }

    func toggleNotices() {
        if notices {
            notices = false
            clearNotice()
            return
        }
        authorize(remote: false)
    }

    func togglePush() {
        guard supportsPush else { return }
        authorize(remote: true)
    }

    private func authorize(remote: Bool) {
        guard let host, let view, !changing else { return }
        let stamp = generation
        changing = true
        feedback = ""
        Task {
            defer { if generation == stamp { changing = false } }
            do {
                if remote, let request = unsubscribe {
                    try await Self.post(request)
                    guard generation == stamp else { return }
                    unsubscribe = nil
                    subscribed = false
                    return
                }
                let granted = try await UNUserNotificationCenter.current()
                    .requestAuthorization(options: [.alert])
                guard generation == stamp else { return }
                guard granted else { throw PairFailure("请在系统设置中允许 FlowScope 发送通知。") }
                if !remote { notices = true; return }
                guard let token = await AlertDelegate.register() else {
                    throw PairFailure("未取得 Apple 推送授权，请检查网络和应用签名。")
                }
                let cookies = await view.configuration.websiteDataStore.httpCookieStore.allCookies()
                guard generation == stamp else { return }
                guard let url = view.url, host.permits(url), url.path(percentEncoded: true) == "/view/",
                      let start = PushSubscription.request(server:host,cookies:cookies,token:token,enabled:true),
                      let stop = PushSubscription.request(server:host,cookies:cookies,token:token,enabled:false)
                else { throw PairFailure("会话已失效，请先重新登录。") }
                do {
                    try await Self.post(start)
                } catch {
                    // A lost response may hide a successful subscription.
                    if !(error is PairFailure) { try? await Self.post(stop) }
                    throw error
                }
                guard generation == stamp else {
                    try? await Self.post(stop)
                    return
                }
                unsubscribe = stop
                subscribed = true
            } catch {
                if generation == stamp { feedback = PairFailure.text(error) }
            }
        }
    }

    private static func post(_ request: URLRequest) async throws {
        let (_,response) = try await PairAPI.send(request)
        guard (200...299).contains(response.statusCode) else {
            throw PairFailure("订阅未完成（\(response.statusCode)）。请检查服务器推送配置和登录状态。")
        }
    }

    private func clearNotice() {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [noticeID])
        center.removeDeliveredNotifications(withIdentifiers: [noticeID])
        noticeID = UUID().uuidString
        noticeTask = ""
        lastNotice = .distantPast
    }

    func disconnect() {
        generation += 1
        if let request = unsubscribe { Task { try? await Self.post(request) } }
        unsubscribe = nil
        changing = false
        subscribed = false
        notices = false
        clearNotice()
        stop()
        signal = nil
        view = nil
        host = nil
        feedback = ""
    }
}

struct AlertSettings: View {
    @ObservedObject var alerts: MobileAlerts
    @Environment(\.dismiss) private var dismiss
    @State private var confirmPush = false
    let server: Server

    var body: some View {
        NavigationStack {
            Form {
                if let signal = alerts.signal {
                    Section(signal.overview ? "当前总览" : "当前任务") {
                        LabeledContent("运行中", value: String(signal.active))
                        LabeledContent("已完成", value: String(signal.completed))
                        LabeledContent("需关注", value: String(signal.attention))
                    }
                }
                Section {
                    if alerts.presenting {
                        Button("结束实时活动", role: .destructive, action: alerts.stop)
                    } else {
                        Button("在锁屏上显示实时活动", systemImage: "livephoto", action: alerts.start)
                            .disabled(alerts.signal?.live != true)
                    }
                } footer: {
                    Text("仅显示计数和更新时间。画布前台运行时更新，超过 90 秒标记为上次记录。切换任务、进入回放或离开本次连接会结束活动。")
                }
                Section {
                    Button(alerts.notices ? "关闭本机通知" : "开启本机通知",
                           systemImage: "bell", action: alerts.toggleNotices)
                        .disabled(alerts.changing || alerts.subscribed)
                    if alerts.supportsPush {
                        Button(alerts.subscribed ? "取消本次推送订阅" : "订阅本次会话的远程推送",
                               systemImage: "antenna.radiowaves.left.and.right") {
                            if alerts.subscribed { alerts.togglePush() }
                            else { confirmPush = true }
                        }.disabled(alerts.changing)
                    }
                } footer: {
                    Text(alerts.supportsPush
                        ? "本机通知在当前画布需关注项增加时触发，每分钟至多一次。订阅远程推送期间暂停本机通知。"
                        : "本机通知在当前画布需关注项增加时触发，每分钟至多一次。后台远程推送需要支持推送的签名版本及 HTTPS 服务。")
                }
                if alerts.changing { ProgressView("正在更新通知设置…") }
                if !alerts.feedback.isEmpty {
                    Label(alerts.feedback, systemImage: "info.circle").foregroundStyle(.secondary)
                }
            }
            .navigationTitle("实时活动与通知")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("完成") { dismiss() } }
            .alert("允许向这台服务器注册推送？", isPresented: $confirmPush) {
                Button("允许本次订阅") { alerts.togglePush() }
                Button("取消",role: .cancel) {}
            } message: {
                Text("设备推送令牌将发送至 \(server.origin)。订阅最长持续至会话失效。请只允许可信服务器。")
            }
        }
    }
}
