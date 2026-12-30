import Foundation

private func dayFormat() -> DateFormatter {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.calendar = Calendar(identifier: .gregorian)
    format.timeZone = .current
    format.dateFormat = "yyyy-MM-dd"
    return format
}

private func json<T: Encodable>(_ value: T) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
}

private extension Dictionary where Key == String, Value == String {
    func recommendations(_ key: String) throws -> [Recommendation] {
        let decoder = JSONDecoder()
        let labels = try decoder.decode([String].self, from: Data(value("\(key)s_json").utf8))
        let weights = try decoder.decode([Int?].self, from: Data(value("\(key)_importance_json").utf8))
        return labels.enumerated().map { index, label in
            Recommendation(text: label, importance: index < weights.count ? weights[index] : nil)
        }
    }

    func role(plan: Bool, day: DateFormatter) throws -> Job {
        var seen = Set<String>()
        let locations = value("locations").split { ";|\n".contains($0) }
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }
        let status = JobStatus(rawValue: value("status")) ?? .applied
        var job = Job(id: value("id"), plan: plan, company: value("company"), title: value("title"),
                      team: value("team"), locations: locations, url: value("listing_url"),
                      description: value(plan ? "description" : "job_description"), notes: value("notes"),
                      appliedDate: day.date(from: value("applied_date")), status: status,
                      rejectionStage: status == .rejected ? value("rejection_stage") : "",
                      interviewType: status == .interview ? value("interview_type") : "",
                      customInterviewType: value("custom_interview_type"),
                      declinedFrom: status == .declined ? value("declined_from") : "",
                      resumeID: self["resume_id"], score: Int(value("match_strength")),
                      explanation: value("match_notes"), currentOverview: value("current_overview"),
                      overview: value("overview"), rationale: value("overview_rationale"),
                      createdAt: Date.instant(value("created_at")) ?? .distantPast,
                      updatedAt: Date.instant(value("updated_at")) ?? .distantPast)
        if plan {
            job.keywords = try recommendations("keyword")
            job.themes = try recommendations("theme")
        }
        return job
    }
}

extension Workspace {
    func jobs() throws -> [Job] {
        try read { db in
            let day = dayFormat()
            let plans = try db.rows("SELECT * FROM plans ORDER BY updated_at DESC").map {
                try $0.role(plan: true, day: day)
            }
            let applications = try db.rows("SELECT * FROM applications ORDER BY applied_date DESC, created_at DESC").map {
                try $0.role(plan: false, day: day)
            }
            return plans + applications
        }
    }

    func lastOverview() throws -> String {
        try read { try $0.rows("SELECT value FROM workspace_preferences WHERE key='last_current_overview'").first?["value"] ?? "" }
    }

    @discardableResult
    func save(_ job: Job) throws -> Job {
        try write { try persist(job, in: $0).role(plan: job.plan, day: dayFormat()) }
    }

    private func persist(_ job: Job, in db: SQLite) throws -> DatabaseRow {
        let table = job.plan ? "plans" : "applications"
        let description = job.plan ? "description" : "job_description"
        let query = "SELECT * FROM \(table) WHERE id=?"
        let old = try db.rows(query, [job.id]).first
        let now = Date().timestamp
        let locations = job.locations.joined(separator: "; ")
        var fields: [String: String?] = [
            "company": job.company, "title": job.title, "team": job.team,
            "listing_url": job.url, "locations": locations, description: job.description,
            "resume_id": job.resumeID, "updated_at": now
        ]
        let changed = old.map { row in
            row["resume_id"] != job.resumeID || row[description] != job.description ||
            RoleLink.key(row.value("listing_url"), listing: true) != RoleLink.key(job.url, listing: true) ||
            (job.plan && row["current_overview"] != job.currentOverview)
        } ?? false
        let score = job.score.map { String($0) }
        let sameAnalysis = old?["match_strength"] == score && old?["match_notes"] == job.explanation
        let stale = changed && sameAnalysis && old?["match_analyzed_at"] != ""
        fields.updateValue(stale ? nil : score, forKey: "match_strength")
        fields["match_notes"] = stale || score == nil ? "" : job.explanation
        fields["match_analyzed_at"] = stale || score == nil ? "" : (sameAnalysis ? old?.value("match_analyzed_at") ?? "" : now)
        if (old?.value("snapshot_text") ?? "").isEmpty && !job.description.isEmpty {
            fields["snapshot_text"] = job.description
            fields["snapshot_captured_at"] = now
            fields["snapshot_source"] = "saved"
        }
        if job.plan {
            fields["current_overview"] = job.currentOverview
            fields["overview"] = job.overview
            fields["overview_rationale"] = job.rationale
            fields["keywords_json"] = try json(job.keywords.map(\.text))
            fields["themes_json"] = try json(job.themes.map(\.text))
            fields["keyword_importance_json"] = try json(job.keywords.map(\.importance))
            fields["theme_importance_json"] = try json(job.themes.map(\.importance))
        } else {
            fields["notes"] = job.notes
            fields["status"] = job.status.rawValue
            fields["applied_date"] = job.appliedDate.map { dayFormat().string(from: $0) } ?? ""
        }
        if old == nil {
            fields["created_at"] = job.createdAt.timestamp
            fields["id"] = job.id
        }
        // The column names above are fixed. Preserve unknown desktop columns on edit.
        let columns = fields.keys.sorted()
        let values: [String?] = columns.map { fields[$0] ?? nil }
        if old == nil {
            let placeholders = columns.map { _ in "?" }.joined(separator: ",")
            try db.run("INSERT INTO \(table) (\(columns.joined(separator: ","))) VALUES (\(placeholders))", values)
        } else {
            let assignments = columns.map { $0 + "=?" }.joined(separator: ",")
            try db.run("UPDATE \(table) SET \(assignments) WHERE id=?", values + [job.id])
        }
        if job.plan {
            try db.run("INSERT OR REPLACE INTO workspace_preferences(key,value) VALUES('last_current_overview',?)", [job.currentOverview])
        } else {
            // Desktop's status-change triggers clear the previous detail first.
            try db.run("UPDATE applications SET rejection_stage=?, interview_type=?, custom_interview_type=?, declined_from=? WHERE id=?", [
                job.status == .rejected ? job.rejectionStage : "",
                job.status == .interview ? job.interviewType : "", job.customInterviewType,
                job.status == .declined ? job.declinedFrom : "", job.id
            ])
        }
        guard let row = try db.rows(query, [job.id]).first else { throw WorkspaceError("Reopen this role to continue.") }
        return row
    }

    func delete(_ job: Job) throws {
        try write { db in
            try db.run("DELETE FROM \(job.plan ? "plans" : "applications") WHERE id=?", [job.id])
            if job.plan {
                try db.run("DELETE FROM workspace_preferences WHERE key=?", ["tailored_resume:\(job.id)"])
            }
        }
    }

    @discardableResult
    func moveToApplied(_ job: Job) throws -> Job {
        guard job.plan else { throw WorkspaceError("Choose a plan to move to Applications.") }
        return try write { db in
            let day = dayFormat()
            let saved = try persist(job, in: db)
            let key = RoleLink.key(job.url, listing: true)
            if !key.isEmpty, let existing = try db.rows("SELECT * FROM applications").first(where: {
                RoleLink.key($0.value("listing_url"), listing: true) == key
            }) {
                return try existing.role(plan: false, day: day)
            }
            let id = UUID().uuidString.lowercased()
            let now = Date()
            try db.run("""
                INSERT INTO applications(id,company,title,team,locations,listing_url,job_description,notes,
                    snapshot_text,snapshot_captured_at,snapshot_source,applied_date,match_strength,match_notes,
                    match_analyzed_at,resume_id,status,created_at,updated_at)
                SELECT ?,company,title,team,locations,listing_url,description,description,
                    snapshot_text,snapshot_captured_at,snapshot_source,?,match_strength,match_notes,
                    match_analyzed_at,resume_id,'Applied',?,? FROM plans WHERE id=?
                """, [id, day.string(from: now), now.timestamp, now.timestamp, saved["id"]])
            guard let row = try db.rows("SELECT * FROM applications WHERE id=?", [id]).first else {
                throw WorkspaceError("The application couldn’t be saved.")
            }
            return try row.role(plan: false, day: day)
        }
    }
}
