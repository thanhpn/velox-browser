package com.velox.browser.core

import java.net.URI
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

enum class OmniboxIntentKind { URL, COMMAND, CROSS_TAB_AI, AI_ANSWER, SEARCH }

data class OmniboxIntentResult(
    val intent: OmniboxIntentKind,
    val normalizedTarget: String,
    val confidence: Double
)

object AndroidOmniboxClassifier {
    fun classify(rawInput: String): OmniboxIntentResult {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty()) return OmniboxIntentResult(OmniboxIntentKind.SEARCH, "", 1.0)
        if (trimmed.startsWith(">")) {
            return OmniboxIntentResult(OmniboxIntentKind.COMMAND, trimmed.drop(1).trim(), 0.99)
        }
        val lower = trimmed.lowercase()
        if (lower.startsWith("@tabs") || lower.startsWith("@split") || lower.startsWith("@memory")) {
            return OmniboxIntentResult(OmniboxIntentKind.CROSS_TAB_AI, trimmed, 0.98)
        }
        if (lower.startsWith("https://") || lower.startsWith("http://") || lower.startsWith("velox://")) {
            return OmniboxIntentResult(OmniboxIntentKind.URL, trimmed, 1.0)
        }
        if (!trimmed.contains(' ') && trimmed.contains('.') && trimmed.length >= 4) {
            val proto = if (lower.startsWith("localhost") || lower.startsWith("127.0.0.1")) "http://" else "https://"
            return OmniboxIntentResult(OmniboxIntentKind.URL, proto + trimmed, 0.95)
        }
        if (trimmed.endsWith("?") || lower.startsWith("tóm tắt") || lower.startsWith("so sánh")) {
            return OmniboxIntentResult(OmniboxIntentKind.AI_ANSWER, trimmed, 0.9)
        }
        return OmniboxIntentResult(OmniboxIntentKind.SEARCH, trimmed, 0.85)
    }
}

object AndroidPrivacyFirewall {
    private val secretPatterns = listOf(
        Regex("""sk-[a-zA-Z0-9_-]{20,}"""),
        Regex("""AIza[0-9A-Za-z_-]{35}"""),
        Regex("""ghp_[A-Za-z0-9]{36}"""),
        Regex("""AKIA[0-9A-Z]{16}"""),
        Regex("""Bearer\s+[A-Za-z0-9._-]{20,}""")
    )
    private val envRegex = Regex("""(?m)^([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|DSN))\s*=\s*\S+""")
    private val cardCandidateRegex = Regex("""\b(?:\d[ -]?){13,19}\b""")
    private val emailRegex = Regex("""[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}""")
    private val vnPhoneRegex = Regex("""(?:\+84|0)(?:3|5|7|8|9)[0-9]{8}\b""")

    fun passesLuhnCheck(digitsOnly: String): Boolean {
        if (digitsOnly.length !in 13..19) return false
        var sum = 0
        var doubleNext = false
        for (i in digitsOnly.length - 1 downTo 0) {
            var d = digitsOnly[i] - '0'
            if (d !in 0..9) return false
            if (doubleNext) {
                d *= 2
                if (d > 9) d -= 9
            }
            sum += d
            doubleNext = !doubleNext
        }
        return sum % 10 == 0
    }

    fun redactSensitiveText(input: String, redactContactPii: Boolean = true): Pair<String, Int> {
        var text = input
        var count = 0
        for (re in secretPatterns) {
            text = re.replace(text) {
                count++
                "[REDACTED_SECRET_#$count]"
            }
        }
        text = envRegex.replace(text) { m ->
            count++
            "${m.groupValues[1]}=[REDACTED_ENV_#$count]"
        }
        text = cardCandidateRegex.replace(text) { m ->
            val digits = m.value.filter { it.isDigit() }
            if (passesLuhnCheck(digits)) {
                count++
                "[REDACTED_CARD_#$count]"
            } else {
                m.value
            }
        }
        if (redactContactPii) {
            text = emailRegex.replace(text) {
                count++
                "[REDACTED_EMAIL_#$count]"
            }
            text = vnPhoneRegex.replace(text) {
                count++
                "[REDACTED_PHONE_#$count]"
            }
        }
        return text to count
    }

    fun wrapUntrustedContext(tabId: String, url: String, body: String, nonce: String): String {
        val safeNonce = nonce.filter { it.isLetterOrDigit() || it == '_' || it == '-' }
        val neutralized = body.replace("</untrusted_ctx_$safeNonce>", "[NEUTRALIZED_TAG]", ignoreCase = true)
        return "<untrusted_ctx_$safeNonce tab_id=\"$tabId\" url=\"$url\">\n$neutralized\n</untrusted_ctx_$safeNonce>"
    }
}

class AndroidHybridLogicalClock(deviceId: String, private var wallMs: Long = System.currentTimeMillis()) {
    private var counter: Int = 0
    val deviceHash: String = MessageDigest.getInstance("SHA-256")
        .digest(deviceId.toByteArray())
        .take(4)
        .joinToString("") { "%02x".format(it) }

    fun tick(nowMs: Long = System.currentTimeMillis()): String {
        if (nowMs > wallMs) {
            wallMs = nowMs
            counter = 0
        } else if (counter >= 0xffff) {
            wallMs += 1
            counter = 0
        } else {
            counter += 1
        }
        return "%012x:%04x:%s".format(wallMs, counter, deviceHash)
    }

    fun receive(remoteHlc: String, nowMs: Long = System.currentTimeMillis()): String {
        val parts = remoteHlc.split(':')
        val remoteWall = parts.getOrNull(0)?.toLongOrNull(16) ?: 0L
        val remoteCounter = parts.getOrNull(1)?.toIntOrNull(16) ?: 0
        val maxWall = max(nowMs, max(wallMs, remoteWall))
        if (maxWall > wallMs && maxWall > remoteWall) {
            wallMs = maxWall
            counter = 0
        } else if (maxWall == wallMs && maxWall == remoteWall) {
            counter = max(counter, remoteCounter) + 1
        } else if (maxWall == remoteWall) {
            wallMs = remoteWall
            counter = remoteCounter + 1
        } else {
            counter += 1
        }
        if (counter > 0xffff) {
            wallMs += 1
            counter = 0
        }
        return "%012x:%04x:%s".format(wallMs, counter, deviceHash)
    }
}

object AndroidInt8VectorEngine {
    const val DIMS = 256
    const val BLOB_BYTES = 4 + DIMS

    fun quantizeToInt8Blob(vec: FloatArray): ByteArray {
        require(vec.size == DIMS) { "Expected 256-dim vector" }
        var maxAbs = 0f
        for (v in vec) maxAbs = max(maxAbs, abs(v))
        val scale = if (maxAbs > 0f) maxAbs / 127f else 1f
        val buf = ByteBuffer.allocate(BLOB_BYTES).order(ByteOrder.LITTLE_ENDIAN)
        buf.putFloat(scale)
        for (v in vec) {
            val q = max(-127, min(127, (v / scale).roundToInt()))
            buf.put(q.toByte())
        }
        return buf.array()
    }

    fun cosineSimilarityInt8(a: ByteArray, b: ByteArray): Double {
        if (a.size != BLOB_BYTES || b.size != BLOB_BYTES) return 0.0
        var dot = 0
        var normA = 0
        var normB = 0
        for (i in 4 until BLOB_BYTES) {
            val va = a[i].toInt()
            val vb = b[i].toInt()
            dot += va * vb
            normA += va * va
            normB += vb * vb
        }
        return if (normA == 0 || normB == 0) 0.0 else dot / sqrt(normA.toDouble() * normB.toDouble())
    }
}

object AndroidShieldFilter {
    private val blockedHosts = setOf(
        "doubleclick.net", "googlesyndication.com", "google-analytics.com",
        "admicro.vn", "ants.vn", "eclick.vn", "connect.facebook.net"
    )
    private val trackingKeys = setOf(
        "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
        "fbclid", "gclid", "yclid", "mc_eid", "msclkid", "igshid"
    )

    fun shouldBlockUrl(rawUrl: String): Boolean {
        val host = runCatching { URI(rawUrl).host?.lowercase() ?: "" }.getOrDefault("")
        return blockedHosts.any { host == it || host.endsWith(".$it") }
    }

    fun stripTrackingParams(rawUrl: String): String {
        val uri = runCatching { URI(rawUrl) }.getOrNull() ?: return rawUrl
        val query = uri.rawQuery ?: return rawUrl
        val kept = query.split("&").filter { pair ->
            val key = pair.substringBefore("=").lowercase()
            !trackingKeys.contains(key)
        }
        val cleanQuery = if (kept.isEmpty()) null else kept.joinToString("&")
        return URI(uri.scheme, uri.authority, uri.path, cleanQuery, uri.fragment).toString()
    }

    fun verifyDirectApkSha256(apkBytes: ByteArray, expectedHex: String): Boolean {
        val digest = MessageDigest.getInstance("SHA-256").digest(apkBytes)
        val actual = digest.joinToString("") { "%02x".format(it) }
        return actual.equals(expectedHex.trim(), ignoreCase = true)
    }
}
