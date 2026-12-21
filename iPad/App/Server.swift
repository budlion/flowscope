import Foundation

/// Keep addresses separate from credentials. Only the hosted page handles the reader.
struct Server: Equatable {
    let host: String
    let port: Int
    let root: URL

    static func isLoopback(_ host: String) -> Bool {
        ["127.0.0.1", "::1", "[::1]"].contains(host.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    init?(address: String, port: String) {
        let trimmed = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let host = CloudProfile.canonicalHost(trimmed, allowLocal: true),
              port.range(of: #"^[0-9]{1,5}\z"#, options: .regularExpression) != nil,
              let number = Int(port), (1...65535).contains(number) else { return nil }
        let authority = host.contains(":") ? "[\(host)]" : host
        let local = Self.isLoopback(host)
        let scheme = local ? "http" : "https"
        let suffix = number == (local ? 80 : 443) ? "" : ":\(number)"
        guard let url = URL(string: "\(scheme)://\(authority)\(suffix)/") else { return nil }
        self.host = host
        self.port = number
        self.root = url
    }

    func permits(_ url: URL) -> Bool {
        guard url.user == nil, url.password == nil, url.host == root.host,
              url.scheme == root.scheme, url.query == nil,
              (url.port ?? (url.scheme == "https" ? 443 : 80)) == port else { return false }
        return ["/", "/login", "/logout", "/view/"].contains(url.path(percentEncoded: true))
    }
}

enum Workspace: Equatable {
    case hosted(Server)
    case demo

    var start: URL? {
        switch self {
        case .hosted(let server): return server.root
        case .demo: return Bundle.main.url(forResource: "Demo", withExtension: "html")
        }
    }

    func permits(_ url: URL) -> Bool {
        switch self {
        case .hosted(let server): return server.permits(url)
        case .demo: return url.isFileURL && url == start
        }
    }
}
