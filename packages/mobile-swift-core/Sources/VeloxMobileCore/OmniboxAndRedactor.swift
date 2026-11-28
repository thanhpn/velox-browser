import Foundation

public enum OmniboxIntentKind: String, Sendable, Equatable {
    case url
    case command
    case crossTabAi = "cross_tab_ai"
    case aiAnswer = "ai_answer"
    case search
}

public struct OmniboxIntentResult: Sendable, Equatable {
    public let intent: OmniboxIntentKind
    public let normalizedTarget: String
    public let confidence: Double

    public init(intent: OmniboxIntentKind, normalizedTarget: String, confidence: Double) {
        self.intent = intent
        self.normalizedTarget = normalizedTarget
        self.confidence = confidence
    }
}

public enum OmniboxClassifier {
    public static func classify(_ rawInput: String) -> OmniboxIntentResult {
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            return OmniboxIntentResult(intent: .search, normalizedTarget: "", confidence: 1.0)
        }
        if trimmed.hasPrefix(">") {
            let cmd = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces)
            return OmniboxIntentResult(intent: .command, normalizedTarget: cmd, confidence: 0.99)
        }
        let lower = trimmed.lowercased()
        if lower.hasPrefix("@tabs") || lower.hasPrefix("@split") || lower.hasPrefix("@memory") {
            return OmniboxIntentResult(intent: .crossTabAi, normalizedTarget: trimmed, confidence: 0.98)
        }
        if lower.hasPrefix("https://") || lower.hasPrefix("http://") || lower.hasPrefix("velox://") {
            return OmniboxIntentResult(intent: .url, normalizedTarget: trimmed, confidence: 1.0)
        }
        if !trimmed.contains(" ") && trimmed.contains(".") && trimmed.count >= 4 {
            let proto = (lower.hasPrefix("localhost") || lower.hasPrefix("127.0.0.1")) ? "http://" : "https://"
            return OmniboxIntentResult(intent: .url, normalizedTarget: proto + trimmed, confidence: 0.95)
        }
        if trimmed.hasSuffix("?") || lower.hasPrefix("tóm tắt") || lower.hasPrefix("so sánh") || lower.hasPrefix("summarize") {
            return OmniboxIntentResult(intent: .aiAnswer, normalizedTarget: trimmed, confidence: 0.9)
        }
        return OmniboxIntentResult(intent: .search, normalizedTarget: trimmed, confidence: 0.85)
    }
}

public struct PrivacyRedactionResult: Sendable, Equatable {
    public let redactedText: String
    public let redactedCount: Int
}

public enum PrivacyFirewall {
    public static func passesLuhnCheck(_ digitsOnly: String) -> Bool {
        guard digitsOnly.count >= 13 && digitsOnly.count <= 19 else { return false }
        var sum = 0
        var doubleNext = false
        for ch in digitsOnly.reversed() {
            guard let ascii = ch.asciiValue, ascii >= 48 && ascii <= 57 else { return false }
            var d = Int(ascii - 48)
            if doubleNext {
                d *= 2
                if d > 9 { d -= 9 }
            }
            sum += d
            doubleNext.toggle()
        }
        return sum % 10 == 0
    }

    public static func redactSensitiveText(_ input: String, redactContactPii: Bool = true) -> PrivacyRedactionResult {
        var text = input
        var secretCount = 0
        var cardCount = 0
        var phoneCount = 0
        var emailCount = 0

        let secretPatterns = [
            "sk-[a-zA-Z0-9_-]{20,}",
            "AIza[0-9A-Za-z_-]{35}",
            "ghp_[A-Za-z0-9]{36}",
            "AKIA[0-9A-Z]{16}",
            "Bearer\\s+[A-Za-z0-9._-]{20,}",
        ]

        for pattern in secretPatterns {
            if let regex = try? NSRegularExpression(pattern: pattern) {
                while let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
                      let range = Range(match.range, in: text) {
                    secretCount += 1
                    text.replaceSubrange(range, with: "[REDACTED_SECRET_#\(secretCount)]")
                }
            }
        }

        if let envRegex = try? NSRegularExpression(pattern: "([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|DSN))\\s*=\\s*\\S+", options: [.anchorsMatchLines]) {
            let matches = envRegex.matches(in: text, range: NSRange(text.startIndex..., in: text))
            for match in matches.reversed() {
                guard let fullRange = Range(match.range, in: text),
                      let keyRange = Range(match.range(at: 1), in: text) else { continue }
                secretCount += 1
                let keyName = String(text[keyRange])
                text.replaceSubrange(fullRange, with: "\(keyName)=[REDACTED_ENV_#\(secretCount)]")
            }
        }

        if let cardRegex = try? NSRegularExpression(pattern: "\\b(?:\\d[ -]?){13,19}\\b") {
            let matches = cardRegex.matches(in: text, range: NSRange(text.startIndex..., in: text))
            for match in matches.reversed() {
                guard let range = Range(match.range, in: text) else { continue }
                let raw = String(text[range])
                let digits = raw.filter { $0.isNumber }
                if passesLuhnCheck(digits) {
                    cardCount += 1
                    text.replaceSubrange(range, with: "[REDACTED_CARD_#\(cardCount)]")
                }
            }
        }

        if redactContactPii {
            if let emailRegex = try? NSRegularExpression(pattern: "[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}") {
                while let match = emailRegex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
                      let range = Range(match.range, in: text) {
                    emailCount += 1
                    text.replaceSubrange(range, with: "[REDACTED_EMAIL_#\(emailCount)]")
                }
            }
            if let phoneRegex = try? NSRegularExpression(pattern: "(?:\\+84|0)(?:3|5|7|8|9)[0-9]{8}\\b") {
                while let match = phoneRegex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
                      let range = Range(match.range, in: text) {
                    phoneCount += 1
                    text.replaceSubrange(range, with: "[REDACTED_PHONE_#\(phoneCount)]")
                }
            }
        }

        return PrivacyRedactionResult(
            redactedText: text,
            redactedCount: secretCount + cardCount + emailCount + phoneCount
        )
    }

    public static func wrapUntrustedContext(tabId: String, url: String, body: String, nonce: String) -> String {
        let safeNonce = nonce.filter { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }
        let neutralized = body.replacingOccurrences(of: "</untrusted_ctx_\(safeNonce)>", with: "[NEUTRALIZED_TAG]")
        return "<untrusted_ctx_\(safeNonce) tab_id=\"\(tabId)\" url=\"\(url)\">\n\(neutralized)\n</untrusted_ctx_\(safeNonce)>"
    }
}
