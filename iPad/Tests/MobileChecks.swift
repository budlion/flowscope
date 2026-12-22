import Foundation

@main
struct MobileChecks {
    static func main() throws {
        var raw: [String:Any] = ["overview":false, "live":true, "following":false,
            "taskID":"demo", "activeCount":2, "completedCount":1, "attentionCount":0]
        let base = MobileSignal(raw)!
        precondition(!base.needsNotice(since:nil))
        raw["attentionCount"] = 1
        let issue = MobileSignal(raw)!
        precondition(issue.needsNotice(since:base))
        precondition(!issue.needsNotice(since:issue))
        precondition(!base.needsNotice(since:issue))
        for (key,value) in [("overview",true as Any),("live",false as Any),("taskID","other" as Any)] {
            var altered = raw
            altered[key] = value
            precondition(!MobileSignal(altered)!.needsNotice(since:base))
        }
        for (key,value) in [("attentionCount",-1 as Any), ("activeCount",true as Any),
                            ("completedCount",3.1 as Any), ("attentionCount",999_999 as Any),
                            ("taskID",String(repeating:"x",count:513) as Any), ("live",1 as Any)] {
            var altered = raw
            altered[key] = value
            precondition(MobileSignal(altered) == nil)
        }
        precondition(MobileSignal([:]) == nil)
        let host = Server(address: "test.example.org",port: "8443")!
        let token = Data([0,1,15,255])
        let cookieValue = String(repeating:"a",count:43)
        let value = "__Host-FlowScope=\(cookieValue); Path=/; Secure; HttpOnly"
        func request(_ cookie: String, server: Server = host, enabled: Bool = true) -> URLRequest? {
            let cookies = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie":cookie], for:host.root)
            return PushSubscription.request(server:server,cookies:cookies,token:token,enabled:enabled)
        }
        for enabled in [true,false] {
            let result = request(value,enabled:enabled)!
            precondition(result.url?.absoluteString == "https://test.example.org:8443/view/push")
            precondition(result.httpMethod == "POST")
            precondition(result.value(forHTTPHeaderField:"X-FlowScope") == "push")
            precondition(result.value(forHTTPHeaderField:"Cookie") == "__Host-FlowScope=\(cookieValue)")
            precondition(result.value(forHTTPHeaderField:"Origin") == host.origin)
            let body = try JSONSerialization.jsonObject(with:result.httpBody!) as! [String:Any]
            precondition(body.count == 2 && body["token"] as? String == "00010fff")
            precondition(body["enabled"] as? Bool == enabled)
        }
        precondition(request(value,server:Server(address:"other.example.org",port:"8443")!) == nil)
        precondition(request(value,server:Server(address:"127.0.0.1",port:"8768")!) == nil)
        for field in ["Secure","HttpOnly","__Host-FlowScope",cookieValue] {
            precondition(request(value.replacingOccurrences(of:field,with:"")) == nil)
        }
        print("Mobile signal filtering, notification transitions and HTTPS push request checks passed")
    }
}
