import SwiftUI

@main
struct FlowScopeApp: App {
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
    enum Input { case host, port }
    @FocusState private var focus: Input?
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage("lastHost") private var lastHost = ""
    @AppStorage("lastPort") private var lastPort = ""
    @State private var host = UserDefaults.standard.string(forKey: "lastHost") ?? ""
    @State private var port = UserDefaults.standard.string(forKey: "lastPort") ?? "443"
    @State private var remember = !(UserDefaults.standard.string(forKey: "lastHost") ?? "").isEmpty
    @State private var error = false
    @State private var cloudBusy = false
    @State private var workspace: Workspace? =
        CommandLine.arguments.contains("--demo") ? .demo : nil

    var body: some View {
        ZStack {
            if let workspace {
                Dashboard(workspace: workspace, onConnected: saveAddress) {
                    self.workspace = nil
                }
                .privacySensitive()
            } else {
                form
            }
            if phase == .background {
                Color(uiColor: .systemBackground)
                    .ignoresSafeArea()
                    .overlay { Text("FlowScope").font(.title2.bold()) }
            }
        }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.22), value: workspace)
    }

    private var form: some View {
        GeometryReader { proxy in
            ScrollView {
                VStack(spacing: 24) {
                    VStack(spacing: 8) {
                        NetworkMark().frame(width: 116, height: 88)
                        Text("FlowScope")
                            .font(.system(.largeTitle, design: .rounded).bold())
                        Text("实时查看 Codex 和 Claude 的协作进度")
                            .font(.subheadline).foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    VStack(alignment: .leading, spacing: 16) {
                        field("服务器地址", hint: "sync.example.org", value: $host, input: .host)
                        field("端口", hint: "443", value: $port, input: .port)
                        Toggle("记住服务器地址和端口", isOn: $remember)
                            .font(.subheadline)
                            .onChange(of: remember) {
                                if !remember { lastHost = ""; lastPort = "" }
                            }
                        if error {
                            Text("请填写域名或 IP，省略协议和路径。端口范围为 1 到 65535。")
                                .foregroundStyle(.red).font(.footnote)
                        }
                        Button(action: connect) {
                            Label("连接服务器", systemImage: "arrow.right.circle.fill")
                                .font(.headline).frame(maxWidth: .infinity, minHeight: 32)
                        }
                        .buttonStyle(.borderedProminent).controlSize(.large)
                        .disabled(cloudBusy || host.isEmpty || port.isEmpty)
                        if Server.isLoopback(host) {
                            Label("本机回环使用 HTTP。请先在此设备上启动隧道。", systemImage: "cable.connector")
                                .font(.footnote).foregroundStyle(.secondary)
                        } else {
                            Label("通过 HTTPS 连接，在服务器登录页输入查看密钥。", systemImage: "lock")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                        Divider()
                        CloudControls(host: $host, port: $port, busy: $cloudBusy)
                    }
                    .padding(22)
                    .background(.regularMaterial, in: .rect(cornerRadius: 26))
                    .overlay { RoundedRectangle(cornerRadius: 26).stroke(.white.opacity(0.28)) }
                    .shadow(color: .black.opacity(0.06), radius: 18, y: 9)
                    Button {
                        focus = nil
                        workspace = .demo
                    } label: {
                        Label("查看离线演示", systemImage: "play.circle").font(.headline)
                            .frame(minHeight: 44)
                    }.disabled(cloudBusy)
                }
                .frame(maxWidth: 426)
                .padding(20)
                .frame(maxWidth: .infinity, minHeight: proxy.size.height)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background {
            ZStack {
                Color(uiColor: .systemGroupedBackground)
                RadialGradient(colors: [.mint.opacity(0.22), .clear],
                               center: .topLeading, startRadius: 0, endRadius: 540)
                RadialGradient(colors: [.indigo.opacity(0.13), .clear],
                               center: .bottomTrailing, startRadius: 0, endRadius: 580)
            }.ignoresSafeArea()
        }
    }

    private func field(_ title: LocalizedStringKey, hint: String, value: Binding<String>, input: Input) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title).font(.subheadline.weight(.medium))
            TextField(hint, text: value)
                .focused($focus, equals: input)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(input == .host ? .URL : .numbersAndPunctuation)
                .submitLabel(input == .host ? .next : .go)
                .onSubmit { if input == .host { focus = .port } else { connect() } }
                .onChange(of: value.wrappedValue) { error = false }
                .padding(.horizontal, 14).frame(minHeight: 48)
                .background(Color(uiColor: .secondarySystemGroupedBackground), in: .rect(cornerRadius: 14))
                .overlay { RoundedRectangle(cornerRadius: 14).stroke(focus == input ? Color.accentColor : Color.clear) }
                .accessibilityLabel(title)
        }
    }

    private func connect() {
        guard !cloudBusy else { return }
        focus = nil
        guard let server = Server(address: host, port: port) else { error = true; return }
        workspace = .hosted(server)
    }

    private func saveAddress(_ server: Server) {
        guard remember else { return }
        lastHost = server.host
        lastPort = String(server.port)
    }
}

private struct NetworkMark: View {
    private let points = [CGPoint(x: 29, y: 44), CGPoint(x: 85, y: 21), CGPoint(x: 85, y: 67)]
    var body: some View {
        ZStack(alignment: .topLeading) {
            Path { path in
                for point in points.dropFirst() {
                    path.move(to: points[0])
                    path.addCurve(to: point, control1: CGPoint(x: 62, y: 44),
                                  control2: CGPoint(x: 52, y: point.y))
                }
            }.stroke(.teal.gradient, lineWidth: 5)
            ForEach(points.indices, id: \.self) { index in
                let color: Color = [.mint, .cyan, .indigo][index]
                Image(systemName: "hexagon.fill")
                    .resizable().aspectRatio(contentMode: .fit)
                    .foregroundStyle(color.gradient)
                    .frame(width: index == 0 ? 50 : 38)
                    .overlay { Circle().fill(.white.gradient).frame(width: 12, height: 12) }
                    .shadow(color: color.opacity(0.34), radius: 6, y: 4)
                    .position(points[index])
            }
        }.accessibilityHidden(true)
    }
}
