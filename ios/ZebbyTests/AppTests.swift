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

    func testLogoPackAndLookup() {
        XCTAssertNotNil(LogoCatalog.shared.logo(for: "Figma, Inc."))
        XCTAssertNil(LogoCatalog.shared.logo(for: "Zebby test employer 123"))
    }

    func testOnlyNewerIOSPreviewsAreOffered() {
        let releases = ["v2.14.2", "android-v0.4.6", "ios-v0.1.1", "ios-v0.1.12", "ios-v0.2.0-rc"]
            .map { PreviewRelease(tag_name: $0, draft: false) } + [PreviewRelease(tag_name: "ios-v1.0.0", draft: true)]
        XCTAssertEqual(PreviewRelease.update(from: "0.1.0", in: releases)?.lastPathComponent, "ios-v0.1.12")
        XCTAssertNil(PreviewRelease.update(from: "0.1.12", in: releases))
    }
}
