import Darwin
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
        var host = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !host.contains("%"), host.utf8.count <= 253, host.utf8.allSatisfy({ $0 < 128 && $0 > 32 }),
              port.range(of: #"^[0-9]{1,5}\z"#, options: .regularExpression) != nil,
              let number = Int(port), (1...65535).contains(number) else { return nil }
        host = host.lowercased()
        let authority: String
        if host.contains(":") {
            if host.first == "[", host.last == "]" { host = String(host.dropFirst().dropLast()) }
            var address = in6_addr()
            guard inet_pton(AF_INET6, host, &address) == 1 else { return nil }
            var buffer = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
            guard inet_ntop(AF_INET6, &address, &buffer, socklen_t(buffer.count)) != nil else { return nil }
            host = String(cString: buffer)
            authority = "[\(host)]"
        } else {
            var address = in_addr()
            if inet_pton(AF_INET, host, &address) != 1 {
                // Reject shorthand numeric addresses that WebKit might reinterpret as IPv4.
                let labels = host.components(separatedBy: ".")
                guard let last = labels.last,
                      last.range(of: #"^([0-9]+|0x[0-9a-f]+)$"#, options: .regularExpression) == nil,
                      labels.allSatisfy({
                          $0.range(of: #"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$"#,
                                   options: .regularExpression) != nil
                      }) else { return nil }
            }
            authority = host
        }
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
