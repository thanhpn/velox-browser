import Foundation

public enum CopilotSheetSnap: String, Sendable, Equatable {
    case peek30
    case half55
    case expanded92

    public var heightFraction: Double {
        switch self {
        case .peek30: return 0.30
        case .half55: return 0.55
        case .expanded92: return 0.92
        }
    }
}

public struct MobileThumbShellState: Sendable, Equatable {
    public private(set) var isCompactScrollPill: Bool = false
    public private(set) var copilotSnap: CopilotSheetSnap?
    public private(set) var glanceUrl: String?

    public init() {}

    public mutating func handleWebScroll(deltaY: Double) {
        if deltaY > 24 {
            isCompactScrollPill = true
        } else if deltaY < -12 {
            isCompactScrollPill = false
        }
    }

    public mutating func openCopilot(snap: CopilotSheetSnap = .half55) {
        copilotSnap = snap
    }

    public mutating func closeCopilot() {
        copilotSnap = nil
    }

    public mutating func openGlance(url: String) {
        glanceUrl = ContentBlockerCompiler.stripTrackingParams(url)
    }

    public mutating func closeGlance() {
        glanceUrl = nil
    }
}

public enum ContentBlockerCompiler {
    private static let trackingParams: Set<String> = [
        "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
        "fbclid", "gclid", "yclid", "mc_eid", "msclkid", "igshid",
    ]

    public static func stripTrackingParams(_ rawUrl: String) -> String {
        guard var components = URLComponents(string: rawUrl) else { return rawUrl }
        if let items = components.queryItems {
            let filtered = items.filter { !trackingParams.contains($0.name.lowercased()) }
            components.queryItems = filtered.isEmpty ? nil : filtered
        }
        return components.string ?? rawUrl
    }

    /// Emits valid Apple WKContentRuleList JSON rules for iOS WebKit content blocking.
    public static func compileWKContentRuleListJson(blockedHosts: [String]) -> String {
        let rules: [[String: Any]] = blockedHosts.map { host in
            let escaped = NSRegularExpression.escapedPattern(for: host.lowercased())
            return [
                "trigger": ["url-filter": "^https?://([^/]+\\.)?\(escaped)"],
                "action": ["type": "block"],
            ]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: rules, options: [.sortedKeys]),
              let json = String(data: data, encoding: .utf8) else {
            return "[]"
        }
        return json
    }
}
