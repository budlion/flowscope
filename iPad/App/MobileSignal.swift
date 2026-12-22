import CoreFoundation
import Foundation

/// Values from the WebKit bridge are display data, never native commands.
struct MobileSignal: Equatable {
    let overview: Bool
    let taskID: String
    let active, completed, attention: Int
    let live, following: Bool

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
    static func request(server: Server, cookies: [HTTPCookie], token: Data, enabled: Bool) -> URLRequest? {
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
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["token":hex, "enabled":enabled])
        return request
    }
}
