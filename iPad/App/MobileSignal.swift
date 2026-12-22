import CoreFoundation
import Foundation

struct NoticeTarget: Equatable {
    let taskID, node: String

    init?(_ data: [String:Any]?) {
        guard let id = data?["taskID"] as? String, let node = data?["node"] as? String,
              Self.validTask(id), node.utf16.count <= 512,
              node.isEmpty || node == "/root" || node.hasPrefix("/root/"),
              node.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
        self.taskID = id
        self.node = node
    }

    static func validTask(_ id: String) -> Bool {
        id.range(of: #"^sync\.[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_.-]{1,256}\z"#,
                 options: .regularExpression) != nil
    }
}

enum NoticeTap {
    case local(String)
    case remote(String?)
}

/// Values from the WebKit bridge are display data, never native commands.
struct MobileSignal: Equatable {
    let overview: Bool
    let taskID: String
    let active, completed, attention: Int
    let live, following, noticeRoutes: Bool
    let noticeTarget: NoticeTarget?

    init?(_ data: [String:Any]) {
        func flag(_ key: String) -> Bool? {
            guard let value = data[key] as? NSNumber,
                  CFGetTypeID(value) == CFBooleanGetTypeID() else { return nil }
            return value.boolValue
        }
        func count(_ key: String) -> Int? {
            guard let value = data[key] as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(),
                  let n = value as? Int, (0...100_000).contains(n) else { return nil }
            return n
        }
        guard let all = flag("overview"), let live = flag("live"),
              let active = count("activeCount"), let completed = count("completedCount"),
              let attention = count("attentionCount"),
              let id = data["taskID"] as? String, id.utf8.count <= 512 else { return nil }
        self.overview = all
        self.taskID = all ? "" : id
        self.active = active
        self.completed = completed
        self.attention = attention
        self.live = live && (all || !id.isEmpty)
        self.following = flag("following") ?? false
        noticeRoutes = flag("noticeRoutes") ?? false
        let target = NoticeTarget(data["noticeTarget"] as? [String:Any])
        if noticeRoutes {
            noticeTarget = all || target?.taskID == id ? target : nil
        } else {
            noticeTarget = all ? nil : NoticeTarget(["taskID":id, "node":""])
        }
    }

    func hasSameScope(as previous: Self) -> Bool {
        overview == previous.overview && taskID == previous.taskID
    }

    func needsNotice(since previous: Self?) -> Bool {
        guard let previous, hasSameScope(as:previous), live, previous.live else { return false }
        return attention > previous.attention
    }
}

enum PushSubscription {
    /// The device token is sent directly by the native client. Never hand it
    /// to JavaScript or use a cookie supplied by a web message.
    static func request(server: Server, cookies: [HTTPCookie], token: Data, enabled: Bool,
                        routes: Bool = false) -> URLRequest? {
        guard server.root.scheme == "https", (1...256).contains(token.count),
              let cookie = cookies.first(where: {
                  $0.name == "__Host-FlowScope" && $0.isHTTPOnly && $0.isSecure &&
                  $0.domain == server.host && $0.path == "/" &&
                  Vault.valid($0.value) && ($0.expiresDate ?? .distantFuture) > Date()
              }) else { return nil }
        var request = URLRequest(url: server.root.appendingPathComponent("view/push"), timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue(server.origin, forHTTPHeaderField: "Origin")
        request.setValue("push", forHTTPHeaderField: "X-FlowScope")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("\(cookie.name)=\(cookie.value)", forHTTPHeaderField: "Cookie")
        let hex = token.map { String(format:"%02x", $0) }.joined()
        var body: [String:Any] = ["token":hex, "enabled":enabled]
        if enabled && routes { body["routes"] = true }
        return replacingBody(request, body)
    }

    // Reuse only the exact authenticated request for this subscription.
    static func lookup(_ base: URLRequest, reference: String) -> URLRequest? {
        guard reference.range(of: #"^[0-9a-f]{32}\z"#, options: .regularExpression) != nil else { return nil }
        return replacingBody(base, ["reference":reference])
    }

    static func activity(_ base: URLRequest, token: Data, task: String, enabled: Bool) -> URLRequest? {
        guard NoticeTarget.validTask(task), (1...256).contains(token.count) else { return nil }
        let hex = token.map { String(format:"%02x", $0) }.joined()
        return replacingBody(base, ["activity":hex, "taskID":task, "enabled":enabled])
    }

    private static func replacingBody(_ base: URLRequest, _ data: [String:Any]) -> URLRequest? {
        guard let bytes = try? JSONSerialization.data(withJSONObject:data) else { return nil }
        var request = base
        request.httpBody = bytes
        return request
    }
}
