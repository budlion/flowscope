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
        let value = "__Host-RelayComb=\(cookieValue); Path=/; Secure; HttpOnly"
        func request(_ cookie: String, server: Server = host, enabled: Bool = true) -> URLRequest? {
            let cookies = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie":cookie], for:host.root)
            return PushSubscription.request(server:server,cookies:cookies,token:token,enabled:enabled)
        }
        for enabled in [true,false] {
            let result = request(value,enabled:enabled)!
            precondition(result.url?.absoluteString == "https://test.example.org:8443/view/push")
            precondition(result.httpMethod == "POST")
            precondition(result.value(forHTTPHeaderField:"X-RelayComb") == "push")
            precondition(result.value(forHTTPHeaderField:"Cookie") == "__Host-RelayComb=\(cookieValue)")
            precondition(result.value(forHTTPHeaderField:"Origin") == host.origin)
            let body = try JSONSerialization.jsonObject(with:result.httpBody!) as! [String:Any]
            precondition(body.count == 2 && body["token"] as? String == "00010fff")
            precondition(body["enabled"] as? Bool == enabled)
        }
        precondition(request(value,server:Server(address:"other.example.org",port:"8443")!) == nil)
        precondition(request(value,server:Server(address:"127.0.0.1",port:"8768")!) == nil)
        for field in ["Secure","HttpOnly","__Host-RelayComb",cookieValue] {
            precondition(request(value.replacingOccurrences(of:field,with:"")) == nil)
        }
        let task = "sync.fixture.task"
        raw["noticeRoutes"] = true
        raw["noticeTarget"] = ["taskID":task,"node":"/root/review"]
        precondition(MobileSignal(raw)?.noticeTarget == nil) // another single task
        raw["overview"] = true
        precondition(MobileSignal(raw)?.noticeTarget?.node == "/root/review")
        raw["overview"] = false
        raw["taskID"] = task
        precondition(MobileSignal(raw)?.noticeTarget?.taskID == task)
        for bad in ["http://invalid.example","x/root","/root/\n","/root/" + String(repeating:"x",count:513)] {
            precondition(NoticeTarget(["taskID":task,"node":bad]) == nil)
        }
        let baseRequest = request(value)!
        let ref = String(repeating:"a",count:32)
        let lookup = PushSubscription.lookup(baseRequest,reference:ref)!
        precondition(lookup.url == baseRequest.url)
        let payload = try JSONSerialization.jsonObject(with:lookup.httpBody!) as! [String:String]
        precondition(payload == ["reference":ref])
        for bad in ["", ref+"\n","https://invalid.example",ref+"0"] {
            precondition(PushSubscription.lookup(baseRequest,reference:bad) == nil)
        }
        let activity = PushSubscription.activity(baseRequest,token:token,task:task,enabled:true)!
        let object = try JSONSerialization.jsonObject(with:activity.httpBody!) as! [String:Any]
        precondition(object.count == 3 && object["taskID"] as? String == task)
        precondition(object["activity"] as? String == "00010fff")
        precondition(PushSubscription.activity(baseRequest,token:token,task:"",enabled:true) == nil)
        precondition(PushSubscription.activity(baseRequest,token:Data(),task:task,enabled:true) == nil)
        print("Mobile notification targets, task filtering, reference lookup and activity requests passed")
    }
}
