import Foundation
import SwiftSoup

enum ListingError: LocalizedError {
    case invalidLink, unavailable, tooLarge, incomplete, changedJob, board, rules

    var errorDescription: String? {
        switch self {
        case .invalidLink: "Enter a public HTTPS link."
        case .unavailable: "The site didn’t return the page. Open it in Safari or try again later."
        case .tooLarge: "This page is too large to read."
        case .incomplete: "The full listing wasn’t available. Paste the job description below."
        case .changedJob: "LinkedIn opened a different job. Paste the original description below."
        case .board: "Couldn’t verify the full list. Try the company’s public job board."
        case .rules: "Choose a model in Settings to apply tracking instructions."
        }
    }
}

/// Fetch only public job pages. Never share browser cookies or follow a redirect to another scheme.
struct CareersPage {
    let url: URL
    let data: Data

    static func publicURL(_ text: String) -> URL? {
        let address = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: address), url.scheme?.lowercased() == "https",
              url.user == nil, url.password == nil, (url.port ?? 443) == 443,
              let host = url.host?.lowercased(),
              host.range(of: #"^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$"#, options: .regularExpression) != nil,
              let suffix = host.split(separator: ".").last,
              !["localhost","local","internal","test","invalid","onion","lan","home","arpa"].contains(String(suffix))
        else { return nil }
        return url
    }

    private final class Redirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                        completionHandler: @escaping (URLRequest?) -> Void) {
            let allowed = CareersPage.publicURL(request.url?.absoluteString ?? "") != nil
            completionHandler(allowed ? request : nil)
        }
    }

    static func fetch(_ address: String, limit: Int = 5_242_880) async throws -> CareersPage {
        try Task.checkCancellation()
        guard let url = publicURL(address) else { throw ListingError.invalidLink }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForResource = 30
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        let session = URLSession(configuration: configuration, delegate: Redirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (stream, response) = try await session.bytes(from: url)
        guard let response = response as? HTTPURLResponse, response.statusCode == 200,
              let destination = response.url else { throw ListingError.unavailable }
        guard response.expectedContentLength <= Int64(limit) else { throw ListingError.tooLarge }
        var data = Data()
        for try await byte in stream {
            guard data.count < limit else { throw ListingError.tooLarge }
            data.append(byte)
        }
        try Task.checkCancellation()
        return CareersPage(url: destination, data: data)
    }
}

enum ListingReader {
    typealias Object = [String: Any]

    static func read(_ link: String) async throws -> Job {
        guard let url = CareersPage.publicURL(link) else { throw ListingError.invalidLink }
        let parts = url.path.split(separator: "/")
        if ["boards.greenhouse.io", "job-boards.greenhouse.io"].contains(url.host?.lowercased() ?? ""),
           parts.count == 3, parts[1] == "jobs", parts[2].allSatisfy(\.isNumber),
           String(parts[0]).range(of: #"^[a-zA-Z0-9_-]+$"#, options: .regularExpression) != nil {
            let feed = "https://boards-api.greenhouse.io/v1/boards/\(parts[0])/jobs/\(parts[2])?content=true"
            let page = try await CareersPage.fetch(feed)
            guard let row = try JSONSerialization.jsonObject(with: page.data) as? Object else { throw ListingError.incomplete }
            var job = Job()
            job.url = url.absoluteString
            job.title = row["title"] as? String ?? ""
            job.company = row["company_name"] as? String ?? String(parts[0]).capitalized
            job.team = (row["departments"] as? [Object])?.first?["name"] as? String ?? ""
            if let name = (row["location"] as? Object)?["name"] as? String { job.locations = [name] }
            job.description = try plainText(row["content"] as? String ?? "")
            return try finish(job, linkedIn: false)
        }
        let page = try await CareersPage.fetch(link)
        return try parse(String(decoding: page.data, as: UTF8.self), original: url, destination: page.url)
    }

    /// Keep job paragraphs and bullets intact when converting rich text for the editor.
    static func plainText(_ html: String) throws -> String {
        let decoded = !html.contains("<") && html.contains("&lt;") ? try SwiftSoup.parse(html).text() : html
        let blocks = decoded
            .replacingOccurrences(of: #"(?i)<li(?:\s[^>]*)?>"#, with: "\u{E000}• ", options: .regularExpression)
            .replacingOccurrences(of: #"(?i)<(?:br\s*/?|/?(?:p|h[1-6]|div|section|ul|ol|li))\s*>"#,
                                  with: "\u{E000}", options: .regularExpression)
        let doc = try SwiftSoup.parse(blocks)
        try doc.select("script, style, button, form, noscript, iframe").remove()
        return try doc.text().components(separatedBy: "\u{E000}")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }.joined(separator: "\n")
    }

    static func jobNodes(in document: Document) throws -> [Object] {
        func visit(_ value: Any, depth: Int) -> [Object] {
            guard depth < 24 else { return [] }
            if let list = value as? [Any] { return list.flatMap { visit($0, depth: depth + 1) } }
            guard let row = value as? Object else { return [] }
            let kinds = row["@type"] as? [String] ?? [row["@type"] as? String ?? ""]
            if kinds.contains("JobPosting") { return [row] }
            return ["@graph", "mainEntity", "itemListElement", "item"].compactMap { row[$0] }
                .flatMap { visit($0, depth: depth + 1) }
        }
        var jobs: [Object] = []
        for script in try document.select("script[type]") {
            let mime = try script.attr("type").lowercased().components(separatedBy: ";").first
            guard mime == "application/ld+json" else { continue }
            let text = try script.html()
            if let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) {
                jobs.append(contentsOf: visit(json, depth: 0))
            }
        }
        return jobs
    }

    static func locations(_ record: Object) -> [String] {
        let entries = record["jobLocation"] as? [Object] ?? [record["jobLocation"] as? Object].compactMap { $0 }
        var places: [String] = []
        for entry in entries {
            let address = entry["address"] as? Object ?? entry
            let fields = ["addressLocality", "addressRegion", "addressCountry"].compactMap { key in
                address[key] as? String ?? (address[key] as? Object)?["name"] as? String
            }
            let name = fields.filter { !$0.isEmpty }.joined(separator: ", ")
            if !name.isEmpty, !places.contains(name) { places.append(name) }
        }
        if record["jobLocationType"] as? String == "TELECOMMUTE", !places.contains("Remote") { places.append("Remote") }
        return places
    }

    private static func isLinkedIn(_ url: URL) -> Bool {
        let host = url.host?.lowercased() ?? ""
        return host == "linkedin.com" || host.hasSuffix(".linkedin.com")
    }

    private static func linkedInID(_ url: URL) -> String? {
        guard isLinkedIn(url) else { return nil }
        if url.path.hasPrefix("/jobs/view/"),
           let number = url.lastPathComponent.split(separator: "-").last, number.allSatisfy(\.isNumber) {
            return String(number)
        }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: true)?.queryItems
        guard let id = query?.first(where: { $0.name == "currentJobId" })?.value,
              !id.isEmpty, id.allSatisfy(\.isNumber) else { return nil }
        return id
    }

    static func parse(_ html: String, original: URL, destination: URL) throws -> Job {
        let doc = try SwiftSoup.parse(html, destination.absoluteString)
        let structured = try jobNodes(in: doc)
        var job = Job()
        job.url = original.absoluteString
        if let row = structured.first {
            job.title = row["title"] as? String ?? ""
            job.company = (row["hiringOrganization"] as? Object)?["name"] as? String ?? ""
            job.locations = locations(row)
            job.description = try plainText(row["description"] as? String ?? "")
        }

        if let id = linkedInID(original) ?? linkedInID(destination) {
            let canonical = try doc.select("link[rel=canonical]").first()?.attr("href") ?? ""
            let canonicalURL = URL(string: canonical, relativeTo: destination)
            if [destination, canonicalURL].compactMap({ $0 }).compactMap(linkedInID).contains(where: { $0 != id }) {
                throw ListingError.changedJob
            }
            let card = try doc.select(".top-card-layout, .topcard").first() ?? doc
            if let title = try card.select("h1.top-card-layout__title, h1.topcard__title").first()?.text(), !title.isEmpty {
                job.title = title
            }
            let employer = ".topcard__org-name-link, .topcard__flavor-row .topcard__flavor:not(.topcard__flavor--bullet)"
            if let company = try card.select(employer).first()?.text(), !company.isEmpty { job.company = company }
            let place = ".topcard__flavor--bullet:not(.topcard__flavor--metadata)"
            if let city = try card.select(place).first()?.text(), !city.isEmpty { job.locations = [city] }
            let selector = ".description__text .show-more-less-html__markup, .jobs-description__content .jobs-box__html-content, #job-details"
            let body = try doc.select(selector).first() ?? doc.select(".description__text").first()
            if let body, let details = try? plainText(body.html()), details.count >= 80 { job.description = details }
            guard !job.title.isEmpty else { throw ListingError.incomplete }
            return try finish(job, linkedIn: true)
        }

        guard !isLinkedIn(original), !isLinkedIn(destination), structured.count <= 1 else { throw ListingError.incomplete }
        if job.description.count < 80 {
            try doc.select("nav, header, footer, aside, form, script, style").remove()
            let selector = "[class*=job-description], [id*=job-description]"
            guard let body = try doc.select(selector).first() ?? doc.select("article, main").first() else {
                throw ListingError.incomplete
            }
            if job.title.isEmpty { job.title = try doc.select("h1").first()?.text() ?? "" }
            if job.company.isEmpty { job.company = try doc.select("meta[property=og:site_name]").first()?.attr("content") ?? "" }
            job.description = try plainText(body.html())
        }
        return try finish(job, linkedIn: false)
    }

    private static func finish(_ input: Job, linkedIn: Bool) throws -> Job {
        guard input.description.count >= 80 else { throw ListingError.incomplete }
        var job = input
        let separator = linkedIn ? #"(?:,\s+|\s+[-\x{2013}\x{2014}]\s+)"# : #",\s+"#
        let role = #"^((?:(?:Senior|Staff|Principal|Lead|Group|Associate|Technical)\s+)*Product Manager)"#
        let regex = try NSRegularExpression(pattern: role + separator + "(.+)$", options: .caseInsensitive)
        let title = job.title as NSString
        if let match = regex.firstMatch(in: job.title, range: NSRange(location: 0, length: title.length)) {
            let suffix = title.substring(with: match.range(at: 2))
            let modifiers = ["remote", "hybrid", "on-site", "onsite", "contract", "full-time", "part-time"]
            let cities = job.locations.flatMap { [$0.lowercased(), $0.lowercased().components(separatedBy: ",")[0]] }
            if !(modifiers + cities).contains(suffix.lowercased()) {
                job.title = title.substring(with: match.range(at: 1))
                job.team = suffix
            }
        }
        return job
    }
}
