import SwiftUI
import Security

@main
struct FlowScopeApp: App {
    @UIApplicationDelegateAdaptor(AlertDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            Home()
                .tint(Color(uiColor: UIColor { trait in
                    trait.userInterfaceStyle == .dark
                        ? UIColor(red: 0.41, green: 0.89, blue: 0.77, alpha: 1)
                        : UIColor(red: 0.04, green: 0.43, blue: 0.36, alpha: 1)
                }))
        }
    }
}

private struct Home: View {
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage("lastHost") private var lastHost = ""
    @AppStorage("lastPort") private var lastPort = ""
    @State private var session: HTTPCookie?
    @State private var prepared: OriginRules.Prepared?
    @State private var workspace: Workspace? = CommandLine.arguments.contains("--demo") ? .demo : nil

    var body: some View {
        ZStack {
            if let workspace {
                Dashboard(workspace:workspace,session:session,prepared:prepared,onConnected:saveAddress) {
                    self.workspace=nil;session=nil;prepared=nil
                }.privacySensitive()
            } else {
                GeometryReader { proxy in
                    ScrollView {
                        VStack(spacing:18) {
                            Text("FlowScope").font(.system(.largeTitle,design:.rounded).bold())
                            ConnectionPanel(host:lastHost,port:Int(lastPort) ?? 443,
                                            saved:!lastHost.isEmpty && UserDefaults.standard.bool(forKey:"paired"),
                                            connect:open)
                                .padding(22).background(.regularMaterial,in:.rect(cornerRadius:28))
                                .overlay {RoundedRectangle(cornerRadius:28).stroke(.white.opacity(0.26))}
                                .shadow(color:.black.opacity(0.055),radius:20,y:9)
                            Button("查看离线演示",systemImage:"play.circle") {workspace = .demo}
                                .frame(minHeight:44)
                            if !lastHost.isEmpty {
                                Button("忘记此服务器",role:.destructive) {
                                    if let server=Server(address:lastHost,port:lastPort) {
                                        SecItemDelete(Vault.query(server,false) as CFDictionary)
                                    }
                                    lastHost="";lastPort="";UserDefaults.standard.set(false,forKey:"paired")
                                }.font(.footnote)
                            }
                        }.id(lastHost + ":" + lastPort)
                        .frame(maxWidth:440).padding(20)
                        .frame(maxWidth:.infinity,minHeight:proxy.size.height)
                    }.scrollDismissesKeyboard(.interactively)
                }.background {
                    ZStack {
                        Color(uiColor:.systemGroupedBackground)
                        RadialGradient(colors:[.mint.opacity(0.22),.clear],center:.topLeading,startRadius:0,endRadius:540)
                        RadialGradient(colors:[.indigo.opacity(0.13),.clear],center:.bottomTrailing,startRadius:0,endRadius:580)
                    }.ignoresSafeArea()
                }
            }
            if phase == .background {
                Color(uiColor:.systemBackground).ignoresSafeArea().overlay {Text("FlowScope").font(.title2.bold())}
            }
        }.animation(reduceMotion ? nil : .smooth(duration:0.23),value:workspace)
    }
    private func open(_ server:Server,_ key:String) async throws {
        guard !key.isEmpty else {
            // Existing servers still support their own hosted sign-in screen.
            session=nil;prepared=nil;workspace = .hosted(server);return
        }
        guard Vault.valid(key) else {throw PairFailure("查看密钥格式无效。")}
        var request=URLRequest(url:server.root.appendingPathComponent("login"),timeoutInterval:12)
        request.httpMethod="POST"
        request.setValue(server.origin,forHTTPHeaderField:"Origin")
        request.setValue("application/x-www-form-urlencoded",forHTTPHeaderField:"Content-Type")
        request.httpBody=Data(("token="+key).utf8)
        async let protection = try? OriginRules.Prepared(for: server.root)
        let (_,response)=try await PairAPI.send(request)
        if response.statusCode == 401 {throw PairFailure("此设备的授权已失效，请重新配对。")}
        let secure=server.root.scheme=="https"
        let name=secure ? "__Host-FlowScope" : "FlowScope\(server.port)"
        guard response.statusCode == 303, response.value(forHTTPHeaderField:"Location")=="/view/",
              let header=response.value(forHTTPHeaderField:"Set-Cookie"),
              let cookie=HTTPCookie.cookies(withResponseHeaderFields:["Set-Cookie":header],for:server.root)
                  .first(where:{$0.name==name && $0.isHTTPOnly && $0.domain==server.host &&
                                $0.path=="/" && (!secure || $0.isSecure)})
        else {throw PairFailure("未取得有效的查看会话，请检查服务器。")}
        let rules = await protection
        try Task.checkCancellation()
        try Vault.put(key,for:server)
        prepared=rules
        session=cookie
        saveAddress(server)
        workspace = .hosted(server)
    }
    private func saveAddress(_ server:Server) {
        lastHost=server.host;lastPort=String(server.port)
        UserDefaults.standard.set(session != nil,forKey:"paired")
    }
}
