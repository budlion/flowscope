import WebKit

@MainActor
enum OriginRules {
    // Navigation delegates only cover top-level loads. Also constrain scripts, form
    // redirects and subresources to the selected origin. No network access in demo.
    static func make(for root: URL) async throws -> WKContentRuleList {
        var rules = ["^https?://", "^wss?://"].map { filter in
            ["trigger": ["url-filter": filter], "action": ["type": "block"]]
        }
        if !root.isFileURL {
            let origin = root.absoluteString
                .replacingOccurrences(of: ".", with: "\\.")
                .replacingOccurrences(of: "[", with: "\\[")
                .replacingOccurrences(of: "]", with: "\\]")
            rules.append(["trigger": ["url-filter": "^" + origin],
                          "action": ["type": "ignore-previous-rules"]])
        }
        let encoded = String(decoding: try JSONSerialization.data(withJSONObject: rules), as: UTF8.self)
        let scratch = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: scratch) }
        guard let store = WKContentRuleListStore(url: scratch),
              let list = try await store.compileContentRuleList(forIdentifier: "FlowScope",
                                                                encodedContentRuleList: encoded) else {
            throw URLError(.cannotCreateFile)
        }
        return list
    }
}
