import Foundation

let server = Server(address: " Sync.Example.org ", port: "443")!
precondition(server.root.absoluteString == "https://sync.example.org/")
let alternate = Server(address: "sync.example.org", port: "8443")!
precondition(alternate.root.absoluteString == "https://sync.example.org:8443/")
precondition(Server(address: "127.0.0.1", port: "8768")?.root.absoluteString == "http://127.0.0.1:8768/")
precondition(Server(address: "[::1]", port: "8768")?.root.absoluteString == "http://[::1]:8768/")
precondition(Server(address: "::1", port: "80")?.root.absoluteString == "http://[::1]/")
precondition(Server(address: "192.0.2.1", port: "80")?.root.absoluteString == "https://192.0.2.1:80/")
precondition(Server(address: "2001:db8::1", port: "443")?.root.absoluteString == "https://[2001:db8::1]/")
for host in ["", "https://sync.example.org", "host/path", "example.org:443", "name@host", "host?token",
             "%2f", "x\\host", "host#fragment", "127.1", "127.0.0.999", "0x7f000001", "127.0.0.1.",
             "foo..bar", "a b", "a\nb", "::1%lo0", "abc\0", "-host", "a-.com"] {
    precondition(Server(address: host, port: "443") == nil, host)
}
for port in ["", "-1", "+1", "0", "1.1", "65536", "443\n", "١٢٣", "9999999999999999999999999"] {
    precondition(Server(address: "example.org", port: port) == nil, port)
}
let hosted = Workspace.hosted(server)
for path in ["/", "/view/", "/view/#overview", "/login", "/logout"] {
    precondition(hosted.permits(URL(string: "https://sync.example.org" + path)!))
}
for url in ["http://sync.example.org/", "https://sync.example.org:8443/",
            "https://other.example.org/", "https://sync.example.org.example.net/",
            "https://user@sync.example.org/", "https://sync.example.org/view/?id",
            "https://sync.example.org/v1/snapshots", "file:///temp.html", "javascript:void(0)"] {
    precondition(!hosted.permits(URL(string: url)!))
}
precondition(!Workspace.demo.permits(server.root))
print("FlowScope iOS endpoint and navigation checks passed")

let profile = CloudProfile(host: "Sync.Example.org", port: 443)!
precondition(String(decoding: profile.data, as: UTF8.self) == #"{"version":1,"host":"sync.example.org","port":443}"#)
precondition(CloudProfile(data: profile.data) == profile)
let formatted = Data(#" { "port" : 443, "version" : 1, "host" : "sync.example.org" } "#.utf8)
precondition(CloudProfile(data: formatted) == profile)
for host in ["192.168.1.1", "10.0.0.8", "server.local", "sync.example.org", "2001:db8::1", "[fd00::1]"] {
    let sample = CloudProfile(host: host, port: 65535)!
    precondition(CloudProfile(data: sample.data) == sample)
}
for host in ["127.0.0.1", "127.1.2.3", "::1", "[::1]", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1",
             "::ffff:7f00:1", "127.1", "0x7f000001", "127.0x", "127.0.0.0x", "0177.0.0.1", "0.0.0.0", "::", "localhost",
             "localhost.localdomain", "alias.localhost", "text", "sync.example.org:443", "foo@bar.test",
             "https://sync.example.org/", "x/y", "user.example.org?token", " a.b", "1.2.3.999"] {
    precondition(CloudProfile(host: host, port: 443) == nil, host)
}
for value in ["true", "false", "443.0", "443e0", "0", "65536", "-1", "\"443\"", "null"] {
    precondition(CloudProfile(data: Data(#"{"version":1,"host":"sync.example.org","port":\#(value)}"#.utf8)) == nil)
}
for malformed in [
    #"{"version":true,"host":"a.b","port":443}"#, #"{"version":2,"host":"a.b","port":443}"#,
    #"{"version":1,"host":"a.b","token":"no","port":443}"#,
    #"{"version":1,"host":"a.b","host":"b.c","port":443}"#,
    #"{"version":1,"host":"a.b","port":443,}"#, #"{"host":"a.b","port":443}"#
] {
    precondition(CloudProfile(data: Data(malformed.utf8)) == nil)
}
precondition(CloudProfile(data: profile.data + Data(repeating: 32, count: 2048 - profile.data.count)) == profile)
precondition(CloudProfile(data: profile.data + Data(repeating: 32, count: 2049 - profile.data.count)) == nil)
print("FlowScope shared profile validation passed")

// A disposable directory exercises coordinated updates and stale-write rejection
// without touching an account, a real bookmark or an iCloud container.
func verifyLinkedFile() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: folder) }
    let file = folder.appendingPathComponent("FlowScope.json")
    try profile.data.write(to: file)
    let linked = try LinkedProfile.open(file)
    let reopened = try LinkedProfile.reload(linked.bookmark)
    precondition(reopened.profile == profile)
    let other = CloudProfile(host: "relay.example.org", port: 9443)!
    try other.data.write(to: file)
    do {
        _ = try reopened.update(to: profile)
        preconditionFailure("A concurrent change must not be overwritten")
    } catch LinkedProfile.Failure.conflict {}
    let synced = try LinkedProfile.reload(linked.bookmark)
    precondition(synced.profile == other)
    let saved = try synced.update(to: profile)
    let reloaded = try LinkedProfile.reload(saved.bookmark)
    precondition(reloaded.profile == profile)
    let bytes = try Data(contentsOf: file)
    precondition(bytes == profile.data)
    try Data(repeating: 32, count: 2049).write(to: file)
    do {
        _ = try LinkedProfile.open(file)
        preconditionFailure("Oversized files must be refused")
    } catch LinkedProfile.Failure.invalid {}
}
do {
    try verifyLinkedFile()
    print("FlowScope shared file reload and conflict checks passed")
} catch {
    print("Shared file check failed. Verify access to the temporary folder and file coordination service.")
    exit(1)
}

let qr = server.invitation("01234567")
precondition(Server.parseInvitation(qr)?.0 == server)
precondition(Server.parseInvitation(qr)?.1 == "01234567")
precondition(Server.parseInvitation(qr + "&code=99999999") == nil)
precondition(Server.parseInvitation(qr + "#other") == nil)
precondition(Server.parseInvitation(server.invitation("1234")) == nil)
precondition(Server.parseInvitation(Server(address:"127.0.0.1",port:"8768")!.invitation("12345678")) == nil)
precondition(Server.parseInvitation(alternate.invitation("12345678"))?.0 == alternate)
precondition(Server(origin:"https://sync.example.org@elsewhere.invalid") == nil)
precondition(Server(origin:"https://sync.example.org/path") == nil)
precondition(Server(origin:server.origin) == server)
precondition(Vault.valid(String(repeating:"a",count:43)))
precondition(!Vault.valid(String(repeating:"a",count:42)))
print("Pairing QR, origin and key format checks passed")

func pairingFailure(_ status: Int, _ action: String, _ body: String = "") -> PairFailure {
    do {
        _ = try PairAPI.decode(Data(body.utf8),status:status,action:action)
        fatalError("Expected pairing to fail")
    } catch let error as PairFailure {
        return error
    } catch {
        fatalError("Expected a localized pairing error")
    }
}

for action in ["claim","redeem"] {
    let denied = pairingFailure(403,action,"{}")
    precondition(denied.reason.contains("未开放配对") && !denied.reason.contains("管理凭据"))
    let expired = pairingFailure(410,action,"{}")
    precondition(expired.discardCode && expired.reason.contains("重新添加设备"))
    for status in [401,403,404] {
        let error = pairingFailure(status,action,"<html>private response</html>")
        precondition(error.reason.contains(String(status)) && !error.discardCode)
        precondition(!error.reason.contains("管理凭据") && !error.reason.contains("private response"))
    }
}
precondition(pairingFailure(403,"claim").reason.contains("代理"))
precondition(pairingFailure(403,"devices","{}").reason.contains("管理凭据"))
precondition(pairingFailure(404,"claim").reason.contains("配对接口"))
precondition(!pairingFailure(429,"claim").discardCode)
precondition(pairingFailure(200,"claim","<html>").reason.contains("响应无效"))
let pending = try PairAPI.decode(Data("{}".utf8),status:202,action:"redeem")
let claimed = try PairAPI.decode(Data(#"{"check":"012345"}"#.utf8),status:200,action:"claim")
precondition(pending.token == nil && claimed.check == "012345")
print("Pairing response, recovery and privacy checks passed")

// No auth or invitation data is required, even while testing the old relay path.
func probeFixture(_ status: Int, _ body: String, _ claim: Int? = nil, _ reply: String = "{}") async -> [ConnectionCheck.Step] {
    var sent = 0
    let result = await ConnectionCheck.run(server) { req in
        precondition(req.value(forHTTPHeaderField:"Authorization") == nil)
        precondition(req.value(forHTTPHeaderField:"Cookie") == nil)
        precondition(req.url?.host == server.host && req.url?.scheme == "https")
        sent += 1
        if sent == 1 {
            precondition(req.url?.path == "/v1/health" && req.httpMethod == "GET" && req.httpBody == nil)
        } else {
            precondition(req.url?.path == "/v1/pair/claim" && req.httpMethod == "POST" && req.httpBody == Data("{}".utf8))
        }
        let response = HTTPURLResponse(url:req.url!,statusCode:sent == 1 ? status : claim!,httpVersion:nil,headerFields:nil)!
        return (Data((sent == 1 ? body : reply).utf8),response)
    }
    precondition(sent == (claim == nil ? 1 : 2))
    return result
}
let health = #"{"product":"FlowScope","version":"5.0.0-preview.1","pairing":true}"#
let working = await probeFixture(200,health,400)
precondition(working.count == 3 && working.allSatisfy { $0.outcome == .passed })
let oldRelay = await probeFixture(404,"",400)
precondition(oldRelay[1].outcome == .unknown && oldRelay.last?.outcome == .passed)
let blocked = await probeFixture(200,health,403,"private content")
precondition(blocked.last?.outcome == .failed && blocked.last?.detail.contains("访问被拒绝") == true)
precondition(blocked.allSatisfy { !$0.detail.contains("private content") })
let disabled = await probeFixture(200,health.replacingOccurrences(of:"true",with:"false"))
precondition(disabled.last?.outcome == .failed)
let moved = await probeFixture(301,"")
precondition(moved.last?.outcome == .failed)
let throttled = await probeFixture(404,"",429)
precondition(throttled.last?.outcome == .unknown)
let badEndpoint = await probeFixture(200,"<html>private</html>")
precondition(badEndpoint.last?.outcome == .failed)
precondition(ConnectionCheck.problem(URLError(.cannotFindHost)).name == "域名解析")
precondition(ConnectionCheck.problem(URLError(.serverCertificateUntrusted)).name == "HTTPS")
print("Credential-free connection checks passed")
