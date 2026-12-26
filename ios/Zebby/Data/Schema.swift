import Foundation

// Shared with desktop/store.ts (v10) and desktop/boards-store.ts (v2).
enum Schema {
    static let applications = """
        CREATE TABLE resumes (
          id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL,
          size INTEGER NOT NULL, file_data BLOB NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE applications (
          id TEXT PRIMARY KEY, company TEXT NOT NULL, title TEXT NOT NULL,
          team TEXT NOT NULL DEFAULT '', locations TEXT NOT NULL DEFAULT '',
          listing_url TEXT NOT NULL DEFAULT '', job_description TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          snapshot_text TEXT NOT NULL DEFAULT '', snapshot_captured_at TEXT NOT NULL DEFAULT '',
          snapshot_source TEXT NOT NULL DEFAULT '',
          applied_date TEXT NOT NULL DEFAULT '',
          match_strength INTEGER CHECK (match_strength BETWEEN 0 AND 100),
          match_notes TEXT NOT NULL DEFAULT '', match_analyzed_at TEXT NOT NULL DEFAULT '',
          resume_id TEXT REFERENCES resumes(id),
          status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE plans (
          id TEXT PRIMARY KEY, listing_url TEXT NOT NULL, company TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL DEFAULT '', team TEXT NOT NULL DEFAULT '',
          locations TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
          snapshot_text TEXT NOT NULL DEFAULT '', snapshot_captured_at TEXT NOT NULL DEFAULT '',
          snapshot_source TEXT NOT NULL DEFAULT '',
          current_overview TEXT NOT NULL DEFAULT '', resume_id TEXT REFERENCES resumes(id),
          keywords_json TEXT NOT NULL DEFAULT '[]', themes_json TEXT NOT NULL DEFAULT '[]',
          keyword_importance_json TEXT NOT NULL DEFAULT '[]', theme_importance_json TEXT NOT NULL DEFAULT '[]',
          overview TEXT NOT NULL DEFAULT '', overview_rationale TEXT NOT NULL DEFAULT '',
          match_strength INTEGER CHECK (match_strength BETWEEN 0 AND 100),
          match_notes TEXT NOT NULL DEFAULT '',
          match_analyzed_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE INDEX applications_date_idx ON applications(applied_date DESC, created_at DESC);
        CREATE INDEX plans_updated_idx ON plans(updated_at DESC);
        CREATE TABLE workspace_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        PRAGMA user_version = 10;
        """

    static let boards = """
        PRAGMA application_id = 0x5a424259; PRAGMA user_version = 2;
        CREATE TABLE boards (id TEXT PRIMARY KEY, company TEXT NOT NULL, url TEXT NOT NULL,
          search_key TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL DEFAULT 1, instructions TEXT NOT NULL DEFAULT '',
          last_check_id INTEGER NOT NULL DEFAULT 0, reviewed_through INTEGER NOT NULL DEFAULT 0,
          last_checked_at TEXT NOT NULL DEFAULT '', last_attempt_at TEXT NOT NULL DEFAULT '',
          total_count INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
        CREATE TABLE board_checks (id INTEGER PRIMARY KEY AUTOINCREMENT, board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL, checked_at TEXT NOT NULL, status TEXT NOT NULL,
          pages INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
          provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '');
        CREATE TABLE board_jobs (board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL, identity TEXT NOT NULL, url TEXT NOT NULL,
          first_check_id INTEGER NOT NULL, last_check_id INTEGER NOT NULL, matches INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY(board_id, revision, identity));
        CREATE INDEX board_jobs_unreviewed ON board_jobs(board_id, revision, first_check_id);
        """

    static let details = """
        CREATE TABLE IF NOT EXISTS board_job_details (board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL, identity TEXT NOT NULL, title TEXT NOT NULL, department TEXT NOT NULL, location TEXT NOT NULL,
          check_id INTEGER NOT NULL, PRIMARY KEY(board_id,revision,identity));
        """
}
