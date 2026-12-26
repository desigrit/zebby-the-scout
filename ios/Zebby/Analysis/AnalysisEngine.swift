import Foundation

enum AnalysisProvider: String, CaseIterable {
    case offline, openai, anthropic, ollama

    var title: String {
        switch self {
        case .offline: "On-device keywords"
        case .openai: "OpenAI"
        case .anthropic: "Anthropic"
        case .ollama: "Ollama"
        }
    }

    var models: [AnalysisModel] { AnalysisModel.catalog.filter { $0.provider == rawValue } }
    var model: AnalysisModel? {
        let saved = UserDefaults.standard.string(forKey: "analysis.\(rawValue).model")
        return models.first { $0.id == saved } ?? models.first(where: \.preferred)
    }
}

struct AnalysisModel: Identifiable, Decodable {
    let id, name, provider, defaultValue: String
    let values: [String]
    let preferred: Bool

    var effort: String {
        guard let value = UserDefaults.standard.string(forKey: "analysis.thinking.\(id)"),
              values.contains(value) else { return defaultValue }
        return value
    }

    static let catalog: [AnalysisModel] = {
        struct Catalog: Decodable { let models: [AnalysisModel] }
        guard let data = AnalysisEngine.contracts,
              let catalog = try? JSONDecoder().decode(Catalog.self, from: data) else { return [] }
        return catalog.models
    }()
}

private final class AnalysisSession: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        // Never forward a key or private resume to a different endpoint.
        completionHandler(nil)
    }
}

enum AnalysisEngine {
    private typealias JSON = [String: Any]
    static let contracts: Data? = Bundle.main.url(forResource: "AnalysisContracts", withExtension: "json")
        .flatMap { try? Data(contentsOf: $0) }

    static var provider: AnalysisProvider {
        AnalysisProvider(rawValue: UserDefaults.standard.string(forKey: "analysis.provider") ?? "") ?? .offline
    }

    static var providerName: String { provider.title }
    static var autoMatch: Bool { UserDefaults.standard.bool(forKey: "analysis.autoMatch") }

    static func analyze(job: String, resume: String, summary: String = "", plan: Bool = true) async throws -> AnalysisResult {
        try Task.checkCancellation()
        guard !job.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !resume.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw AnalysisProblem("Add a job description and a readable resume to analyze this role.")
        }
        guard resume.count <= 60_000, job.count <= 100_000, summary.count <= 16_000 else {
            throw AnalysisProblem("Shorten the job description or resume to fit this analysis.")
        }

        let selected = provider
        if selected == .offline {
            return try KeywordMatch.compare(job: job, resume: resume)
        }
        let kind = plan ? "plan" : "match"
        guard let contracts,
              let catalog = try JSONSerialization.jsonObject(with: contracts) as? JSON,
              let spec = catalog[kind] as? JSON,
              let instructions = spec["instructions"] as? String,
              let schema = spec[selected == .anthropic ? "anthropic" : "schema"] as? JSON,
              let limits = spec["limits"] as? [String: Int] else {
            throw AnalysisProblem("Zebby could not load the analysis instructions.")
        }
        var inputs = ["job": job, "resume": resume]
        if plan { inputs["currentOverview"] = summary }
        let input = String(decoding: try JSONEncoder().encode(inputs), as: UTF8.self)
        let text = try await requestJSON(selected: selected, kind: kind, input: input,
                                         instructions: instructions, schema: schema, limits: limits)
        return try AnalysisResult.parse(text, plan: plan)
    }

    static func requestJSON(selected: AnalysisProvider, kind: String, input: String,
                            instructions: String, schema: [String: Any], limits: [String: Int]) async throws -> String {
        try Task.checkCancellation()
        guard selected != .offline else { throw AnalysisProblem("Choose a model in Settings.") }
        let request: URLRequest
        if selected == .ollama {
            let options = UserDefaults.standard
            let server = options.string(forKey: "analysis.server") ?? ""
            let name = (options.string(forKey: "analysis.ollama.model") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty else { throw AnalysisProblem("Enter your Ollama model in Settings.") }
            let body: JSON = [
                "model": name, "stream": false, "format": schema, "options": ["temperature": 0],
                "messages": [["role": "system", "content": instructions], ["role": "user", "content": input]]
            ]
            request = try makeRequest(url: ollamaURL(server), body: body, headers: [:])
        } else {
            guard let model = selected.model, let limit = limits[model.effort] else {
                throw AnalysisProblem("Choose a model in Settings.")
            }
            guard let key = try AnalysisKeychain.read(selected) else {
                throw AnalysisProblem("Save your \(selected.title) key in Settings.")
            }
            if selected == .openai {
                let format: JSON = ["type": "json_schema", "name": "zebby_\(kind)", "strict": true, "schema": schema]
                let body: JSON = [
                    "model": model.id, "store": false, "max_output_tokens": limit,
                    "reasoning": ["effort": model.effort == "off" ? "none" : model.effort],
                    "instructions": instructions, "input": input, "text": ["format": format]
                ]
                request = try makeRequest(url: URL(string: "https://api.openai.com/v1/responses")!,
                                          body: body, headers: ["Authorization": "Bearer \(key)"])
            } else {
                var format: JSON = ["format": ["type": "json_schema", "schema": schema]]
                var thinking: JSON = ["type": "adaptive"]
                if model.id == "claude-haiku-4-5-20251001" {
                    thinking = model.effort == "on" ? ["type": "enabled", "budget_tokens": 4096] : ["type": "disabled"]
                } else {
                    format["effort"] = model.effort
                }
                let body: JSON = [
                    "model": model.id, "max_tokens": limit, "system": instructions,
                    "messages": [["role": "user", "content": input]],
                    "thinking": thinking, "output_config": format
                ]
                request = try makeRequest(url: URL(string: "https://api.anthropic.com/v1/messages")!,
                                          body: body, headers: ["x-api-key": key, "anthropic-version": "2023-06-01"])
            }
        }
        let session = URLSession(configuration: .ephemeral, delegate: AnalysisSession(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (data, response) = try await session.data(for: request)
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            let reason = switch code {
            case 401, 403: "Check your credentials and model access in Settings."
            case 429: "Check your usage limits or try again later."
            default: "Check the model and connection in Settings."
            }
            throw AnalysisProblem("\(selected.title) could not finish the analysis (\(code)). \(reason)")
        }
        return try decode(data, provider: selected)
    }

    private static func makeRequest(url: URL, body: JSON, headers: [String: String]) throws -> URLRequest {
        var request = URLRequest(url: url, timeoutInterval: 480)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        for (header, value) in headers { request.setValue(value, forHTTPHeaderField: header) }
        return request
    }

    static func ollamaURL(_ server: String) throws -> URL {
        let text = server.trimmingCharacters(in: .whitespacesAndNewlines)
        let problem = AnalysisProblem("Enter a secure Ollama URL or a local network address.")
        guard var parts = URLComponents(string: text), let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              let scheme = parts.scheme?.lowercased() else { throw problem }
        if scheme == "http" {
            let bytes = host.split(separator: ".", omittingEmptySubsequences: false).compactMap { UInt8($0) }
            let lan = bytes.count == 4 && bytes.map(String.init).joined(separator: ".") == host
                && (bytes[0] == 10 || (bytes[0] == 192 && bytes[1] == 168)
                    || (bytes[0] == 172 && (16...31).contains(bytes[1])))
            guard lan || host.lowercased().hasSuffix(".local") else { throw problem }
        } else if scheme != "https" { throw problem }
        parts.path = parts.path.replacingOccurrences(of: #"(/api(/(tags|chat))?)?/*$"#, with: "", options: .regularExpression)
        guard let url = parts.url else { throw problem }
        return url.appending(path: "api/chat")
    }

    static func ollamaModels(_ server: String) async throws -> [String] {
        struct ModelList: Decodable {
            struct Entry: Decodable { let name: String }
            let models: [Entry]
        }
        let url = try ollamaURL(server).deletingLastPathComponent().appending(path: "tags")
        let session = URLSession(configuration: .ephemeral, delegate: AnalysisSession(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let request = URLRequest(url: url, timeoutInterval: 15)
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              data.count < 2_000_000, let list = try? JSONDecoder().decode(ModelList.self, from: data) else {
            throw AnalysisProblem("Check the Ollama address and connection.")
        }
        let names = Set(list.models.map(\.name).filter { !$0.isEmpty && $0.count <= 256 })
        guard !names.isEmpty else { throw AnalysisProblem("Install a model on your Ollama server first.") }
        return names.sorted()
    }

    static func decode(_ data: Data, provider: AnalysisProvider) throws -> String {
        guard data.count < 4_000_000,
              let object = try? JSONSerialization.jsonObject(with: data) as? JSON else { throw AnalysisProblem.invalid }
        let text: String
        switch provider {
        case .openai:
            guard object["status"] as? String == "completed", let output = object["output"] as? [JSON] else {
                throw AnalysisProblem.invalid
            }
            text = output.flatMap { $0["content"] as? [JSON] ?? [] }
                .filter { $0["type"] as? String == "output_text" }.compactMap { $0["text"] as? String }.joined()
        case .anthropic:
            guard object["stop_reason"] as? String == "end_turn", let content = object["content"] as? [JSON] else {
                throw AnalysisProblem.invalid
            }
            text = content.filter { $0["type"] as? String == "text" }.compactMap { $0["text"] as? String }.joined()
        case .ollama:
            guard object["done"] as? Bool == true, object["done_reason"] as? String != "length",
                  let message = object["message"] as? JSON, let content = message["content"] as? String else {
                throw AnalysisProblem.invalid
            }
            text = content
        case .offline: throw AnalysisProblem.invalid
        }
        guard text.utf8.count < 200_000 else { throw AnalysisProblem.invalid }
        return text
    }
}
