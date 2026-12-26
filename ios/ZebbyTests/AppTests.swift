import XCTest
@testable import Zebby

final class AppTests: XCTestCase {
    func testActivityKeepsAppliedDay() {
        let day = Date()
        let item = Job(plan: false, appliedDate: day, status: .offer, score: 87)
        let rows = Activity([item, Job(plan: false, appliedDate: nil)], today: day)
        XCTAssertEqual(rows.days.count, 30)
        XCTAssertEqual(rows.days.last?.counts[.offer], 1)
        XCTAssertEqual(rows.recent, 1)
        XCTAssertEqual(rows.average, 87)
    }

    @MainActor func testLogoPackAndLookup() {
        XCTAssertNotNil(Zebra.image)
        XCTAssertNotNil(LogoCatalog.shared.logo(for: "Figma, Inc."))
        XCTAssertNil(LogoCatalog.shared.logo(for: "Zebby test employer 123"))
    }

    func testOfflineMatchPreservesTailoredWording() throws {
        var job = Job(description: "Design systems and research", overview: "My revised summary",
                      themes: [Recommendation(text: "Accessibility")])
        job.apply(try KeywordMatch.compare(job: job.description, resume: "Design systems"))
        XCTAssertNotNil(job.score)
        XCTAssertEqual(job.overview, "My revised summary")
        XCTAssertEqual(job.themes.first?.text, "Accessibility")
    }

    func testListingCannotOverwriteAnEdit() {
        var draft = Job(company: "Studio", locations: ["Boston"])
        draft.fillGaps(from: Job(company: "Other", title: "Designer", locations: ["Austin"], description: "Design systems"))
        XCTAssertEqual(draft.company, "Studio")
        XCTAssertEqual(draft.locations, ["Boston"])
        XCTAssertEqual(draft.title, "Designer")
        XCTAssertEqual(draft.description, "Design systems")
    }

    func testOnlyNewerIOSPreviewsAreOffered() {
        let releases = ["v2.14.2", "android-v0.4.6", "ios-v0.1.1", "ios-v0.1.12", "ios-v0.2.0-rc"]
            .map { PreviewRelease(tag_name: $0, draft: false) } + [PreviewRelease(tag_name: "ios-v1.0.0", draft: true)]
        XCTAssertEqual(PreviewRelease.update(from: "0.1.0", in: releases)?.lastPathComponent, "ios-v0.1.12")
        XCTAssertNil(PreviewRelease.update(from: "0.1.12", in: releases))
    }
}
