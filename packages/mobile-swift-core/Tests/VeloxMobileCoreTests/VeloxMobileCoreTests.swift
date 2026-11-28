import XCTest
@testable import VeloxMobileCore

final class VeloxMobileCoreTests: XCTestCase {
    func testOmniboxClassifier() {
        let urlRes = OmniboxClassifier.classify("github.com/velox/ios")
        XCTAssertEqual(urlRes.intent, .url)
        XCTAssertEqual(urlRes.normalizedTarget, "https://github.com/velox/ios")

        XCTAssertEqual(OmniboxClassifier.classify("> freeze tabs").intent, .command)
        XCTAssertEqual(OmniboxClassifier.classify("@tabs compare").intent, .crossTabAi)
        XCTAssertEqual(OmniboxClassifier.classify("Tóm tắt bài này?").intent, .aiAnswer)
    }

    func testPrivacyFirewallAndLuhn() {
        XCTAssertTrue(PrivacyFirewall.passesLuhnCheck("4111111111111111"))
        XCTAssertFalse(PrivacyFirewall.passesLuhnCheck("4111111111111112"))

        let sample = "Key sk-proj-1234567890abcdefghij123456\nAPI_SECRET=super_secret_token\ncard 4111-1111-1111-1111 phone 0912345678"
        let res = PrivacyFirewall.redactSensitiveText(sample)
        XCTAssertEqual(res.redactedCount, 4)
        XCTAssertTrue(res.redactedText.contains("[REDACTED_SECRET_#1]"))
        XCTAssertTrue(res.redactedText.contains("API_SECRET=[REDACTED_ENV_#2]"))
        XCTAssertTrue(res.redactedText.contains("[REDACTED_CARD_#1]"))
        XCTAssertTrue(res.redactedText.contains("[REDACTED_PHONE_#1]"))
    }

    func testInt8Vector260ByteLayoutAndRRF() {
        let v1 = Int8VectorEngine.computeLocalHashEmbedding("swift webkit content blocker privacy")
        let v2 = Int8VectorEngine.computeLocalHashEmbedding("webkit privacy content blocker swift")
        let v3 = Int8VectorEngine.computeLocalHashEmbedding("pho bo viet nam recipe")

        let b1 = Int8VectorEngine.quantizeToInt8Blob(v1)
        let b2 = Int8VectorEngine.quantizeToInt8Blob(v2)
        let b3 = Int8VectorEngine.quantizeToInt8Blob(v3)

        XCTAssertEqual(b1.count, 260)
        XCTAssertGreaterThan(
            Int8VectorEngine.cosineSimilarityInt8(b1, b2),
            Int8VectorEngine.cosineSimilarityInt8(b1, b3)
        )
        XCTAssertGreaterThan(Int8VectorEngine.hybridRrfScore(bm25Rank: 1, vectorRank: 1, recencyRank: 1), 0.015)
    }

    func testHybridLogicalClockAndMobileShell() throws {
        let iphone = HybridLogicalClock(deviceId: "iphone-16", initialWallMs: 1_700_000_000_000)
        let desktopHlc = "000018b824d8:0002:abcd1234"
        let merged = iphone.receive(remoteHlc: desktopHlc, physicalNowMs: 1_700_000_000_500)
        XCTAssertTrue(merged > desktopHlc)

        var shell = MobileThumbShellState()
        shell.handleWebScroll(deltaY: 40)
        XCTAssertTrue(shell.isCompactScrollPill)
        shell.openCopilot(snap: .half55)
        XCTAssertEqual(shell.copilotSnap?.heightFraction, 0.55)
        shell.openGlance(url: "https://shop.example/item?utm_source=fb&id=9")
        XCTAssertEqual(shell.glanceUrl, "https://shop.example/item?id=9")

        let json = ContentBlockerCompiler.compileWKContentRuleListJson(blockedHosts: ["doubleclick.net", "admicro.vn"])
        let data = try XCTUnwrap(json.data(using: .utf8))
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [[String: Any]])
        XCTAssertEqual(parsed.count, 2)
        let firstTrigger = parsed.first?["trigger"] as? [String: String]
        XCTAssertTrue(firstTrigger?["url-filter"]?.contains("doubleclick\\.net") == true)
    }
}
