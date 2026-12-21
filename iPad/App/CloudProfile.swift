import Darwin
import Foundation

/// The file shared by the macOS and iOS clients. Never serialize connection state,
/// a local SSH mapping, a session cookie or a reader credential into this document.
struct CloudProfile: Equatable, Sendable {
    static let byteLimit = 2048
    let host: String
    let port: Int

    init?(host: String, port: Int) {
        guard (1...65535).contains(port), let normalized = Self.canonicalHost(host) else { return nil }
        self.host = normalized
        self.port = port
    }

    init?(data: Data) {
        // Three scalar fields only. JSONSerialization alone accepts duplicate keys,
        // trailing commas and numbers that bridge from booleans or floating point.
        let field = #""(?:version|host|port)"[ \t\r\n]*:[ \t\r\n]*(?:"[a-zA-Z0-9.:\[\]-]{1,253}"|[1-9][0-9]{0,4})"#
        let shape = #"\A[ \t\r\n]*\{[ \t\r\n]*\#(field)(?:[ \t\r\n]*,[ \t\r\n]*\#(field)){2}[ \t\r\n]*\}[ \t\r\n]*\z"#
        guard data.count <= Self.byteLimit, let text = String(data: data, encoding: .utf8),
              text.range(of: shape, options: .regularExpression) != nil,
              let values = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              values["version"] as? Int == 1,
              let host = values["host"] as? String, let port = values["port"] as? Int else { return nil }
        self.init(host: host, port: port)
    }

    var data: Data {
        // Host validation restricts this string to literal DNS/IP characters.
        Data(#"{"version":1,"host":"\#(host)","port":\#(port)}"#.utf8)
    }

    static func canonicalHost(_ input: String, allowLocal: Bool = false) -> String? {
        guard (1...253).contains(input.utf8.count), !input.contains("%"),
              input.utf8.allSatisfy({ $0 > 32 && $0 < 127 }) else { return nil }
        var host = input.lowercased()
        if host.contains(":") {
            if host.first == "[", host.last == "]" { host = String(host.dropFirst().dropLast()) }
            var address = in6_addr()
            guard inet_pton(AF_INET6, host, &address) == 1 else { return nil }
            if !allowLocal {
                let bytes = withUnsafeBytes(of: address) { Array($0) }
                // Unspecified, loopback, compatible or mapped IPv4, multicast and link-local.
                guard bytes.prefix(12).contains(where: { $0 != 0 }),
                      bytes.prefix(10).contains(where: { $0 != 0 }) || bytes[10] != 255 || bytes[11] != 255,
                      bytes[0] != 255, !(bytes[0] == 254 && bytes[1] & 192 == 128) else { return nil }
            }
            var buffer = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
            guard inet_ntop(AF_INET6, &address, &buffer, socklen_t(buffer.count)) != nil else { return nil }
            return String(cString: buffer)
        }
        var address = in_addr()
        if inet_pton(AF_INET, host, &address) == 1 {
            let bytes = withUnsafeBytes(of: address) { Array($0) }
            guard host == bytes.map({ String($0) }).joined(separator: ".") else { return nil }
            if !allowLocal {
                guard (1...223).contains(bytes[0]), bytes[0] != 127,
                      !(bytes[0] == 169 && bytes[1] == 254) else { return nil }
            }
            return host
        }
        let labels = host.components(separatedBy: ".")
        if !allowLocal {
            guard labels.count >= 2, labels.last != "localhost", labels.first != "localhost",
                  !host.hasSuffix(".localdomain") else { return nil }
        }
        // Reject shorthand numeric addresses that WebKit might reinterpret as IPv4.
        guard let last = labels.last,
              last.range(of: #"^([0-9]+|0x[0-9a-f]*)$"#, options: .regularExpression) == nil,
              labels.allSatisfy({
                  $0.range(of: #"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$"#,
                           options: .regularExpression) != nil
              }) else { return nil }
        return host
    }
}
