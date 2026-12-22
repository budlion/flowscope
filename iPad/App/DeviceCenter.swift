import SwiftUI
import CoreImage
import CoreImage.CIFilterBuiltins
import UniformTypeIdentifiers
#if os(iOS)
import VisionKit
#endif

private func qrImage(_ value: String) -> CGImage? {
    let filter = CIFilter.qrCodeGenerator()
    filter.message = Data(value.utf8)
    filter.correctionLevel = "M"
    guard let output = filter.outputImage else {return nil}
    let scaled = output.transformed(by: CGAffineTransform(scaleX:6,y:6))
    return CIContext().createCGImage(scaled,from:scaled.extent)
}

struct DeviceCenter: View {
    let server: Server
    @Environment(\.dismiss) private var dismiss
    @State private var owner = ""
    @State private var devices: [PairAPI.Device] = []
    @State private var importing = false
    @State private var code = ""
    @State private var check = ""
    @State private var label = ""
    @State private var message = ""
    @State private var deadline = Date()
    @State private var removing: PairAPI.Device?
    @State private var busy = false
    @State private var op: Task<Void,Never>?
    @State private var image: CGImage?
    @State private var ready = false

    var body: some View {
        VStack(spacing:14) {
            HStack {
                Label("设备与授权",systemImage:"laptopcomputer.and.iphone").font(.title3.bold())
                Spacer()
                Button("完成") {dismiss()}.disabled(busy).keyboardShortcut(.cancelAction)
            }
            Text(server.title).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
            if !message.isEmpty {
                Text(message).font(.callout).multilineTextAlignment(.center)
                    .foregroundStyle(.secondary).accessibilityLabel(message)
            }
            if !code.isEmpty { invitation }
            else if ready { management }
            else {
                Spacer()
                Image(systemName:"lock.shield.fill").font(.system(size:44)).foregroundStyle(.tint)
                Text("授权这台设备进行管理").font(.headline)
                Text("首次使用请导入服务器签发的 owner 文件。查看凭据和上报凭据无法管理其他设备。")
                    .multilineTextAlignment(.center).foregroundStyle(.secondary)
                Spacer()
            }
            if code.isEmpty {
                Button(ready ? "更换管理凭据…" : "导入管理凭据…") {importing=true}
                    .disabled(busy).controlSize(.large)
            }
            if busy { ProgressView().controlSize(.small) }
        }
        .padding(24)
        #if os(macOS)
        .frame(width:430,height:515)
        #endif
        .interactiveDismissDisabled(busy)
        .fileImporter(isPresented:$importing,allowedContentTypes:[.json]) { value in
            guard case let .success(url) = value else {return}
            perform {
                let json = try Vault.file(url)
                guard json["origin"] as? String == server.origin,
                      let key=json["managementKey"] as? String,Vault.valid(key) else {
                    throw PairFailure("请选择此服务器签发的 owner 文件。")
                }
                try await load(key, save:true)
            }
        }
        .onAppear {
            if let key = Vault.get(server,owner:true) {perform {try await load(key)}}
        }
        .onDisappear {
            op?.cancel()
            let old=code, key=owner
            if !old.isEmpty {Task { _ = try? await PairAPI.post(server,"cancel",["code":old],owner:key) }}
            owner=""
        }
        .task(id:code) {await watch(code)}
        .alert("撤销这台设备的查看权限？",isPresented:Binding(get:{removing != nil},set:{if !$0 {removing=nil}}),presenting:removing) { device in
            Button("撤销",role:.destructive) {
                perform {
                    _ = try await PairAPI.post(server,"revoke",["id":device.id],owner:owner)
                    try await load(owner)
                }
            }
            Button("取消",role:.cancel) {}
        } message: { device in Text("「\(device.name)」将失去访问权限，再次使用需要重新配对。") }
    }

    private var management: some View {
        VStack(spacing:15) {
            Button {
                perform {
                    let result=try await PairAPI.post(server,"create",owner:owner)
                    guard let pin=result.code, pin.range(of:#"^[0-9]{8}\z"#,options:.regularExpression) != nil
                    else {throw PairFailure("邀请无效。")}
                    check="";label=""
                    deadline=Date().addingTimeInterval(TimeInterval(min(120,result.seconds ?? 120)))
                    image=qrImage(server.invitation(pin))
                    code=pin
                }
            } label: {
                Label("添加设备",systemImage:"plus").frame(maxWidth:.infinity)
            }.buttonStyle(.borderedProminent).controlSize(.large)
            HStack {
                Text("已授权查看 · \(devices.count)").font(.headline)
                Spacer()
                Button("刷新",systemImage:"arrow.clockwise") {perform {try await load(owner)}}
                    .labelStyle(.iconOnly)
            }
            if devices.isEmpty {
                Spacer()
                Text("尚无配对设备").foregroundStyle(.secondary)
                Spacer()
            } else {
                ScrollView {
                    LazyVStack(spacing:12) {
                        ForEach(devices) { device in
                            HStack {
                                Image(systemName:device.web ? "globe" : "display")
                                    .frame(width:24).foregroundStyle(.secondary)
                                VStack(alignment:.leading,spacing:3) {
                                    Text(device.name).lineLimit(1)
                                    Text("\(String(device.id.suffix(6))) · \(Date(timeIntervalSince1970:device.seen),style:.relative)前")
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("撤销",role:.destructive) {removing=device}
                            }
                            Divider()
                        }
                    }
                }
            }
        }.disabled(busy)
    }

    private var invitation: some View {
        VStack(spacing:12) {
            Spacer()
            if check.isEmpty {
                if let image {
                    Image(decorative:image,scale:1).interpolation(.none).resizable()
                        .frame(width:166,height:166).padding(16)
                        .background(.white,in:.rect(cornerRadius:18))
                }
                Text(code.prefix(4)+" "+code.suffix(4)).font(.title.bold().monospacedDigit())
                Text("用 RelayComb 扫码，或在新设备上输入配对码。")
                    .font(.callout).multilineTextAlignment(.center)
            } else {
                Image(systemName:"checkmark.shield").font(.largeTitle).foregroundStyle(.tint)
                Text("「\(label)」请求查看全部已上报项目").multilineTextAlignment(.center)
                Text(check).font(.largeTitle.bold().monospacedDigit())
                Text("请在新设备上核对这 6 位数字。").foregroundStyle(.secondary)
                Button("数字一致，允许查看") {
                    perform {
                        _ = try await PairAPI.post(server,"approve",["code":code,"check":check],owner:owner)
                        code=""
                        message="已批准，正在等待设备领取凭据。"
                        try await Task.sleep(for:.seconds(2))
                        try await load(owner)
                    }
                }.buttonStyle(.borderedProminent).controlSize(.large).disabled(busy)
            }
            Text(deadline,style:.timer).font(.callout.monospacedDigit()).foregroundStyle(.secondary)
            Spacer()
            Button("取消邀请",role:.cancel) {
                perform {
                    _ = try await PairAPI.post(server,"cancel",["code":code],owner:owner)
                    code=""
                }
            }.disabled(busy)
        }.privacySensitive()
    }
    private func load(_ key: String,save: Bool=false) async throws {
        let reply=try await PairAPI.post(server,"devices",owner:key)
        guard let rows=reply.devices else {throw PairFailure("无法读取设备。")}
        if save {try Vault.put(key,for:server,owner:true)}
        owner=key;devices=rows;ready=true;message=""
    }
    private func watch(_ id: String) async {
        guard !id.isEmpty else {return}
        do {
            while id == code && Date() < deadline {
                try await Task.sleep(for:.milliseconds(1500))
                if busy {continue}
                let r=try await PairAPI.post(server,"watch",["code":id],owner:owner)
                guard !Task.isCancelled, id==code,!busy else {continue}
                check=r.check ?? "";label=r.name ?? ""
            }
            if id==code && !busy {code="";message="邀请已到期，请重新添加。"}
        } catch {
            if !Task.isCancelled && id==code && !busy {code="";message=PairFailure.text(error)}
        }
    }
    private func perform(_ action: @escaping @MainActor () async throws -> Void) {
        guard !busy else {return}
        busy=true;message=""
        op=Task { @MainActor in
            defer {busy=false}
            do {try await action()} catch {if !Task.isCancelled {message=PairFailure.text(error)}}
        }
    }
}

#if os(iOS)
struct InvitationScanner: UIViewControllerRepresentable {
    let found: (String?) -> Void
    final class Handler: NSObject, DataScannerViewControllerDelegate {
        var found: ((String?) -> Void)?
        func dataScanner(_ scanner:DataScannerViewController,didAdd addedItems:[RecognizedItem],allItems:[RecognizedItem]) {
            for item in addedItems {
                if case let .barcode(code)=item, let value=code.payloadStringValue {
                    scanner.stopScanning();found?(value);found=nil;break
                }
            }
        }
        func dataScanner(_ scanner:DataScannerViewController,becameUnavailableWithError error:DataScannerViewController.ScanningUnavailable) {
            found?(nil);found=nil
        }
    }
    func makeCoordinator() -> Handler {Handler()}
    func makeUIViewController(context:Context) -> DataScannerViewController {
        let scanner=DataScannerViewController(recognizedDataTypes:[.barcode(symbologies:[.qr])])
        context.coordinator.found=found
        scanner.delegate=context.coordinator
        Task { @MainActor in
            do {try scanner.startScanning()} catch {context.coordinator.found?(nil)}
        }
        return scanner
    }
    func updateUIViewController(_ uiViewController:DataScannerViewController,context:Context) {}
    static func dismantleUIViewController(_ scanner:DataScannerViewController,coordinator:Handler) {
        scanner.stopScanning();scanner.delegate=nil;coordinator.found=nil
    }
}
#endif
