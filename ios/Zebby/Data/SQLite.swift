import Foundation
import SQLite3

struct WorkspaceError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

typealias DatabaseRow = [String: String]

extension Dictionary where Key == String, Value == String {
    func value(_ key: String) -> String { self[key] ?? "" }
}

final class SQLite {
    private let connection: OpaquePointer
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    init(_ file: URL, create: Bool = false) throws {
        var database: OpaquePointer?
        let flags = SQLITE_OPEN_READWRITE | (create ? SQLITE_OPEN_CREATE : 0)
        guard sqlite3_open_v2(file.path, &database, flags, nil) == SQLITE_OK, let database else {
            sqlite3_close(database)
            throw WorkspaceError("Zebby couldn’t open the database. Check the file and try again.")
        }
        connection = database
        sqlite3_busy_timeout(connection, 2500)
        try execute("PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = ON; PRAGMA journal_mode = DELETE;")
    }

    deinit { sqlite3_close(connection) }

    var lastID: String { String(sqlite3_last_insert_rowid(connection)) }

    private var failure: WorkspaceError {
        switch sqlite3_errcode(connection) {
        case SQLITE_FULL: return WorkspaceError("Free up space on this device and try again.")
        case SQLITE_NOTADB, SQLITE_CORRUPT: return WorkspaceError("Choose a complete Zebby database file.")
        case SQLITE_BUSY, SQLITE_LOCKED: return WorkspaceError("The database is busy. Try again shortly.")
        default: return WorkspaceError("Zebby couldn’t complete the database operation.")
        }
    }

    func transaction<T>(_ operation: () throws -> T) throws -> T {
        try execute("BEGIN IMMEDIATE")
        do {
            let result = try operation()
            try execute("COMMIT")
            return result
        } catch {
            try? execute("ROLLBACK")
            throw error
        }
    }

    // Only use for fixed SQL scripts. All workspace values go through bound parameters.
    func execute(_ sql: String) throws {
        guard sqlite3_exec(connection, sql, nil, nil, nil) == SQLITE_OK else { throw failure }
    }

    private func query(_ sql: String, _ args: [String?], data: Data? = nil,
                       row: (OpaquePointer) throws -> Void) throws {
        var prepared: OpaquePointer?
        guard sqlite3_prepare_v2(connection, sql, -1, &prepared, nil) == SQLITE_OK,
              let statement = prepared else { throw failure }
        defer { sqlite3_finalize(statement) }
        for (offset, value) in args.enumerated() {
            let index = Int32(offset + 1)
            let status: Int32
            if let value {
                status = sqlite3_bind_text(statement, index, value, Int32(value.utf8.count), Self.transient)
            } else {
                status = sqlite3_bind_null(statement, index)
            }
            guard status == SQLITE_OK else { throw failure }
        }
        if let data {
            let status = data.withUnsafeBytes { bytes in
                sqlite3_bind_blob(statement, Int32(args.count + 1), bytes.baseAddress, Int32(bytes.count), Self.transient)
            }
            guard status == SQLITE_OK else { throw failure }
        }
        while true {
            switch sqlite3_step(statement) {
            case SQLITE_ROW: try row(statement)
            case SQLITE_DONE: return
            default: throw failure
            }
        }
    }

    func run(_ sql: String, _ args: [String?] = [], data: Data? = nil) throws {
        try query(sql, args, data: data) { _ in }
    }

    func rows(_ sql: String, _ args: [String?] = []) throws -> [DatabaseRow] {
        var result: [DatabaseRow] = []
        try query(sql, args) { statement in
            var row = DatabaseRow()
            for index in 0..<sqlite3_column_count(statement) {
                guard let text = sqlite3_column_text(statement, index) else { continue }
                let bytes = UnsafeBufferPointer(start: text, count: Int(sqlite3_column_bytes(statement, index)))
                row[String(cString: sqlite3_column_name(statement, index))] = String(decoding: bytes, as: UTF8.self)
            }
            result.append(row)
        }
        return result
    }

    func resumeBytes(id: String) throws -> Data {
        var data: Data?
        try query("SELECT file_data FROM resumes WHERE id=? AND length(file_data) BETWEEN 1 AND 10485760", [id]) { statement in
            if let bytes = sqlite3_column_blob(statement, 0) {
                data = Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, 0)))
            }
        }
        guard let data else { throw WorkspaceError("Choose a saved resume up to 10 MB.") }
        return data
    }
}
