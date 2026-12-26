import XCTest
@testable import Zebby

final class AnalysisTests: XCTestCase {
    func testContractsShipWithBothProviders() throws {
        XCTAssertNotNil(Bundle.main.url(forResource: "iOS-third-party", withExtension: "txt"))
        for provider: AnalysisProvider in [.openai, .anthropic] {
            let model = try XCTUnwrap(provider.model)
            XCTAssertTrue(model.values.contains(model.defaultValue))
            XCTAssertEqual(provider.models.filter(\.preferred).count, 1)
        }
        let data = try XCTUnwrap(AnalysisEngine.contracts)
        let contracts = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        for kind in ["plan", "match"] {
            let spec = try XCTUnwrap(contracts[kind] as? [String: Any])
            let limits = try XCTUnwrap(spec["limits"] as? [String: Int])
            XCTAssertNotNil(spec["anthropic"])
            XCTAssertNotNil(spec["schema"])
            for model in AnalysisModel.catalog {
                for level in model.values { XCTAssertGreaterThan(limits[level] ?? 0, 0) }
            }
        }
    }

    func testKeywordCoverageUsesWholeTermsAndStableOrder() throws {
        let result = try KeywordMatch.compare(job: "Swift, SQL. Swift Python C++", resume: "SwiftUI SQL C++")
        XCTAssertEqual(result.score, 50)
        XCTAssertEqual(result.keywords.map(\.text), ["Swift", "SQL", "Python", "C++"])
        XCTAssertEqual(result.keywords.map(\.importance), [100, 50, 50, 50])
        XCTAssertTrue(result.explanation.contains("On-device"))
        XCTAssertTrue(result.overview.isEmpty)
        XCTAssertThrowsError(try KeywordMatch.compare(job: "the and of", resume: "Swift"))
    }

    func testResponsesRejectTruncationAndInvalidScores() throws {
        let text = #"{"score":70,"explanation":"Strong Swift experience."}"#
        let openai: [String: Any] = ["status": "completed", "output": [["content": [["type": "output_text", "text": text]]]]]
        let anthropic: [String: Any] = ["stop_reason": "end_turn", "content": [["type": "text", "text": text]]]
        let ollama: [String: Any] = ["done": true, "message": ["content": text]]
        let examples: [(AnalysisProvider, [String: Any])] = [(.openai, openai), (.anthropic, anthropic), (.ollama, ollama)]
        for (provider, body) in examples {
            let bytes = try JSONSerialization.data(withJSONObject: body)
            let output = try AnalysisEngine.decode(bytes, provider: provider)
            XCTAssertEqual(try AnalysisResult.parse(output, plan: false).score, 70)
            XCTAssertThrowsError(try AnalysisResult.parse(output, plan: true))
            XCTAssertThrowsError(try AnalysisEngine.decode(Data("{}".utf8), provider: provider))
        }
        for number in ["true", "-1", "101", "70.1", "\"70\""] {
            XCTAssertThrowsError(try AnalysisResult.parse(text.replacingOccurrences(of: "70", with: number), plan: false))
        }
    }

    func testPlanRejectsInvalidImportanceAndMissingEvidence() throws {
        func response(importance: Int, explanation: String) throws -> String {
            let item: [String: Any] = ["text": "Product discovery", "importance": importance]
            let body: [String: Any] = [
                "score": 85, "explanation": explanation, "keywords": Array(repeating: item, count: 6),
                "themes": Array(repeating: item, count: 5), "overview": "Led discovery.",
                "overviewRationale": "Highlights research experience."
            ]
            return String(decoding: try JSONSerialization.data(withJSONObject: body), as: UTF8.self)
        }
        let valid = try AnalysisResult.parse(response(importance: 96, explanation: "Strong research."), plan: true)
        XCTAssertEqual(valid.themes.count, 5)
        XCTAssertEqual(valid.keywords.first?.importance, 96)
        XCTAssertThrowsError(try AnalysisResult.parse(response(importance: 101, explanation: "Research."), plan: true))
        XCTAssertThrowsError(try AnalysisResult.parse(response(importance: 60, explanation: "   "), plan: true))
    }

    func testOllamaAddressValidation() throws {
        XCTAssertEqual(try AnalysisEngine.ollamaURL("http://192.168.10.1:11434/api/chat/").absoluteString, "http://192.168.10.1:11434/api/chat")
        XCTAssertEqual(try AnalysisEngine.ollamaURL("https://server.example/ai").path, "/ai/api/chat")
        for address in ["http://unsafe.example", "http://10.0.0.1.evil", "https://api:key@test.example", "ftp://10.0.0.1", "https://test.example?token=a"] {
            XCTAssertThrowsError(try AnalysisEngine.ollamaURL(address))
        }
    }

    func testExportAndReadBothFormats() async throws {
        let text = """
        Sam Reader
        sam@example.org
        Summary
        My original
        summary.
        Experience
        Product & Engineering
        """
        let urls = try await ResumeDocument.export(resume: text, currentSummary: "My original summary.",
                                                   overview: "Team lead in R&D.", role: "iOS / Engineer")
        XCTAssertEqual(urls.map(\.pathExtension), ["docx", "pdf"])
        defer { for url in urls { try? FileManager.default.removeItem(at: url) } }
        for url in urls {
            let decoded = try await ResumeDocument.text(data: Data(contentsOf: url), name: url.lastPathComponent)
            XCTAssertTrue(decoded.contains("Team lead in R&D."))
            XCTAssertTrue(decoded.contains("Product & Engineering"))
            XCTAssertFalse(decoded.contains("original"))
        }
        XCTAssertThrowsError(try ResumeDocument.tailoredLines(resume: text, currentSummary: "Unknown", overview: "New"))
        XCTAssertThrowsError(try ResumeDocument.tailoredLines(resume: text, currentSummary: "", overview: "New"))
    }

    func testResumeReadingAndSummaryInsertion() async throws {
        let source = "Zoë Martín\nzoe@example.org\nExperience\nBuilt import tools"
        let bytes = try XCTUnwrap(source.data(using: .utf16))
        let text = try await ResumeDocument.text(data: bytes, name: "CV.TXT")
        XCTAssertEqual(text, source)
        let lines = try ResumeDocument.tailoredLines(resume: text, currentSummary: "", overview: "Software engineer.")
        XCTAssertEqual(lines, ["Zoë Martín", "zoe@example.org", "Summary", "Software engineer.", "Experience", "Built import tools"])
        for name in ["CV.docx", "CV.txt", "CV.rtf"] {
            do {
                _ = try await ResumeDocument.text(data: Data([0, 0, 0]), name: name)
                XCTFail("Read an invalid resume")
            } catch { }
        }
    }
}
