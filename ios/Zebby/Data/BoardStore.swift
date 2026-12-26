import Foundation

enum RoleLink {
    static func key(_ value: String, listing: Bool = false, posting: Bool = false) -> String {
        let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard var url = URLComponents(string: text), let host = url.host?.lowercased() else { return text }
        url.host = host
        if url.port == 443 && url.scheme == "https" { url.port = nil }
        if listing { url.fragment = nil }
        if url.percentEncodedPath.hasSuffix("/") { url.percentEncodedPath.removeLast() }
        if !listing && url.path.isEmpty { url.path = "/" }
        let items = (url.queryItems ?? []).filter {
            let name = $0.name.lowercased()
            if listing && ["source", "ref", "referrer", "gh_src"].contains(name) { return false }
            return !(listing || posting) || !name.hasPrefix("utm_")
        }.sorted { $0.name < $1.name }
        url.queryItems = items.isEmpty ? nil : items
        return url.string ?? text
    }

    static func identity(_ string: String) -> String {
        guard let url = URL(string: string), let host = url.host?.lowercased() else { return string }
        let parts = url.path.split(separator: "/").map(String.init)
        let last = parts.last ?? ""
        if parts.count >= 2 {
            switch host {
            case "jobs.lever.co", "jobs.eu.lever.co", "jobs.ashbyhq.com":
                return "\(host):\(parts[0]):\(parts[1])"
            case "boards.greenhouse.io", "job-boards.greenhouse.io":
                if parts.dropLast().last == "jobs", Int(last) != nil { return "greenhouse:\(parts[0]):\(last)" }
            case "jobs.uber.com", "www.metacareers.com", "metacareers.com":
                if Int(last) != nil { return "\(host.replacingOccurrences(of: "www.", with: "")):\(last)" }
            case "www.google.com", "google.com":
                let id = last.prefix(while: \.isNumber)
                if parts.dropLast().last == "results", !id.isEmpty { return "google-careers:\(id)" }
            case "www.lifeatcanva.com", "lifeatcanva.com", "jobs.smartrecruiters.com":
                if (parts.first == "Canva" || host.hasSuffix("lifeatcanva.com")),
                   let number = parts.first(where: { $0.first?.isNumber == true }) {
                    return "canva:\(number.prefix(while: \.isNumber))"
                }
            default:
                if host.hasSuffix(".myworkdayjobs.com"), let code = last.split(separator: "_").last,
                   code.hasPrefix("JR") || code.hasPrefix("R-") {
                    return "\(host):\(parts[0] == "en-US" ? parts[1] : parts[0]):\(code)"
                }
            }
        }
        return key(string, posting: true)
    }
}

extension Workspace {
    func boards() throws -> [Board] {
        try read(boards: true) { db in
            try db.rows("SELECT * FROM boards ORDER BY created_at,id").map { row in
                let listings = try db.rows("""
                    SELECT j.url,d.title,d.department,d.location,j.first_check_id>b.reviewed_through AS fresh
                    FROM board_jobs j JOIN boards b ON j.board_id=b.id AND j.revision=b.revision
                    LEFT JOIN board_job_details d ON d.board_id=j.board_id AND d.revision=j.revision
                        AND d.identity=j.identity AND d.check_id=j.last_check_id
                    WHERE b.id=? AND j.matches=1
                        AND (j.first_check_id>b.reviewed_through OR j.last_check_id=b.last_check_id)
                    ORDER BY fresh DESC, lower(d.title), j.url
                    """, [row["id"]])
                let postings = listings.map {
                    Posting(url: $0.value("url"), title: $0.value("title"), department: $0.value("department"),
                            location: $0.value("location"), fresh: $0["fresh"] == "1")
                }
                var known = [String: Bool]()
                if !row.value("instructions").isEmpty {
                    let decisions = try db.rows("SELECT identity,matches FROM board_jobs WHERE board_id=? AND revision=?",
                                                [row["id"], row["revision"]])
                    for decision in decisions { known[decision.value("identity")] = decision["matches"] == "1" }
                }
                return Board(id: row.value("id"), company: row.value("company"), url: row.value("url"),
                             instructions: row.value("instructions"), revision: Int(row.value("revision")) ?? 1,
                             checked: Date.instant(row.value("last_checked_at")), error: row.value("error"),
                             postings: postings, known: known)
            }
        }
    }

    func save(_ board: Board) throws {
        let company = board.company.trimmingCharacters(in: .whitespacesAndNewlines)
        let instructions = board.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
        let url = board.url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !company.isEmpty, let link = URLComponents(string: url), link.scheme == "https",
              link.host?.contains(".") == true, link.user == nil, link.password == nil else {
            throw WorkspaceError("Enter a company and a public HTTPS careers link.")
        }
        let normalized = RoleLink.key(url)
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        let key = instructions.isEmpty ? normalized :
            String(decoding: try encoder.encode([normalized, instructions]), as: UTF8.self)
        try write(boards: true) { db in
            let records = try db.rows("SELECT id,revision,url,instructions FROM boards")
            guard !records.contains(where: {
                $0["id"] != board.id && RoleLink.key($0.value("url")) == normalized && $0["instructions"] == instructions
            }) else { throw WorkspaceError("This board is already saved.") }
            let values = [company, url, key, instructions, board.id]
            if let old = records.first(where: { $0["id"] == board.id }) {
                guard old["revision"] == String(board.revision) else { throw WorkspaceError("Reopen the updated board.") }
                try db.run("UPDATE boards SET company=?,url=?,search_key=?,instructions=? WHERE id=?", values)
                if RoleLink.key(old.value("url")) != normalized || old["instructions"] != instructions {
                    try db.run("""
                        UPDATE boards SET revision=revision+1,last_check_id=0,reviewed_through=0,
                            last_checked_at='',last_attempt_at='',total_count=0,error='' WHERE id=?
                        """, [board.id])
                }
            } else {
                try db.run("INSERT INTO boards(company,url,search_key,instructions,id,created_at) VALUES(?,?,?,?,?,?)",
                           values + [Date().timestamp])
            }
        }
    }

    func delete(_ board: Board) throws {
        try write(boards: true) { try $0.run("DELETE FROM boards WHERE id=? AND revision=?", [board.id, String(board.revision)]) }
    }

    func markReviewed(_ board: Board) throws {
        try write(boards: true) {
            try $0.run("UPDATE boards SET reviewed_through=last_check_id WHERE id=? AND revision=?",
                       [board.id, String(board.revision)])
        }
    }

    func record(_ postings: [Posting], for board: Board) throws {
        try finish(postings, board: board, error: nil)
    }

    func recordFailure(_ error: String, for board: Board) throws {
        try finish([], board: board, error: error)
    }

    private func finish(_ postings: [Posting], board: Board, error: String?) throws {
        try write(boards: true) { db in
            let revision = String(board.revision)
            let now = Date().timestamp
            guard try !db.rows("SELECT id FROM boards WHERE id=? AND revision=?", [board.id, revision]).isEmpty else {
                throw WorkspaceError("This board changed during the check. Open it again.")
            }
            var items: [String: Posting] = [:]
            for post in postings { items[RoleLink.identity(post.url)] = post }
            let total = String(items.values.filter(\.matches).count)
            try db.run("""
                INSERT INTO board_checks(board_id,revision,checked_at,status,pages,total,error)
                VALUES(?,?,?,?,?,?,?)
                """, [board.id, revision, now, error == nil ? "complete" : "failed",
                      error == nil ? "1" : "0", total, error ?? ""])
            let check = db.lastID
            if let error {
                try db.run("UPDATE boards SET last_attempt_at=?,error=? WHERE id=?", [now, error, board.id])
                return
            }
            for (identity, post) in items {
                try db.run("""
                    INSERT INTO board_jobs(board_id,revision,identity,url,first_check_id,last_check_id,matches)
                    VALUES(?,?,?,?,?,?,?) ON CONFLICT(board_id,revision,identity)
                    DO UPDATE SET last_check_id=excluded.last_check_id,url=excluded.url,matches=excluded.matches
                    """, [board.id, revision, identity, post.url, check, check, post.matches ? "1" : "0"])
                try db.run("""
                    INSERT OR REPLACE INTO board_job_details(board_id,revision,identity,title,department,location,check_id)
                    VALUES(?,?,?,?,?,?,?)
                    """, [board.id, revision, identity, post.title, post.department, post.location, check])
            }
            // The first successful scan is a baseline, including after an edit.
            try db.run("""
                UPDATE boards SET last_check_id=?,last_checked_at=?,last_attempt_at=?,total_count=?,error='',
                    reviewed_through=CASE WHEN last_check_id=0 THEN ? ELSE reviewed_through END WHERE id=?
                """, [check, now, now, total, check, board.id])
        }
    }
}
