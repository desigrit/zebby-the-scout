import Foundation
import SwiftSoup

/// A scan is committed as a unit. An interrupted or inconsistent page must never mark a role closed.
enum BoardReader {
    enum Feed: Equatable {
        case greenhouse(String)
        case lever(String, europe: Bool, filters: [URLQueryItem])
        case ashby(String)
        case smartRecruiters(String)
        case careersPage(URL)

        var address: String {
            switch self {
            case .greenhouse(let slug): "https://boards-api.greenhouse.io/v1/boards/\(slug)/jobs"
            case .lever(let slug, let eu, _): "https://api.\(eu ? "eu." : "")lever.co/v0/postings/\(slug)?mode=json"
            case .ashby(let slug): "https://api.ashbyhq.com/posting-api/job-board/\(slug)"
            case .smartRecruiters(let slug): "https://api.smartrecruiters.com/v1/companies/\(slug)/postings"
            case .careersPage(let url): url.absoluteString
            }
        }
    }

    typealias Object = [String: Any]
    typealias Fetch = (String) async throws -> CareersPage

    static func source(_ link: String) throws -> Feed {
        guard let url = CareersPage.publicURL(link) else { throw ListingError.invalidLink }
        let host = url.host?.lowercased()
        let parts = url.path.split(separator: "/").map(String.init)
        let query = (URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []).filter {
            !$0.name.lowercased().hasPrefix("utm_") && !["gh_src", "lever-source"].contains($0.name)
        }
        if ["www.lifeatcanva.com", "lifeatcanva.com"].contains(host ?? ""), parts == ["en", "jobs"],
           ["", "results"].contains(url.fragment ?? ""), query.allSatisfy({ item in
               (item.name == "search" && (item.value ?? "").isEmpty) ||
               (item.name == "pagesize" && (1...500).contains(Int(item.value ?? "") ?? 0))
           }) { return .smartRecruiters("Canva") }

        // A filtered careers link must never silently turn into the company's global feed.
        guard (url.fragment ?? "").isEmpty else { return .careersPage(url) }
        if ["boards.greenhouse.io", "job-boards.greenhouse.io"].contains(host ?? ""), parts == ["embed", "job_board"],
           query.allSatisfy({ $0.name == "for" || $0.name == "validityToken" }),
           query.filter({ $0.name == "for" }).count == 1, let slug = query.first(where: { $0.name == "for" })?.value,
           slug.range(of: #"^[a-zA-Z0-9_-]+$"#, options: .regularExpression) != nil {
            return .greenhouse(slug)
        }
        guard parts.count == 1,
              let slug = parts.first, slug.range(of: #"^[a-zA-Z0-9_-]+$"#, options: .regularExpression) != nil
        else { return .careersPage(url) }
        if host == "jobs.lever.co" || host == "jobs.eu.lever.co" {
            guard query.allSatisfy({ ["location", "commitment", "team", "department"].contains($0.name) }) else {
                return .careersPage(url)
            }
            return .lever(slug, europe: host == "jobs.eu.lever.co", filters: query)
        }
        guard query.isEmpty else { return .careersPage(url) }
        switch host {
        case "boards.greenhouse.io", "job-boards.greenhouse.io": return .greenhouse(slug)
        case "jobs.ashbyhq.com": return .ashby(slug)
        case "careers.smartrecruiters.com": return .smartRecruiters(slug)
        default: return .careersPage(url)
        }
    }

    static func postings(at url: String, fetch: Fetch = { try await CareersPage.fetch($0, limit: 16_777_216) }) async throws -> [Posting] {
        let feed = try source(url)
        switch feed {
        case .smartRecruiters(let slug):
            return try await smartRecruiters(slug, fetch: fetch)
        case .lever(_, _, let filters):
            return try await lever(feed, filters: filters, fetch: fetch)
        case .careersPage(let url):
            return try await readPages(url, fetch: fetch)
        default:
            let page = try await fetch(feed.address)
            return try decode(feed, data: page.data)
        }
    }

    private static func validated(_ entries: [Posting]) throws -> [Posting] {
        guard entries.count <= 10_000, Set(entries.map { RoleLink.identity($0.url) }).count == entries.count else {
            throw ListingError.board
        }
        return try entries.map { row in
            guard let url = CareersPage.publicURL(row.url), !row.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { throw ListingError.board }
            var item = row
            item.url = url.absoluteString
            item.title = String(row.title.prefix(300))
            item.department = String(row.department.prefix(200))
            item.location = String(row.location.prefix(300))
            return item
        }
    }

    static func decode(_ feed: Feed, data: Data) throws -> [Posting] {
        guard let json = try? JSONSerialization.jsonObject(with: data) else { throw ListingError.board }
        let mapped: [Posting]
        switch feed {
        case .greenhouse(let company):
            guard let root = json as? Object, let rows = root["jobs"] as? [Object],
                  (root["meta"] as? Object)?["total"] as? Int == rows.count else { throw ListingError.board }
            mapped = try rows.filter { !($0["internal_job_id"] is NSNull) }.map { row in
                guard let id = row["id"] as? Int, id > 0 else { throw ListingError.board }
                let departments = (row["departments"] as? [Object] ?? []).compactMap { $0["name"] as? String }
                return Posting(url: "https://job-boards.greenhouse.io/\(company)/jobs/\(id)", title: row["title"] as? String ?? "",
                               department: departments.joined(separator: " / "), location: (row["location"] as? Object)?["name"] as? String ?? "")
            }
        case .lever(let company, let europe, let filters):
            guard let rows = json as? [Object], rows.count <= 100 else { throw ListingError.board }
            mapped = try rows.map { row in
                guard let id = row["id"] as? String, !id.isEmpty,
                      let link = CareersPage.publicURL(row["hostedUrl"] as? String ?? ""),
                      link.host == (europe ? "jobs.eu.lever.co" : "jobs.lever.co"), link.path == "/\(company)/\(id)",
                      let category = row["categories"] as? Object else { throw ListingError.board }
                let locations = category["allLocations"] as? [String] ?? [category["location"] as? String].compactMap { $0 }
                for key in Set(filters.map(\.name)) {
                    let expected = filters.filter { $0.name == key }.compactMap(\.value)
                    let values = key == "location" ? locations : [category[key] as? String].compactMap { $0 }
                    guard !Set(values).isDisjoint(with: expected) else { throw ListingError.board }
                }
                let team = ["department", "team"].compactMap { category[$0] as? String }.joined(separator: " / ")
                return Posting(url: link.absoluteString, title: row["text"] as? String ?? "",
                               department: team, location: locations.joined(separator: "; "))
            }
        case .ashby(let company):
            guard let rows = (json as? Object)?["jobs"] as? [Object] else { throw ListingError.board }
            mapped = try rows.filter { ($0["isListed"] as? Bool) != false }.map { row in
                guard let link = CareersPage.publicURL(row["jobUrl"] as? String ?? ""), link.host == "jobs.ashbyhq.com",
                      link.path.split(separator: "/").count == 2, link.path.hasPrefix("/\(company)/") else { throw ListingError.board }
                return Posting(url: link.absoluteString, title: row["title"] as? String ?? "",
                               department: row["department"] as? String ?? "", location: row["location"] as? String ?? "")
            }
        default: throw ListingError.board
        }
        return try validated(mapped)
    }

    private static func lever(_ feed: Feed, filters: [URLQueryItem], fetch: Fetch) async throws -> [Posting] {
        var results: [Posting] = []
        var seen = Set<String>()
        for _ in 0...100 {
            try Task.checkCancellation()
            guard var url = URLComponents(string: feed.address) else { throw ListingError.board }
            url.queryItems = (url.queryItems ?? []) + filters + [
                URLQueryItem(name: "skip", value: String(results.count)), URLQueryItem(name: "limit", value: "100")
            ]
            guard let address = url.string else { throw ListingError.board }
            let page = try await fetch(address)
            let posts = try decode(feed, data: page.data)
            if posts.isEmpty { return results }
            for post in posts {
                guard seen.insert(RoleLink.identity(post.url)).inserted else { throw ListingError.board }
                results.append(post)
            }
        }
        throw ListingError.board
    }

    private static func smartRecruiters(_ company: String, fetch: Fetch) async throws -> [Posting] {
        let endpoint = Feed.smartRecruiters(company).address
        var results: [Posting] = []
        var total: Int?
        for _ in 0..<100 {
            try Task.checkCancellation()
            let response = try await fetch("\(endpoint)?limit=100&offset=\(results.count)")
            guard let page = try? JSONSerialization.jsonObject(with: response.data) as? Object,
                  let count = page["totalFound"] as? Int, (0...10_000).contains(count),
                  (total == nil || count == total), (page["offset"] as? Int) == results.count,
                  let rows = page["content"] as? [Object], rows.count <= 100, results.count + rows.count <= count,
                  !rows.isEmpty || count == results.count else { throw ListingError.board }
            total = count
            for row in rows {
                guard let id = row["id"] as? String, !id.isEmpty, id.allSatisfy(\.isNumber) else { throw ListingError.board }
                let url = "https://jobs.smartrecruiters.com/\(company)/\(id)"
                let fields = row["customField"] as? [Object] ?? []
                var parts = fields.filter { ["Specialty","Subspecialty"].contains($0["fieldLabel"] as? String ?? "") }
                    .compactMap { $0["valueLabel"] as? String }
                if let name = (row["department"] as? Object)?["label"] as? String, !parts.contains(name) { parts.append(name) }
                let location = (row["location"] as? Object)?["fullLocation"] as? String ?? ""
                results.append(Posting(url: url, title: row["name"] as? String ?? "",
                                       department: parts.joined(separator: " / "), location: location))
            }
            if results.count == count { return try validated(results) }
        }
        throw ListingError.board
    }

    private static func readPages(_ url: URL, fetch: Fetch) async throws -> [Posting] {
        var current = url
        var visited = Set<URL>()
        var postings: [Posting] = []
        for _ in 0..<20 {
            try Task.checkCancellation()
            guard visited.insert(current).inserted else { throw ListingError.board }
            let page = try await fetch(current.absoluteString)
            let doc = try SwiftSoup.parse(String(decoding: page.data, as: UTF8.self), page.url.absoluteString)
            let nodes = try ListingReader.jobNodes(in: doc)
            guard !nodes.isEmpty else { throw ListingError.board }
            for row in nodes {
                guard let link = row["url"] as? String, let job = URL(string: link, relativeTo: page.url),
                      let title = row["title"] as? String else { throw ListingError.board }
                let location = ListingReader.locations(row).joined(separator: "; ")
                postings.append(Posting(url: job.absoluteString, title: title, location: location))
            }
            guard postings.count <= 10_000 else { throw ListingError.board }
            if let next = try doc.select("a[rel=next], link[rel=next]").first()?.attr("href") {
                guard let address = URL(string: next, relativeTo: page.url), address.host == page.url.host,
                      let safe = CareersPage.publicURL(address.absoluteString) else { throw ListingError.board }
                current = safe
            } else {
                let more = try doc.select("[aria-label=Next], .load-more, [data-load-more], .pagination-next").first()
                if let more, !more.hasAttr("disabled"), try more.attr("aria-disabled") != "true" { throw ListingError.board }
                return try validated(postings)
            }
        }
        throw ListingError.board
    }
}
