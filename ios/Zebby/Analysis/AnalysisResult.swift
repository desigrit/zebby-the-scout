import Foundation

struct AnalysisProblem: LocalizedError {
    var errorDescription: String?
    init(_ text: String) { errorDescription = text }
    static let invalid = AnalysisProblem("The model returned an incomplete result. Try another model or thinking level.")
}

struct AnalysisItem: Codable, Equatable {
    var text: String
    var importance: Int
}

struct AnalysisResult {
    let score: Int
    let explanation: String
    let keywords: [AnalysisItem]
    let themes: [AnalysisItem]
    let overview: String
    let overviewRationale: String

    private struct Response: Decodable {
        let score: Int
        let explanation: String
        let keywords, themes: [AnalysisItem]?
        let overview, overviewRationale: String?
    }

    static func parse(_ text: String, plan: Bool) throws -> Self {
        guard text.utf8.count < 200_000,
              let result = try? JSONDecoder().decode(Response.self, from: Data(text.utf8)),
              (0...100).contains(result.score) else { throw AnalysisProblem.invalid }
        func clean(_ value: String?, max: Int) throws -> String {
            guard let content = value?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !content.isEmpty, content.count <= max else { throw AnalysisProblem.invalid }
            return content.replacingOccurrences(of: "\u{2014}", with: "-")
        }
        func items(_ rows: [AnalysisItem]?, count: ClosedRange<Int>, max: Int) throws -> [AnalysisItem] {
            guard let rows, count.contains(rows.count) else { throw AnalysisProblem.invalid }
            return try rows.map {
                guard (0...100).contains($0.importance) else { throw AnalysisProblem.invalid }
                return AnalysisItem(text: try clean($0.text, max: max), importance: $0.importance)
            }
        }
        return try Self(
            score: result.score,
            explanation: clean(result.explanation, max: 8_000),
            keywords: plan ? items(result.keywords, count: 6...20, max: 200) : [],
            themes: plan ? items(result.themes, count: 5...6, max: 1_000) : [],
            overview: plan ? clean(result.overview, max: 16_000) : "",
            overviewRationale: plan ? clean(result.overviewRationale, max: 8_000) : ""
        )
    }
}

enum KeywordMatch {
    // Keep a stable order for tied counts so repeated runs produce the same score.
    private static let noise = Set("""
        about above across after also along among and any are available based been being benefits both build can
        candidate candidates company day days each equal experience first for from full great has have help high
        how into join job just like looking make more must need new offer offers one opportunity other our out
        part please position preferred provide range required requirements responsibilities role salary skills
        some such support team teams than that the their them these they this those through time use using want
        well what when where which who will with within work working would years you your
        """.split(whereSeparator: \.isWhitespace).map(String.init))

    private static func tokens(_ value: String) -> [String] {
        value.split { !$0.isLetter && !$0.isNumber && $0 != "+" && $0 != "#" && $0 != "." }
            .map { $0.trimmingCharacters(in: CharacterSet(charactersIn: ".")) }
            .filter { text in
                let normalized = text.lowercased()
                return (text.count >= 3 || ["ai", "ml", "ux", "ui", "go", "c#", "pm", "qa"].contains(normalized))
                    && text.count <= 50 && text.contains(where: \.isLetter) && !noise.contains(normalized)
            }
    }

    static func compare(job: String, resume: String) throws -> AnalysisResult {
        var counts = [String: Int]()
        var order = [String]()
        for word in tokens(job) {
            let key = word.lowercased()
            if counts[key] == nil { order.append(word) }
            counts[key, default: 0] += 1
        }
        guard !order.isEmpty, let highest = counts.values.max() else {
            throw AnalysisProblem("Add more details from the job posting to compare keywords.")
        }
        let ranked = order.sorted { counts[$0.lowercased(), default: 0] > counts[$1.lowercased(), default: 0] }.prefix(20)
        let evidence = Set(tokens(resume).map { $0.lowercased() })
        let missing = ranked.filter { !evidence.contains($0.lowercased()) }
        let hits = ranked.count - missing.count
        var detail = "On-device keyword overlap. Your resume contains \(hits) of \(ranked.count) frequent terms in the posting."
        if !missing.isEmpty {
            detail += " Missing terms include \(missing.prefix(4).joined(separator: ", "))."
        }
        detail += " Percentages next to terms show frequency relative to the most repeated term."
        return AnalysisResult(
            score: Int((100 * Double(hits) / Double(ranked.count)).rounded()),
            explanation: detail,
            keywords: ranked.map { AnalysisItem(text: $0, importance: 100 * counts[$0.lowercased(), default: 0] / highest) },
            themes: [], overview: "", overviewRationale: ""
        )
    }
}
