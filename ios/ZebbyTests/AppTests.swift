import XCTest
import UIKit
@testable import Zebby

final class AppTests: XCTestCase {
    @MainActor func testDockAssetsAndTouchTargets() {
        XCTAssertEqual(Destination.allCases.map(\.rawValue), ["Plan", "Applications", "Boards", "Settings"])
        for item in Destination.allCases {
            XCTAssertNotNil(UIImage(named: item.icon), item.rawValue)
        }
        for width: CGFloat in [268, 323, 350, 408] {
            for label: CGFloat in [27, 78, 165, 320] {
                let metrics = DockMetrics(width: width, labelWidth: label)
                XCTAssertGreaterThanOrEqual(metrics.base, 44)
                XCTAssertEqual(metrics.base * 3 + metrics.width(selected: true), width, accuracy: 0.01)
                if metrics.showsLabel {
                    XCTAssertGreaterThanOrEqual(metrics.width(selected: true), 44 + label)
                }
            }
        }
        XCTAssertTrue(DockMetrics(width: 268, labelWidth: 78).showsLabel)
        XCTAssertFalse(DockMetrics(width: 268, labelWidth: 165).showsLabel)
    }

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
