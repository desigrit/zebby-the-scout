import Foundation

/// A workspace owns a local pair of databases. Never open a user-selected file for writing.
final class Workspace: Sendable {
    private let directory: URL
    private let lock = NSLock()
    private static let applicationsName = "Applications.sqlite"
    private static let boardsName = "Applications-boards.sqlite"

    init(directory: URL) { self.directory = directory }

    var exists: Bool {
        FileManager.default.fileExists(atPath: directory.appendingPathComponent(Self.applicationsName).path)
    }

    func create() throws {
        try install(applications: nil, boards: nil)
    }

    func importFiles(applications: URL, boards: URL? = nil) throws {
        try install(applications: applications, boards: boards)
    }

    func export(to directory: URL) throws -> [URL] {
        try lock.withLock {
            let target = Workspace(directory: directory)
            try target.install(applications: self.directory.appendingPathComponent(Self.applicationsName),
                               boards: self.directory.appendingPathComponent(Self.boardsName), exporting: true)
            return [Self.applicationsName, Self.boardsName].map { directory.appendingPathComponent($0) }
        }
    }

    // Both files must pass validation in staging before publishing the Apps file.
    // Each operation closes its handles under the same lock, so exports are consistent.
    private func install(applications: URL?, boards: URL?, exporting: Bool = false) throws {
        try lock.withLock {
            let files = FileManager.default
            let app = directory.appendingPathComponent(Self.applicationsName)
            let companion = directory.appendingPathComponent(Self.boardsName)
            guard !exists, !files.fileExists(atPath: companion.path) else {
                throw WorkspaceError("A workspace already exists in this folder.")
            }
            let staging = directory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try files.createDirectory(at: staging, withIntermediateDirectories: true)
            defer { try? files.removeItem(at: staging) }
            let stagedApp = staging.appendingPathComponent(Self.applicationsName)
            let stagedBoards = staging.appendingPathComponent(Self.boardsName)
            try prepare(applications, at: stagedApp, boards: false, exporting: exporting)
            try prepare(boards, at: stagedBoards, boards: true, exporting: exporting)
            if applications != nil && !exporting {
                // Invalid recommendation JSON must fail here, before a new workspace
                // can appear in the picker or replace the active workspace.
                let candidate = Workspace(directory: staging)
                _ = try candidate.jobs()
                _ = try candidate.boards()
            }
            try files.moveItem(at: stagedBoards, to: companion)
            do { try files.moveItem(at: stagedApp, to: app) }
            catch {
                try? files.removeItem(at: companion)
                throw error
            }
        }
    }

    private func prepare(_ source: URL?, at file: URL, boards: Bool, exporting: Bool) throws {
        if let source {
            let info = try source.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard info.isRegularFile == true, info.isSymbolicLink != true,
                  let size = info.fileSize, size >= 100, exporting || size <= 536_870_912 else {
                throw WorkspaceError("Choose a complete Zebby database up to 512 MB.")
            }
            try FileManager.default.copyItem(at: source, to: file)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        }
        let db = try SQLite(file, create: source == nil)
        if source == nil { try db.execute(boards ? Schema.boards : Schema.applications) }
        guard try db.rows("PRAGMA quick_check(1)").first?["quick_check"] == "ok" else {
            throw WorkspaceError("The database failed its integrity check.")
        }
        let version = try db.rows("PRAGMA user_version").first?["user_version"]
        if boards {
            guard try db.rows("PRAGMA application_id").first?["application_id"] == String(0x5a424259),
                  version == "1" || version == "2" else {
                throw WorkspaceError("Choose a Zebby Boards file.")
            }
            if version == "1" {
                try db.execute("""
                    ALTER TABLE boards ADD COLUMN instructions TEXT NOT NULL DEFAULT '';
                    ALTER TABLE board_jobs ADD COLUMN matches INTEGER NOT NULL DEFAULT 1;
                    PRAGMA user_version = 2;
                    """)
            }
            try db.execute(Schema.details)
            try db.run("SELECT id,company,url,search_key,revision,instructions,last_check_id,reviewed_through,last_checked_at,last_attempt_at,total_count,error,created_at FROM boards LIMIT 0")
            try db.run("SELECT id,board_id,revision,checked_at,status,pages,total,provider,model,error FROM board_checks LIMIT 0")
            try db.run("SELECT board_id,revision,identity,url,first_check_id,last_check_id,matches FROM board_jobs LIMIT 0")
            try db.run("SELECT board_id,revision,identity,title,department,location,check_id FROM board_job_details LIMIT 0")
        } else {
            guard version == "10" else {
                throw WorkspaceError("Choose a Zebby Applications database (version 10). Open older files on desktop first.")
            }
            let shared = "id,company,title,team,locations,listing_url,snapshot_text,snapshot_captured_at,snapshot_source,match_strength,match_notes,match_analyzed_at,resume_id,created_at,updated_at"
            try db.run("SELECT \(shared),job_description,notes,applied_date,status FROM applications LIMIT 0")
            try db.run("SELECT \(shared),description,current_overview,overview,overview_rationale,keywords_json,themes_json,keyword_importance_json,theme_importance_json FROM plans LIMIT 0")
            try db.run("SELECT id,filename,size,content_type,file_data,created_at FROM resumes LIMIT 0")
            try db.run("SELECT key,value FROM workspace_preferences LIMIT 0")
            let columns = try db.rows("PRAGMA table_info(applications)").compactMap { $0["name"] }
            if !columns.contains("custom_interview_type") {
                try db.execute("ALTER TABLE applications ADD COLUMN custom_interview_type TEXT NOT NULL DEFAULT ''")
            }
            for field in ["rejection_stage", "interview_type", "declined_from"] where !columns.contains(field) {
                try db.execute("""
                    ALTER TABLE applications ADD COLUMN \(field) TEXT NOT NULL DEFAULT '';
                    CREATE TRIGGER clear_\(field) AFTER UPDATE OF status ON applications
                    WHEN NEW.status <> OLD.status AND NEW.\(field) <> ''
                    BEGIN UPDATE applications SET \(field) = '' WHERE id = NEW.id; END;
                    """)
            }
        }
    }

    func read<T>(boards: Bool = false, _ operation: (SQLite) throws -> T) throws -> T {
        try lock.withLock {
            let file = directory.appendingPathComponent(boards ? Self.boardsName : Self.applicationsName)
            return try operation(SQLite(file))
        }
    }

    func write<T>(boards: Bool = false, _ operation: (SQLite) throws -> T) throws -> T {
        try read(boards: boards) { db in try db.transaction { try operation(db) } }
    }

    func resumes() throws -> [Resume] {
        try read { db in
            try db.rows("SELECT id,filename,size,content_type FROM resumes ORDER BY created_at DESC").map {
                Resume(id: $0.value("id"), name: $0.value("filename"),
                       size: Int($0.value("size")) ?? 0, mime: $0.value("content_type"))
            }
        }
    }

    func resumeData(_ resume: Resume) throws -> Data {
        try read { try $0.resumeBytes(id: resume.id) }
    }

    @discardableResult
    func addResume(name: String, mime: String, data: Data) throws -> Resume {
        guard (1...10_485_760).contains(data.count) else {
            throw WorkspaceError("Choose a resume up to 10 MB.")
        }
        let resume = Resume(name: name, size: data.count, mime: mime)
        try write {
            try $0.run("INSERT INTO resumes (id,filename,content_type,size,created_at,file_data) VALUES (?,?,?,?,?,?)",
                       [resume.id, name, mime, String(data.count), Date().timestamp], data: data)
        }
        return resume
    }

    func delete(_ resume: Resume) throws {
        try write { db in
            guard try db.rows("""
                SELECT id FROM applications WHERE resume_id=? UNION ALL
                SELECT id FROM plans WHERE resume_id=? LIMIT 1
                """, [resume.id, resume.id]).isEmpty else {
                throw WorkspaceError("Remove this resume from saved roles before deleting it.")
            }
            try db.run("DELETE FROM resumes WHERE id=?", [resume.id])
        }
    }
}

extension Date {
    var timestamp: String { ISO8601Format(Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }

    static func instant(_ text: String) -> Date? {
        guard !text.isEmpty else { return nil }
        return (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ??
               (try? Date(text, strategy: Date.ISO8601FormatStyle()))
    }
}
