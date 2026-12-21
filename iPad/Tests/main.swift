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
