import Foundation

public enum Int8VectorEngine {
    public static let dims = 256
    public static let blobByteCount = 4 + dims

    private static func hashToken(_ token: String, weight: Float, into vec: inout [Float]) {
        var h: UInt32 = 2166136261
        var signH: UInt32 = 0x811c9dc5
        for scalar in token.unicodeScalars {
            h = (h ^ scalar.value) &* 16777619
            signH = (signH ^ (scalar.value &* 31)) &* 16777619
        }
        let bucket = Int(h % UInt32(dims))
        let sign: Float = (signH & 1) == 0 ? 1.0 : -1.0
        vec[bucket] += sign * weight
    }

    public static func computeLocalHashEmbedding(_ text: String) -> [Float] {
        var vec = [Float](repeating: 0, count: dims)
        let normalized = text.precomposedStringWithCanonicalMapping.lowercased()
        let words = normalized
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { $0.count >= 2 }

        for word in words {
            hashToken(word, weight: 1.5, into: &vec)
            let chars = Array(word)
            if chars.count >= 3 {
                for idx in 0...(chars.count - 3) {
                    let tri = String(chars[idx..<(idx + 3)])
                    hashToken(tri, weight: 0.7, into: &vec)
                }
            }
        }

        let normSq = vec.reduce(Float(0)) { $0 + $1 * $1 }
        let norm = sqrt(normSq)
        if norm > 0 {
            for i in 0..<dims {
                vec[i] /= norm
            }
        }
        return vec
    }

    /// 260-byte fixed payload: [0..3] float32 LE scale, [4..259] Int8[256]
    public static func quantizeToInt8Blob(_ vec: [Float]) -> Data {
        precondition(vec.count == dims, "Expected 256-dim vector")
        let maxAbs = vec.reduce(Float(0)) { max($0, abs($1)) }
        let scale: Float = maxAbs > 0 ? (maxAbs / 127.0) : 1.0

        var data = Data(capacity: blobByteCount)
        var littleScale = scale.bitPattern.littleEndian
        withUnsafeBytes(of: &littleScale) { data.append(contentsOf: $0) }

        for value in vec {
            let q = max(-127, min(127, Int32((value / scale).rounded())))
            data.append(UInt8(bitPattern: Int8(q)))
        }
        return data
    }

    public static func cosineSimilarityInt8(_ a: Data, _ b: Data) -> Double {
        guard a.count == blobByteCount, b.count == blobByteCount else { return 0 }
        var dot: Int32 = 0
        var normA: Int32 = 0
        var normB: Int32 = 0
        for i in 4..<blobByteCount {
            let va = Int32(Int8(bitPattern: a[i]))
            let vb = Int32(Int8(bitPattern: b[i]))
            dot += va * vb
            normA += va * va
            normB += vb * vb
        }
        if normA == 0 || normB == 0 { return 0 }
        return Double(dot) / sqrt(Double(normA) * Double(normB))
    }

    public static func hybridRrfScore(bm25Rank: Int, vectorRank: Int, recencyRank: Int) -> Double {
        let k = 60.0
        return (0.45 / (k + Double(bm25Rank))) +
               (0.45 / (k + Double(vectorRank))) +
               (0.10 / (k + Double(recencyRank)))
    }
}

public final class HybridLogicalClock: @unchecked Sendable {
    private var wallMs: UInt64
    private var counter: UInt16 = 0
    public let deviceHash: String

    public init(deviceId: String, initialWallMs: UInt64 = UInt64(Date().timeIntervalSince1970 * 1000)) {
        self.wallMs = initialWallMs
        var hash: UInt32 = 2166136261
        for byte in deviceId.utf8 {
            hash = (hash ^ UInt32(byte)) &* 16777619
        }
        self.deviceHash = String(format: "%08x", hash)
    }

    private func bumpCounter() {
        if counter == UInt16.max {
            wallMs &+= 1
            counter = 0
        } else {
            counter &+= 1
        }
    }

    public func tick(physicalNowMs: UInt64) -> String {
        if physicalNowMs > wallMs {
            wallMs = physicalNowMs
            counter = 0
        } else {
            bumpCounter()
        }
        return format()
    }

    public func receive(remoteHlc: String, physicalNowMs: UInt64) -> String {
        let parts = remoteHlc.split(separator: ":")
        let remoteWall = parts.count > 0 ? (UInt64(parts[0], radix: 16) ?? 0) : 0
        let remoteCounter = parts.count > 1 ? (UInt16(parts[1], radix: 16) ?? 0) : 0

        let maxWall = max(wallMs, max(remoteWall, physicalNowMs))
        if maxWall == wallMs && maxWall == remoteWall {
            let maxC = max(counter, remoteCounter)
            if maxC == UInt16.max {
                wallMs = maxWall &+ 1
                counter = 0
            } else {
                wallMs = maxWall
                counter = maxC &+ 1
            }
        } else if maxWall == wallMs {
            bumpCounter()
        } else if maxWall == remoteWall {
            if remoteCounter == UInt16.max {
                wallMs = maxWall &+ 1
                counter = 0
            } else {
                wallMs = maxWall
                counter = remoteCounter &+ 1
            }
        } else {
            wallMs = maxWall
            counter = 0
        }
        return format()
    }

    private func format() -> String {
        String(format: "%012llx:%04x:%@", wallMs, counter, deviceHash)
    }
}
