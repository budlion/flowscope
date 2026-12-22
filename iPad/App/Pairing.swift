import Foundation
import Security
import SwiftUI

extension Server {
    var origin: String { String(root.absoluteString.dropLast()) }
    var title: String { port == 443 ? host : origin }
    var cloud: CloudProfile? { CloudProfile(host: host, port: port) }

    init?(origin: String) {
        guard let url = URL(string: origin), let host = url.host,
              let value = Server(address: host, port: String(url.port ?? (url.scheme == "http" ? 80 : 443))),
              value.origin == origin || value.root.absoluteString == origin else { return nil }
        self = value
    }

    func invitation(_ code: String) -> String {
        "relaycomb://pair?host=\(host)&port=\(port)&code=\(code)"
    }

    static func parseInvitation(_ text: String) -> (Server,String)? {
        guard text.utf8.count < 512, let parts = URLComponents(string:text),
              parts.scheme == "relaycomb", parts.host == "pair",
              let fields = parts.queryItems, fields.count == 3,
              let host = fields[0].value, let port = fields[1].value, let code = fields[2].value,
              let server = Server(address:host,port:port), server.cloud != nil,
              code.range(of: #"^[0-9]{8}\z"#, options:.regularExpression) != nil,
              text == server.invitation(code) else { return nil }
        return (server, code)
    }
}

struct PairFailure: LocalizedError {
    let reason: String
    let discardCode: Bool
    init(_ reason: String, discardCode: Bool = false) {
        self.reason = reason
        self.discardCode = discardCode
    }
    var errorDescription: String? { reason }
    static func text(_ error: Error) -> String {
        (error as? PairFailure)?.reason ?? "无法连接，请检查网络、证书和服务器地址。"
    }
}

enum Vault {
    static let scope: String = {
        #if os(macOS)
        return ProcessInfo.processInfo.environment["RELAYCOMB_CONFIG_DIR"] ?? "default"
        #else
        return "default"
        #endif
    }()
    static func localViewer(_ server: Server) -> String? {
        #if os(macOS) && !RELAYCOMB_STORE
        let base=ProcessInfo.processInfo.environment["RELAYCOMB_CONFIG_DIR"] ?? NSHomeDirectory()+"/.config/relaycomb"
        let file=URL(fileURLWithPath:base).appendingPathComponent("reader.json")
        guard let json=try? Vault.file(file),let url=json["url"] as? String,
              let token=json["token"] as? String,valid(token),
              let target=URL(string:url),target.scheme==server.root.scheme,target.host?.lowercased()==server.root.host,
              (target.port ?? (target.scheme=="https" ? 443 : 80)) == server.port,
              target.user==nil,target.password==nil,target.query==nil,target.fragment==nil,
              ["","/"].contains(target.path) else {return nil}
        return token
        #else
        return nil
        #endif
    }
    static var activeKey: String { "RelayComb.active." + scope }
    static func valid(_ key: String) -> Bool {
        key.range(of: #"^[A-Za-z0-9_-]{43}\z"#, options: .regularExpression) != nil
    }
    static func query(_ server: Server, _ owner: Bool) -> [String:Any] {
        var q: [String:Any] = [
            kSecClass as String:kSecClassGenericPassword,
            kSecAttrService as String:"app.relaycomb." + (owner ? "operator." : "viewer.") + scope,
            kSecAttrAccount as String:server.origin,
            kSecAttrSynchronizable as String:false
        ]
        #if os(iOS)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        #endif
        return q
    }
    static func get(_ server: Server, owner: Bool = false) -> String? {
        var q = query(server,owner)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
              let bytes = result as? Data, let key = String(data:bytes, encoding:.utf8), valid(key)
        else { return nil }
        return key
    }
    static func put(_ key: String, for server: Server, owner: Bool = false) throws {
        guard valid(key) else { throw PairFailure("凭据格式不正确。") }
        let q = query(server,owner)
        let data = [kSecValueData as String: Data(key.utf8)]
        var status = SecItemUpdate(q as CFDictionary,data as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(q.merging(data) { _,new in new } as CFDictionary,nil)
        }
        guard status == errSecSuccess else { throw PairFailure("无法保存到本机钥匙串，请解锁后重试。") }
    }
    static func file(_ url: URL) throws -> [String:Any] {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let info = try url.resourceValues(forKeys:[.isRegularFileKey,.fileSizeKey])
        guard info.isRegularFile == true, (info.fileSize ?? 8193) <= 8192,
              let data = try? Data(contentsOf:url), data.count <= 8192,
              let obj = try? JSONSerialization.jsonObject(with:data) as? [String:Any],
              obj["device"] == nil else { throw PairFailure("请选择查看凭据，不能使用上报文件。") }
        return obj
    }
}

final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum PairAPI {
    struct Device: Decodable, Identifiable {
        let id, name: String
        let seen: TimeInterval
        let web: Bool
    }
    struct Reply: Decodable {
        var code, ticket, check, name, token: String?
        var seconds: Int?
        var devices: [Device]?
    }

    static func send(_ request: URLRequest) async throws -> (Data,HTTPURLResponse) {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        let session = URLSession(configuration:config,delegate:NoRedirect(),delegateQueue:nil)
        defer { session.finishTasksAndInvalidate() }
        let (bytes,response) = try await session.data(for:request)
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse, http.url == request.url,
              bytes.count <= 65536 else { throw PairFailure("服务器返回了异常响应。") }
        return (bytes,http)
    }
    static func post(_ server: Server, _ action: String, _ params: [String:String] = [:],
                     owner: String? = nil) async throws -> Reply {
        var request = URLRequest(url:server.root.appendingPathComponent("v1/pair/"+action), timeoutInterval:10)
        request.httpMethod = "POST"
        request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        if let owner { request.setValue("Bearer " + owner,forHTTPHeaderField:"Authorization") }
        request.httpBody = try JSONEncoder().encode(params)
        let (bytes,http) = try await send(request)
        return try decode(bytes, status:http.statusCode, action:action)
    }

    static func decode(_ bytes: Data, status: Int, action: String) throws -> Reply {
        let joining = action == "claim" || action == "redeem"
        switch status {
        case 200,202:
            guard let reply = try? JSONDecoder().decode(Reply.self,from:bytes) else {
                throw PairFailure("配对响应无效，请核对服务器地址和端口。")
            }
            return reply
        case 400 where action == "claim":
            throw PairFailure("申请无效，请在高级设置中检查配对设备名称。")
        case 401,403:
            // The relay returns {} for a pairing decision. Header checks return
            // an empty body. Never display a proxy's response or request secrets.
            if status == 403, (try? JSONDecoder().decode([String:String].self,from:bytes))?.isEmpty == true {
                if joining {
                    throw PairFailure("服务器未开放配对（403）。请在管理设备上确认能否添加设备。")
                }
                throw PairFailure("管理授权未通过（403）。请核对服务器地址和本机的管理凭据。")
            }
            throw PairFailure("访问被拒绝（\(status)）。请核对服务器地址、端口和网络代理设置。")
        case 404:
            throw PairFailure("找不到配对接口（404）。请核对地址和端口，旧版服务器可从高级设置导入查看文件。")
        case 410:
            throw PairFailure("配对码无效、已过期或已使用。请在管理设备上重新添加设备。", discardCode:true)
        case 409: throw PairFailure("已达设备上限，请先撤销旧设备。")
        case 429: throw PairFailure("尝试过多，请稍后再试。")
        default: throw PairFailure("服务器无法完成配对，请检查地址。")
        }
    }

    // Only the short-lived session cookie enters the embedded browser.
    static func login(_ server: Server, key: String) async throws -> HTTPCookie {
        guard Vault.valid(key) else {throw PairFailure("查看密钥格式无效。")}
        var request=URLRequest(url:server.root.appendingPathComponent("login"),timeoutInterval:12)
        request.httpMethod="POST"
        request.setValue(server.origin,forHTTPHeaderField:"Origin")
        request.setValue("application/x-www-form-urlencoded",forHTTPHeaderField:"Content-Type")
        request.httpBody=Data(("token="+key).utf8)
        let (_,response)=try await PairAPI.send(request)
        if response.statusCode == 401 {throw PairFailure("此设备的授权已失效，请重新配对。")}
        let secure=server.root.scheme=="https"
        let name=secure ? "__Host-RelayComb" : "RelayComb\(server.port)"
        guard response.statusCode == 303, response.value(forHTTPHeaderField:"Location")=="/view/",
              let header=response.value(forHTTPHeaderField:"Set-Cookie"),
              let cookie=HTTPCookie.cookies(withResponseHeaderFields:["Set-Cookie":header],for:server.root)
                  .first(where:{$0.name==name && $0.isHTTPOnly && $0.domain==server.host &&
                                $0.path=="/" && (!secure || $0.isSecure)})
        else {throw PairFailure("未取得有效的查看会话，请检查服务器。")}
        return cookie
    }

    static func join(_ server: Server, code: String, name: String,
                     progress: @MainActor (String) -> Void) async throws -> String {
        let reply = try await post(server,"claim",["name":name,"code":code])
        guard let ticket=reply.ticket, Vault.valid(ticket), let check=reply.check,
              check.range(of:#"^[0-9]{6}\z"#,options:.regularExpression) != nil
        else { throw PairFailure("配对响应无效。") }
        await progress(check)
        let limit = Date().addingTimeInterval(TimeInterval(min(reply.seconds ?? 120,120)))
        while Date() < limit {
            try await Task.sleep(for:.milliseconds(1600))
            let result = try await post(server,"redeem",["ticket":ticket])
            if let key = result.token, Vault.valid(key) { return key }
        }
        throw PairFailure("邀请已到期，请重新配对。", discardCode:true)
    }
}

enum CloudDiscovery {
    // A production build supplies the same signed KVS entitlement on both platforms.
    static let field = "RelayComb.profile.v1"
    static var enabled: Bool {
        #if os(macOS)
        guard let task=SecTaskCreateFromSelf(nil) else {return false}
        return SecTaskCopyValueForEntitlement(task,"com.apple.developer.ubiquity-kvstore-identifier" as CFString,nil) != nil
        #else
        return Bundle.main.object(forInfoDictionaryKey:"RelayCombCloudDiscovery") as? String == "YES"
        #endif
    }
    static func fetch() -> CloudProfile? {
        guard enabled, FileManager.default.ubiquityIdentityToken != nil else {return nil}
        let store = NSUbiquitousKeyValueStore.default
        store.synchronize()
        return store.data(forKey:field).flatMap(CloudProfile.init(data:))
    }
    static func publish(_ server: Server) throws {
        guard enabled, FileManager.default.ubiquityIdentityToken != nil, let profile = server.cloud else {
            throw PairFailure("iCloud 不可用，请使用云盘配置。")
        }
        let store = NSUbiquitousKeyValueStore.default
        store.set(profile.data,forKey:field)
        if !store.synchronize() { throw PairFailure("等待 iCloud 同步，请稍后检查。") }
    }
}

/// A user-initiated, credential-free probe. No saved reader, code, or device name
/// is sent. A malformed claim cannot consume an invitation on older relays.
enum ConnectionCheck {
    struct Step: Equatable {
        enum Outcome { case passed, unknown, failed }
        let name: String
        let detail: String
        let outcome: Outcome
        init(_ name: String, _ detail: String, _ outcome: Outcome) {
            self.name = name
            self.detail = detail
            self.outcome = outcome
        }
    }

    private struct Health: Decodable {
        let product, version: String
        let pairing: Bool
    }

    static func problem(_ error: Error) -> Step {
        switch (error as? URLError)?.code {
        case .cannotFindHost, .dnsLookupFailed:
            return Step("域名解析", "找不到主机，请检查域名和 DNS。", .failed)
        case .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate,
             .serverCertificateHasUnknownRoot, .serverCertificateNotYetValid, .clientCertificateRejected,
             .clientCertificateRequired, .appTransportSecurityRequiresSecureConnection:
            return Step("HTTPS", "安全连接失败，请检查域名、证书和设备时间。", .failed)
        case .cannotConnectToHost:
            return Step("网络", "连接被拒绝，请确认端口和服务状态。", .failed)
        case .timedOut:
            return Step("网络", "请求超时，请检查网络或代理。", .failed)
        case .notConnectedToInternet, .networkConnectionLost:
            return Step("网络", "设备离线或网络连接已中断。", .failed)
        default:
            return Step("连接", "未能完成请求，请检查地址和服务器。", .failed)
        }
    }

    static func run(_ server: Server,
                    send: (URLRequest) async throws -> (Data, HTTPURLResponse) = PairAPI.send) async -> [Step] {
        var steps: [Step] = []
        do {
            let request = URLRequest(url: server.root.appendingPathComponent("v1/health"),
                                     cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
            let start = ContinuousClock.now
            let (data, http) = try await send(request)
            let time = start.duration(to: .now).components
            let ms = time.seconds * 1000 + time.attoseconds / 1_000_000_000_000_000
            let network = server.root.scheme == "https" ? "HTTPS" : "本机回环"
            steps.append(Step(network, "收到响应 · \(ms) ms", .passed))
            switch http.statusCode {
            case 200:
                guard let health = try? JSONDecoder().decode(Health.self, from: data),
                      health.product == "RelayComb",
                      health.version.range(of: #"^[0-9][A-Za-z0-9.+-]{0,30}\z"#, options: .regularExpression) != nil else {
                    return steps + [Step("服务版本", "无法识别 RelayComb 响应，请核对地址。", .failed)]
                }
                steps.append(Step("服务版本", "RelayComb " + health.version, .passed))
                if !health.pairing {
                    return steps + [Step("设备配对", "服务端未启用配对。", .failed)]
                }
            case 404, 405:
                steps.append(Step("服务版本", "旧版服务或未提供版本信息。", .unknown))
            default:
                return steps + [refusal("服务版本", http.statusCode)]
            }
            try Task.checkCancellation()
            var claim = URLRequest(url: server.root.appendingPathComponent("v1/pair/claim"),
                                   cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
            claim.httpMethod = "POST"
            claim.httpBody = Data("{}".utf8)
            claim.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let (body, response) = try await send(claim)
            let empty = (try? JSONDecoder().decode([String:String].self, from: body))?.isEmpty == true
            switch response.statusCode {
            case 400 where empty:
                steps.append(Step("设备配对", "已收到预期的空请求响应，可申请配对。", .passed))
            case 403 where empty:
                steps.append(Step("设备配对", "服务端未开放配对（403）。", .failed))
            case 404:
                steps.append(Step("设备配对", "未找到接口（404），请核对服务版本。", .failed))
            case 429:
                steps.append(Step("设备配对", "请求频繁（429），请稍后再试。", .unknown))
            default:
                steps.append(refusal("设备配对", response.statusCode))
            }
        } catch {
            if !Task.isCancelled { steps.append(problem(error)) }
        }
        return steps
    }

    private static func refusal(_ endpoint: String, _ status: Int) -> Step {
        switch status {
        case 300..<400:
            return Step(endpoint, "地址发生重定向（\(status)），请使用最终地址。", .failed)
        case 401,403:
            return Step(endpoint, "访问被拒绝（\(status)），请检查网络代理或访问策略。", .failed)
        default:
            return Step(endpoint, "响应异常（\(status)），请核对服务地址和状态。", .failed)
        }
    }
}
