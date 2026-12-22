import SwiftUI
import UniformTypeIdentifiers

private struct ProfileDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.json] }
    let profile: CloudProfile

    init(_ profile: CloudProfile) { self.profile = profile }

    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents,
              let profile = CloudProfile(data: data) else { throw LinkedProfile.Failure.invalid }
        self.profile = profile
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: profile.data)
    }
}

struct CloudControls: View {
    @Binding var host: String
    @Binding var port: String
    @Binding var busy: Bool
    var onImport: () -> Void = {}
    @Environment(\.scenePhase) private var phase
    @AppStorage("profileBookmark") private var bookmark = Data()
    @State private var active: LinkedProfile?
    @State private var notice = ""
    @State private var isError = false
    @State private var exporting = false
    @State private var importing = false
    @State private var confirming = false
    @State private var document: ProfileDocument?
    @State private var proposed: CloudProfile?
    @State private var requiresReload = false

    private var current: CloudProfile? {
        guard let server = Server(address: host, port: port) else { return nil }
        return CloudProfile(host: server.host, port: server.port)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Menu {
                Button("关联云盘配置", systemImage: "link") { importing = true }
                Button("保存到 iCloud 云盘", systemImage: "icloud.and.arrow.up") {
                    guard let current else { invalidAddress(); return }
                    document = ProfileDocument(current)
                    exporting = true
                }
                if !bookmark.isEmpty {
                    Divider()
                    Button("重新读取配置", systemImage: "arrow.clockwise") { reload(force: true) }
                    Button("同步到已关联文件", systemImage: "arrow.triangle.2.circlepath") {
                        guard let current else { invalidAddress(); return }
                        proposed = current
                        confirming = true
                    }.disabled(active == nil || requiresReload || active?.profile == current)
                    Button("解除关联", systemImage: "link.badge.minus", role: .destructive) {
                        bookmark = Data()
                        active = nil
                        requiresReload = false
                        report("已解除关联，原文件保留在云盘中。")
                    }
                }
            } label: {
                HStack {
                    Label(bookmark.isEmpty ? "iCloud 云盘配置" : "已关联云盘配置",
                          systemImage: bookmark.isEmpty ? "icloud" : "checkmark.icloud")
                    Spacer()
                    if busy { ProgressView() }

                }.frame(minHeight: 44).contentShape(Rectangle())
            }.disabled(busy)
            Text(notice.isEmpty ? "在「文件」中选择 iCloud 云盘。只共享 HTTPS 地址和端口，不含密钥。" : notice)
                .font(.footnote)
                .foregroundStyle(isError ? Color.red : .secondary)
                .accessibilityLabel(notice.isEmpty ? "只共享服务器地址和端口" : notice)
        }
        .font(.subheadline)
        .onAppear { reload() }
        .onChange(of: phase) { if phase == .active { reload() } }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { select($0) }
        .fileExporter(isPresented: $exporting, document: document, contentType: .json,
                      defaultFilename: "RelayComb.json") { select($0, exported: true) }
        .alert("更新已关联的云盘文件？", isPresented: $confirming, presenting: proposed) { value in
            Button("取消", role: .cancel) {}
            Button("更新文件") {
                guard let active else { return }
                perform(.write) { try active.update(to: value) }
            }
        } message: { value in
            Text("将地址改为 \(value.host)，端口改为 \(String(value.port))。关联同一文件的其他设备会读取此配置。")
        }
    }

    private func report(_ text: String, failed: Bool = false) {
        notice = text
        isError = failed
    }

    private func invalidAddress() {
        report("请输入有效的 HTTPS 域名或 IP 和端口。本机回环地址无法共享。", failed: true)
    }

    private func select(_ result: Result<URL, Error>, exported: Bool = false) {
        switch result {
        case .success(let url):
            perform(exported ? .export : .link) { try LinkedProfile.open(url) }
        case .failure(let error):
            if (error as? CocoaError)?.code != .userCancelled {
                report("无法访问所选文件，请重试。", failed: true)
            }
        }
    }

    private func reload(force: Bool = false) {
        guard !bookmark.isEmpty, !importing, !exporting, !confirming, force || !requiresReload else { return }
        let saved = bookmark
        perform(force ? .reload : .automatic) { try LinkedProfile.reload(saved) }
    }

    private enum Operation { case export, link, write, reload, automatic }

    private func perform(_ op: Operation, action: @escaping @Sendable () throws -> LinkedProfile) {
        guard !busy else { return }
        busy = true
        let before = (host, port)
        Task { @MainActor in
            defer { busy = false }
            do {
                let next = try await Task.detached(priority: .userInitiated, operation: action).value
                let prior = active?.profile
                let draft = prior != nil && current != prior
                let changed = next.profile != prior
                active = next
                bookmark = next.bookmark
                requiresReload = false
                if before != (host, port) || (op == .automatic && draft) {
                    requiresReload = changed
                    report(changed ? "云盘文件已更新。已保留编辑内容，请先重新读取配置。" :
                            "已保留编辑内容。点「重新读取配置」使用云盘中的地址。")
                } else if op == .automatic && (!host.isEmpty && next.profile != current || !port.isEmpty && host.isEmpty && port != "443") {
                    requiresReload=true
                    report("云盘地址已变化。保留当前连接，选择「重新读取配置」切换。")
                } else if changed || op != .automatic {
                    onImport()
                    host = next.profile.host
                    port = String(next.profile.port)
                    report(op == .write ? "已同步地址和端口，未写入密钥。" :
                            "已从云盘更新。连接前请核对地址，仅在可信登录页输入查看密钥。")
                }
            } catch {
                if op == .write || op == .automatic || op == .reload { active = nil }
                if let failure = error as? LinkedProfile.Failure {
                    switch failure {
                    case .conflict:
                        requiresReload = true
                        report("文件版本已变化。请先重新读取配置，或在「文件」中解决冲突。", failed: true)
                    case .invalid:
                        report("配置无效。请选择只含版本、HTTPS 地址和端口的 RelayComb.json。", failed: true)
                    }
                } else {
                    report(op == .export ? "已保存，请使用「关联云盘配置」选择刚才的文件。" :
                            "无法访问云盘文件。请检查下载状态或重新关联。", failed: true)
                }
            }
        }
    }
}
