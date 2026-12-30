import XCTest
@testable import Zebby

final class DataTests: XCTestCase {
    private func folder() -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    func testPlanAndApplicationSurviveReopen() throws {
        let url = folder()
        let workspace = Workspace(directory: url)
        XCTAssertFalse(workspace.exists)
        try workspace.create()
        XCTAssertTrue(workspace.exists)
        XCTAssertThrowsError(try workspace.create())

        let data = Data([0, 1, 2, 0, 4])
        let resume = try workspace.addResume(name: "My CV.pdf", mime: "application/pdf", data: data)
        var plan = Job(company: "Jo’s", title: "Designer", locations: ["Boston", "Remote"],
                       url: "https://example.com/roles/123?utm_medium=ios", description: "Design apps",
                       resumeID: resume.id, score: 84, explanation: "Strong portfolio.",
                       currentOverview: "Product designer", overview: "Digital designer",
                       keywords: [Recommendation(text: "iOS", importance: 80), Recommendation(text: "Swift")],
                       themes: [Recommendation(text: "Accessibility", importance: 92)])
        try workspace.save(plan)
        let application = try workspace.moveToApplied(plan)
        XCTAssertFalse(application.plan)
        XCTAssertEqual(application.score, plan.score)
        XCTAssertEqual(application.explanation, plan.explanation)
        XCTAssertEqual(application.resumeID, resume.id)
        XCTAssertNotNil(application.appliedDate)
        plan.url = "https://example.com/roles/123/"
        XCTAssertEqual(try workspace.moveToApplied(plan).id, application.id)
        let reopened = Workspace(directory: url)
        let roles = try reopened.jobs()
        XCTAssertEqual(roles.count, 2)
        let saved = try XCTUnwrap(roles.first(where: \.plan))
        XCTAssertEqual(saved.score, plan.score)
        XCTAssertEqual(saved.keywords, plan.keywords)
        XCTAssertEqual(saved.themes, plan.themes)
        XCTAssertEqual(saved.locations, plan.locations)
        XCTAssertEqual(try reopened.lastOverview(), plan.currentOverview)
        XCTAssertEqual(try reopened.resumes(), [resume])
        XCTAssertEqual(try reopened.resumeData(resume), data)
        XCTAssertThrowsError(try reopened.delete(resume))
        try reopened.delete(application)
        try reopened.delete(plan)
        try reopened.delete(resume)
        XCTAssertTrue(try reopened.jobs().isEmpty)
        XCTAssertTrue(try reopened.resumes().isEmpty)
    }

    func testStatusChangesClearOldDetailsAndPreserveMatchUntilSourceChanges() throws {
        let workspace = Workspace(directory: folder())
        try workspace.create()
        var application = Job(plan: false, notes: "Call\nTuesday", appliedDate: nil,
                              score: 0, explanation: "No evidence yet.")
        try workspace.save(application)
        application.status = .interview
        application.interviewType = "Pre-loop"
        XCTAssertEqual(try workspace.save(application).interviewType, "Pre-loop")
        application.status = .rejected
        application.rejectionStage = "After pre-loop"
        let saved = try workspace.save(application)
        XCTAssertEqual(saved.interviewType, "")
        XCTAssertEqual(saved.rejectionStage, "After pre-loop")
        XCTAssertEqual(saved.score, 0)
        XCTAssertEqual(saved.notes, application.notes)
        XCTAssertNil(saved.appliedDate)
        application.description = "A different role"
        XCTAssertNil(try workspace.save(application).score)
        application.score = 101
        XCTAssertThrowsError(try workspace.save(application))
        XCTAssertNil(try workspace.jobs().first?.score)
    }

    func testCustomInterviewsAndDeclineOrigins() throws {
        let workspace = Workspace(directory: folder())
        try workspace.create()
        var item = Job(plan: false)
        item.setCustomInterview("  Portfolio review  ")
        item = try workspace.save(item)
        XCTAssertEqual(item.stage, "Portfolio review")
        XCTAssertEqual(try workspace.save(Job(plan: false)).customInterviewType, "")
        item.setCustomInterview("Case study")
        item.setStage(.declined)
        item = try workspace.save(item)
        XCTAssertEqual(item.declinedFrom, "Custom")
        XCTAssertEqual(item.customInterviewType, "Case study")
        item.setStage(.interview, detail: "Custom")
        item.setCustomInterview("")
        item = try workspace.save(item)
        XCTAssertEqual(item.interviewType, "")
        XCTAssertEqual(item.customInterviewType, "")
        XCTAssertEqual(item.declinedFrom, "")
        item.setStage(.interview, detail: "Assignment")
        item.setStage(.declined)
        XCTAssertEqual(try workspace.save(item).declinedFrom, "Assignment")
        item.setStage(.offer)
        item.setStage(.declined)
        XCTAssertEqual(try workspace.save(item).declinedFrom, "Offer received")
    }

    func testStageBothFilesAndNeverOverwriteExistingWorkspace() throws {
        let original = Workspace(directory: folder())
        try original.create()
        try original.save(Job(company: "Apple"))
        try original.save(Board(company: "Apple", url: "https://jobs.apple.com/"))
        let pair = try original.export(to: folder())
        XCTAssertEqual(pair.map(\.lastPathComponent), ["Applications.sqlite", "Applications-boards.sqlite"])
        let bytes = try Data(contentsOf: pair[0])
        let incoming = Workspace(directory: folder())
        XCTAssertThrowsError(try incoming.importFiles(applications: pair[1]))
        XCTAssertThrowsError(try incoming.importFiles(applications: pair[0], boards: pair[0]))
        XCTAssertFalse(incoming.exists)
        try incoming.importFiles(applications: pair[0], boards: pair[1])
        XCTAssertThrowsError(try incoming.importFiles(applications: pair[0]))
        XCTAssertEqual(try incoming.boards().first?.company, "Apple")
        let copy = try XCTUnwrap(try incoming.jobs().first)
        try incoming.delete(copy)
        XCTAssertTrue(try incoming.jobs().isEmpty)
        XCTAssertEqual(try Data(contentsOf: pair[0]), bytes)
        XCTAssertEqual(try original.jobs().count, 1)
    }

    func testBoardBaselineUnreviewedAndFailedRefresh() throws {
        let workspace = Workspace(directory: folder())
        try workspace.create()
        var board = Board(company: "Example", url: "https://jobs.lever.co/example")
        try workspace.save(board)
        XCTAssertThrowsError(try workspace.save(Board(company: "Other", url: board.url + "/")))
        var design = Posting(url: board.url + "/1", title: "Designer")
        let product = Posting(url: board.url + "/2", title: "PM")
        try workspace.record([design], for: board)
        XCTAssertEqual(try workspace.boards().first?.added, 0)
        design.url += "?utm_source=jobs"
        try workspace.record([design, product, product], for: board)
        try workspace.recordFailure("Offline", for: board)
        let result = try XCTUnwrap(try workspace.boards().first)
        XCTAssertEqual(result.error, "Offline")
        XCTAssertEqual(result.postings.count, 2)
        XCTAssertEqual(result.added, 1)
        XCTAssertEqual(result.postings.first?.title, "PM")
        try workspace.markReviewed(result)
        XCTAssertEqual(try workspace.boards().first?.added, 0)
        board.instructions = "Design only"
        try workspace.save(board)
        XCTAssertThrowsError(try workspace.record([product], for: board))
        let updated = try XCTUnwrap(try workspace.boards().first)
        XCTAssertEqual(updated.revision, 2)
        XCTAssertTrue(updated.postings.isEmpty)
        var excluded = product
        excluded.matches = false
        try workspace.record([design, excluded], for: updated)
        let checked = try XCTUnwrap(try workspace.boards().first)
        XCTAssertEqual(checked.postings.count, 1)
        XCTAssertEqual(checked.known[RoleLink.identity(product.url)], false)
        XCTAssertEqual(checked.known[RoleLink.identity(design.url)], true)
        try workspace.delete(updated)
        XCTAssertTrue(try workspace.boards().isEmpty)
    }

    func testDesktopImportUpgradesOnlyPrivateCopies() throws {
        let directory = folder()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let apps = directory.appendingPathComponent("Search.sqlite")
        let boards = directory.appendingPathComponent("Search-boards.sqlite")
        do {
            let primary = try SQLite(apps, create: true)
            try primary.execute(Schema.applications)
            try primary.execute("""
                ALTER TABLE applications ADD COLUMN desktop_only TEXT NOT NULL DEFAULT 'retained';
                INSERT INTO applications(id,company,title,status,created_at,updated_at)
                    VALUES('role','Example','Engineer','Applied','2026-12-23T11:05:11Z','2026-12-23T11:06:11.871Z');
                """)
            let companion = try SQLite(boards, create: true)
            try companion.execute(Schema.boards)
            try companion.execute("""
                ALTER TABLE boards DROP COLUMN instructions;
                ALTER TABLE board_jobs DROP COLUMN matches;
                PRAGMA user_version=1;
                INSERT INTO boards(id,company,url,search_key,created_at)
                    VALUES('b','Example','https://example.org/jobs','example','2026-12-20T12:00:00Z');
                """)
        }
        let original = try Data(contentsOf: apps)
        let originalCompanion = try Data(contentsOf: boards)
        let workspace = Workspace(directory: folder())
        try workspace.importFiles(applications: apps, boards: boards)
        var role = try XCTUnwrap(try workspace.jobs().first)
        XCTAssertGreaterThan(role.updatedAt, role.createdAt)
        role.status = .rejected
        role.rejectionStage = "After application"
        try workspace.save(role)
        XCTAssertEqual(try workspace.jobs().first?.rejectionStage, role.rejectionStage)
        XCTAssertEqual(try workspace.boards().first?.instructions, "")
        let files = try workspace.export(to: folder())
        let exported = try SQLite(files[0])
        XCTAssertEqual(try exported.rows("SELECT desktop_only FROM applications").first?["desktop_only"], "retained")
        XCTAssertEqual(try SQLite(files[1]).rows("PRAGMA user_version").first?["user_version"], "2")
        XCTAssertEqual(try Data(contentsOf: apps), original)
        XCTAssertEqual(try Data(contentsOf: boards), originalCompanion)
    }
}
