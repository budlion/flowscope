import Foundation

/// A user-picked file, not an app-owned iCloud container. Run coordinated I/O off
/// the main thread because the Files provider may need to download the document.
struct LinkedProfile: Sendable {
    enum Failure: Error { case invalid, conflict }
    let bookmark: Data
    let profile: CloudProfile
    private let original: Data

    static func open(_ url: URL) throws -> LinkedProfile {
        try access(url, replacing: nil)
    }

    static func reload(_ bookmark: Data) throws -> LinkedProfile {
        try open(resolve(bookmark))
    }

    func update(to profile: CloudProfile) throws -> LinkedProfile {
        try Self.access(Self.resolve(bookmark), replacing: (original, profile))
    }

    private static func resolve(_ bookmark: Data) throws -> URL {
        var stale = false
        // A fresh bookmark is generated after every successful read, including stale resolutions.
        var options: URL.BookmarkResolutionOptions = [.withoutUI, .withoutImplicitStartAccessing]
        #if RELAYCOMB_STORE
        options.insert(.withSecurityScope)
        #endif
        return try URL(resolvingBookmarkData: bookmark,
                       options: options,
                       relativeTo: nil, bookmarkDataIsStale: &stale)
    }

    private static func access(_ url: URL, replacing change: (Data, CloudProfile)?) throws -> LinkedProfile {
        guard url.isFileURL, url.pathExtension.lowercased() == "json" else { throw Failure.invalid }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }

        let coordinator = NSFileCoordinator()
        var failure: NSError?
        var result: Result<(CloudProfile, Data), Error>?
        let coordinate: (URL) -> Void = { target in
            result = Result {
                let info = try target.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey,
                                                                .ubiquitousItemHasUnresolvedConflictsKey])
                guard info.isRegularFile == true, info.isSymbolicLink != true else { throw Failure.invalid }
                guard info.ubiquitousItemHasUnresolvedConflicts != true else { throw Failure.conflict }
                let handle = try FileHandle(forReadingFrom: target)
                defer { try? handle.close() }
                let count = try handle.seekToEnd()
                guard count > 0 && count <= CloudProfile.byteLimit else { throw Failure.invalid }
                try handle.seek(toOffset: 0)
                guard let data = try handle.read(upToCount: CloudProfile.byteLimit + 1),
                      data.count == count, let profile = CloudProfile(data: data) else { throw Failure.invalid }
                if let (previous, replacement) = change {
                    guard previous == data else { throw Failure.conflict }
                    try replacement.data.write(to: target, options: .atomic)
                    return (replacement, replacement.data)
                }
                return (profile, data)
            }
        }
        if change != nil {
            coordinator.coordinate(writingItemAt: url, options: .forReplacing, error: &failure, byAccessor: coordinate)
        } else {
            coordinator.coordinate(readingItemAt: url, options: [], error: &failure, byAccessor: coordinate)
        }
        if let failure { throw failure }
        guard let (profile, data) = try result?.get() else { throw Failure.invalid }
        #if RELAYCOMB_STORE
        let options: URL.BookmarkCreationOptions = .withSecurityScope
        #else
        let options: URL.BookmarkCreationOptions = .minimalBookmark
        #endif
        let bookmark = try url.bookmarkData(options: options, includingResourceValuesForKeys: nil,
                                            relativeTo: nil)
        return LinkedProfile(bookmark: bookmark, profile: profile, original: data)
    }
}
