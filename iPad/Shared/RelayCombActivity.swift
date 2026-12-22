import ActivityKit
import Foundation

// Public lock-screen surfaces are intentionally limited to counters. Keep task
// identifiers, session details and all server-supplied strings in the host app.
struct RelayCombActivity: ActivityAttributes {
    let overview: Bool

    struct ContentState: Codable, Hashable {
        let active: Int
        let completed: Int
        let attention: Int
        let observedAt: TimeInterval // Unix seconds, shared with ActivityKit push payloads
    }
}
