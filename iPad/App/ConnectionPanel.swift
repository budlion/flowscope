import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import VisionKit
#endif

struct ConnectionPanel: View {
    let saved: Server?
    let status: String
    let reporter: Bool
    let transport: String
    let connect: @MainActor (Server, String) async throws -> Void
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.scenePhase) private var phase
    @State private var host: String
    @State private var port: String
    @State private var code = ""
    @State private var manual = ""
    @State private var advanced = false
    @State private var management = false
    @State private var diagnosing = false
    @State private var importing = false
    @State private var cloudBusy = false
    @State private var busy = false
    @State private var scanning = false
    @State private var message = ""
    @State private var check = ""
    @State private var cloudMessage = ""
    @State private var editing = false
    @State private var op: Task<Void,Never>?
    @State private var mismatch: String?
    @State private var cloudSuggestion: CloudProfile?
    @State private var retry = false
    @State private var deviceName: String = {
        #if os(macOS)
        "Mac"
        #else
        UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
        #endif
    }()

    init(host: String, port: Int, saved: Bool, status: String = "", reporter: Bool = false,
         transport: String = "HTTPS", connect: @escaping @MainActor (Server,String) async throws -> Void) {
        self.saved = saved ? Server(address:host,port:String(port)) : nil
        self.status=status;self.reporter=reporter;self.transport=transport;self.connect=connect
        _host=State(initialValue:host);_port=State(initialValue:String(port))
        _editing=State(initialValue:host.isEmpty)
    }

    private var server: Server? {Server(address:host,port:port)}
    private var same: Bool {saved != nil && saved == server}
    private var title: String {
        if !check.isEmpty {return "核对配对数字"}
        if busy {return "正在连接"}
        if same && !retry {return "服务器与设备"}
        return host.isEmpty ? "添加服务器" : "连接服务器"
    }
    private var tunnel: Bool {same && transport == "SSH"}
    private var ready: Bool {same && !retry && status != "查看权限失效"}
    private var canPair: Bool { !tunnel && server?.cloud != nil }
    private var signInTitle: String {
        if busy {return "正在验证…"}
        if !code.isEmpty {return "请求配对"}
        #if os(iOS)
        if manual.isEmpty && !ready {return "连接或使用网页登录"}
        #endif
        return "连接此服务器"
    }
    private var animation: Animation? {reduce ? nil : .smooth(duration:0.25)}

    var body: some View {
        VStack(spacing:16) {
            VStack(spacing:7) {
                Image(systemName: !check.isEmpty ? "checkmark.shield.fill" : (ready ? "checkmark.icloud.fill" : "icloud.fill"))
                    .font(.system(size:42,weight:.medium)).foregroundStyle(.teal.gradient)
                    .symbolRenderingMode(.hierarchical).contentTransition(.symbolEffect(.replace))
                Text(title).font(.title2.bold()).contentTransition(.opacity)
                if check.isEmpty {
                    if let server, !editing {
                        Text(server.title).font(.headline).lineLimit(1).truncationMode(.middle)
                        HStack(spacing:5) {
                            Image(systemName:"lock.fill")
                            Text(tunnel ? "SSH 隧道" : (server.root.scheme == "https" ? "HTTPS" : "本机回环"))
                            if same {Text("·"); Text(status.isEmpty ? "已保存" : status)}
                        }.font(.caption).foregroundStyle(.secondary)
                    }
                    if reporter {
                        Label("本机已配置上报 · 查看设置独立生效", systemImage:"arrow.up.circle")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            }.frame(maxWidth:.infinity)
            if !check.isEmpty {
                Text(check).font(.system(size:38,weight:.semibold,design:.rounded)).monospacedDigit()
                Text("确认管理设备上显示的数字一致，再允许查看。").font(.callout).foregroundStyle(.secondary)
                Button("取消配对") { op?.cancel() }
            } else {
                controls.disabled(busy || cloudBusy)
                if !message.isEmpty {
                    Label(message,systemImage:"exclamationmark.circle").font(.callout)
                        .foregroundStyle(.orange).fixedSize(horizontal:false,vertical:true)
                }
                Button(action:begin) {
                    HStack {
                        if busy { ProgressView().controlSize(.small) }
                        Text(signInTitle)
                            .fontWeight(.semibold)
                    }.frame(maxWidth:.infinity,minHeight:26)
                }.modifier(ConnectStyle()).controlSize(.large)
                    .keyboardShortcut(.defaultAction)
                    .disabled(server == nil || busy || cloudBusy || (!code.isEmpty && code.count != 8))
                if canPair {
                    HStack(spacing: 20) {
                        Button("设备与授权",systemImage:"laptopcomputer.and.iphone") {management=true}
                        Button("连接诊断",systemImage:"waveform.path.ecg") {diagnosing=true}
                    }.font(.callout).disabled(busy || cloudBusy).buttonStyle(.borderless)
                }
                Divider()
                DisclosureGroup("高级设置",isExpanded:$advanced) {
                    VStack(alignment:.leading,spacing:10) {
                        HStack {
                            Text("服务端口")
                            TextField("443",text:$port).frame(width:86)
                            Spacer()
                            Button("导入查看文件…") {importing=true}.disabled(server == nil)
                        }
                        SecureField("手动填写查看密钥",text:$manual)
                            .onChange(of:manual) { if !manual.isEmpty && !busy { code="";message="" } }
                        TextField("配对设备名称",text:$deviceName)
                            .accessibilityLabel("配对设备名称")
                        if CloudDiscovery.enabled && canPair {
                            Button("通过 iCloud 共享此地址") {
                                guard let server else {return}
                                do {try CloudDiscovery.publish(server);cloudMessage="已提交地址，未共享密钥。"}
                                catch {message=PairFailure.text(error)}
                            }
                        }
                    }.textFieldStyle(.roundedBorder).padding(.top,10)
                }.disabled(busy || cloudBusy)
            }
            if let suggestion = cloudSuggestion, suggestion != server?.cloud {
                Button("使用 iCloud 地址 · "+suggestion.host) {
                    host=suggestion.host;port=String(suggestion.port);editing=false;cloudSuggestion=nil
                }.disabled(busy || cloudBusy)
            }
            if !cloudMessage.isEmpty {Text(cloudMessage).font(.footnote).foregroundStyle(.secondary)}
            CloudControls(host:$host,port:$port,busy:$cloudBusy,onImport:{clear();editing=false})
                .disabled(busy || tunnel)
                .frame(height:advanced ? nil : 0).clipped().opacity(advanced ? 1 : 0)
                .accessibilityHidden(!advanced).allowsHitTesting(advanced)
        }
        .animation(animation,value:title).animation(animation,value:advanced)
        .animation(animation,value:editing)
        .onAppear {discover()}
        .onChange(of:phase) {if phase == .active {discover()}}
        .onReceive(NotificationCenter.default.publisher(for:NSUbiquitousKeyValueStore.didChangeExternallyNotification)) { _ in discover() }
        .onChange(of:host) {clear()}
        .onChange(of:port) {clear()}
        .onDisappear {op?.cancel();clear()}
        .sheet(isPresented:$diagnosing) {
            if let server {
                #if os(iOS)
                ScrollView { ConnectionDiagnostics(server: server) }
                    .presentationDetents([.medium, .large]).presentationBackground(.ultraThinMaterial)
                #else
                ConnectionDiagnostics(server: server).presentationBackground(.ultraThinMaterial)
                #endif
            }
        }
        .sheet(isPresented:$management) { if let server { DeviceCenter(server:server).presentationBackground(.ultraThinMaterial) } }
        .fileImporter(isPresented:$importing,allowedContentTypes:[.json]) { result in
            guard case let .success(url)=result, let server else {return}
            do {
                let obj = try Vault.file(url)
                guard let token=obj["token"] as? String, Vault.valid(token) else {throw PairFailure("请选择 reader.json。")}
                if let source=obj["url"] as? String, Server(origin:source)==server {
                    manual=token;code="";message=""
                } else { mismatch=token }
            } catch {message=PairFailure.text(error)}
        }
        .alert("凭据地址与当前服务器不一致",isPresented:Binding(get:{mismatch != nil},set:{if !$0 {mismatch=nil}}),presenting:mismatch) { key in
            Button("使用此凭据") {manual=key;code=""}
            Button("取消",role:.cancel) {}
        } message: { _ in Text("仅当你确认凭据属于 \(server?.origin ?? "") 时继续。") }
        #if os(iOS)
        .sheet(isPresented:$scanning) {
            NavigationStack {
                InvitationScanner { text in
                    scanning=false
                    guard let text, let (target,pin)=Server.parseInvitation(text) else {
                        message="无法识别邀请，请检查相机权限或输入配对码。";return
                    }
                    scanned=Scan(target:target,pin:pin)
                }.ignoresSafeArea().navigationTitle("扫描配对码")
                    .toolbar {Button("取消"){scanning=false}}
            }
        }
        .alert("连接邀请",isPresented:Binding(get:{scanned != nil},set:{if !$0 {scanned=nil}}),presenting:scanned) { invite in
            Button("请求配对") {
                // Use the exact origin the user confirmed, not the previous text fields.
                host=invite.target.host;port=String(invite.target.port);editing=false
                launch(invite.target, pin:invite.pin, key:"")
            }
            Button("取消",role:.cancel) {}
        } message: { invite in Text("目标服务器 \(invite.target.origin)。请先核对地址。") }
        #endif
    }

    #if os(iOS)
    private struct Scan {let target:Server;let pin:String}
    @State private var scanned:Scan?
    #endif

    @ViewBuilder private var controls: some View {
        if editing || server == nil {
            TextField("服务器域名或 IP",text:$host)
                .textFieldStyle(.roundedBorder).autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never).keyboardType(.URL)
                #endif
                .controlSize(.large)
        } else {
            Button("更换服务器") {editing=true}.font(.callout).buttonStyle(.borderless)
        }
        if !ready || retry {
            if !tunnel {
                TextField("8 位配对码",text:Binding(get:{code},set:{ value in
                    code=String(value.filter{"0123456789".contains($0)}.prefix(8))
                    if !code.isEmpty {manual=""}
                    message=""
                }))
                    .textFieldStyle(.roundedBorder).controlSize(.large).multilineTextAlignment(.center)
                    .privacySensitive()
                    #if os(iOS)
                    .keyboardType(.numberPad).textContentType(.oneTimeCode)
                    #endif
                #if os(iOS)
                if DataScannerViewController.isSupported && DataScannerViewController.isAvailable {
                    Button("扫描配对二维码",systemImage:"qrcode.viewfinder") {scanning=true}
                }
                #endif
                Text("在管理设备上点「设备与授权」→「添加设备」，保持邀请页打开，2 分钟内在新设备上输入。")
                    .multilineTextAlignment(.center).font(.footnote).foregroundStyle(.secondary)
            }
        } else {
            Button("重新配对") {retry=true;message=""}.font(.callout).buttonStyle(.borderless)
        }
    }
    private func discover() {
        guard !busy, !cloudBusy, let p=CloudDiscovery.fetch() else {return}
        if host.isEmpty && code.isEmpty && manual.isEmpty {
            host=p.host;port=String(p.port);editing=false;cloudMessage="发现 iCloud 共享的地址"
        } else { cloudSuggestion=p }
    }
    private func clear() {
        guard !busy else {return}
        manual="";code="";message="";mismatch=nil;retry=false;check=""
    }
    private func begin() {
        guard let server, !busy, !cloudBusy else {return}
        launch(server,pin:code,key:manual)
    }
    private func launch(_ destination: Server, pin:String, key:String) {
        if !pin.isEmpty && !(1...48).contains(deviceName.trimmingCharacters(in:.whitespacesAndNewlines).unicodeScalars.count) {
            message="请在高级设置中填写 1 到 48 个字符的设备名称。"
            return
        }
        busy=true;message=""
        op=Task { @MainActor in
            defer { busy=false;check="" }
            do {
                var secret=key
                if !pin.isEmpty {
                    secret=try await PairAPI.join(destination,code:pin,name:deviceName) {
                        code="";check=$0
                    }
                    manual=secret
                } else if secret.isEmpty && !tunnel {
                    secret=await Task.detached {Vault.get(destination)}.value ?? ""
                }
                try Task.checkCancellation()
                try await connect(destination,secret)
            } catch {
                guard !Task.isCancelled else { return }
                if (error as? PairFailure)?.discardCode == true {code=""}
                retry=true;message=PairFailure.text(error)
            }
        }
    }
}

private struct ConnectStyle: ViewModifier {
    @ViewBuilder func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0,iOS 26.0,*) {
            content.buttonStyle(.glassProminent)
        } else {
            content.buttonStyle(.borderedProminent)
        }
        #else
        content.buttonStyle(.borderedProminent)
        #endif
    }
}

private struct ConnectionDiagnostics: View {
    let server: Server
    @Environment(\.dismiss) private var dismiss
    @State private var result: [ConnectionCheck.Step]?
    @State private var attempt = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Label("连接诊断", systemImage: "waveform.path.ecg").font(.headline)
                Spacer()
                Button("完成") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            Text(server.origin).font(.callout).lineLimit(2).truncationMode(.middle)
            if let result {
                ForEach(result.indices, id: \.self) { index in
                    let step = result[index]
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: step.outcome == .passed ? "checkmark.circle.fill" :
                                step.outcome == .failed ? "exclamationmark.triangle.fill" : "minus.circle.fill")
                            .foregroundStyle(step.outcome == .passed ? Color.teal :
                                                step.outcome == .failed ? .orange : .secondary)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(step.name).fontWeight(.medium)
                            Text(step.detail).foregroundStyle(.secondary)
                        }
                    }.fixedSize(horizontal: false, vertical: true)
                }
            } else {
                ProgressView("正在检查连接…").controlSize(.small)
                    .frame(maxWidth: .infinity, minHeight: 100)
            }
            Divider()
            Text("诊断不发送密钥、配对码或任务信息，不会变更授权。")
                .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Button("重新检查", systemImage: "arrow.clockwise") {
                result = nil
                attempt += 1
            }.disabled(result == nil)
        }
        .padding(24)
        #if os(macOS)
        .frame(width: 380)
        #endif
        .task(id: attempt) {
            let steps = await ConnectionCheck.run(server)
            if !Task.isCancelled { result = steps }
        }
    }
}
