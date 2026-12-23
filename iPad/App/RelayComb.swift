import SwiftUI
import Security

@main
struct RelayCombApp: App {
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
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @AppStorage("lastHost") private var lastHost = ""
    @AppStorage("lastPort") private var lastPort = ""
    @State private var session: HTTPCookie?
    @State private var prepared: OriginRules.Prepared?
    @State private var workspace: Workspace? = CommandLine.arguments.contains("--demo") ? .demo : nil

    private var regularWidth: Bool { horizontalSizeClass == .regular }

    var body: some View {
        ZStack {
            if let workspace {
                Dashboard(workspace:workspace,session:session,prepared:prepared,onConnected:saveAddress) {
                    self.workspace=nil;session=nil;prepared=nil
                }.privacySensitive()
            } else {
                GeometryReader { proxy in
                    ScrollView {
                        VStack(spacing: verticalSizeClass == .compact ? 14 : 18) {
                            Text("RelayComb").font(.system(.largeTitle,design:.rounded).bold())
                            ConnectionPanel(host:lastHost,port:Int(lastPort) ?? 443,
                                            saved:!lastHost.isEmpty && UserDefaults.standard.bool(forKey:"paired"),
                                            connect:open)
                                .padding(regularWidth ? 26 : 22).background(.regularMaterial,in:.rect(cornerRadius:28))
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
                        .frame(maxWidth:440).padding(regularWidth ? 28 : 20)
                        .frame(maxWidth:.infinity,minHeight:proxy.size.height)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .scrollDismissesKeyboard(.interactively)
                }.modifier(ConnectionPane()).background {
                    ZStack {
                        Color(uiColor:.systemGroupedBackground)
                        RadialGradient(colors:[.mint.opacity(0.22),.clear],center:.topLeading,startRadius:0,endRadius:540)
                        RadialGradient(colors:[.indigo.opacity(0.13),.clear],center:.bottomTrailing,startRadius:0,endRadius:580)
                    }.ignoresSafeArea()
                }
            }
            if phase == .background {
                Color(uiColor:.systemBackground).ignoresSafeArea().overlay {Text("RelayComb").font(.title2.bold())}
            }
        }.animation(reduceMotion ? nil : .smooth(duration:0.23),value:workspace)
    }
    private func open(_ server:Server,_ key:String) async throws {
        guard !key.isEmpty else {
            // Existing servers still support their own hosted sign-in screen.
            session=nil;prepared=nil;workspace = .hosted(server);return
        }
        async let protection = try? OriginRules.Prepared(for: server.root)
        let cookie = try await PairAPI.login(server, key: key)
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


// Keep the scrollable sign-in form on one side of an active screen division.
private struct ConnectionPane: ViewModifier {
    @State private var inset = EdgeInsets()
    func body(content: Content) -> some View {
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *) {
            content.padding(inset).onGeometryChange(for: EdgeInsets.self) { proxy in
                guard let region = proxy.reservedRegions(kind: .division).first(where: { $0.isActive }) else {
                    return EdgeInsets()
                }
                let r = region.frame
                if r.height > r.width && r.minX > 0 && r.maxX < proxy.size.width {
                    return EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: proxy.size.width - r.minX)
                }
                if r.width > r.height && r.minY > 0 && r.maxY < proxy.size.height {
                    return EdgeInsets(top: 0, leading: 0, bottom: proxy.size.height - r.minY, trailing: 0)
                }
                return EdgeInsets()
            } action: { inset = $0 }
        } else { content }
        #else
        content
        #endif
    }
}
