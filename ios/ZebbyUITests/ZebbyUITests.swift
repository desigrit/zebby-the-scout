import XCTest

final class ZebbyUITests: XCTestCase {
    @MainActor
    func testCreateSaveAndFind() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-UITesting"]
        app.launch()
        tap(app.buttons["createDatabase"])
        tap(app.buttons["newPlan"])
        let title = app.textFields["jobTitle"]
        tap(title)
        title.typeText("Design lead")
        tap(app.buttons["saveRole"])
        XCTAssertTrue(app.buttons["role.Design lead"].firstMatch.waitForExistence(timeout: 8))
        tap(app.tabBars.buttons["Settings"])
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 6))
    }

    @MainActor
    func testMoveCarriesScoreAndResume() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-UITesting", "-Seed"]
        app.launch()
        tap(app.buttons["role.Product Manager, AI"].firstMatch)
        tap(app.buttons["roleActions"].firstMatch)
        tap(app.buttons["Move to Applied"].firstMatch)
        XCTAssertTrue(app.navigationBars["Application"].waitForExistence(timeout: 12))
        XCTAssertTrue(app.staticTexts["Resume match"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "93 percent match")).firstMatch.exists)
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Maya Chen")).firstMatch.exists)
        capture("applied")
    }

    @MainActor
    func testSavedAnalysisAndActivity() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-UITesting", "-Seed"]
        app.launch()
        tap(app.buttons["role.Product Manager, AI"].firstMatch)
        XCTAssertTrue(app.staticTexts["Resume match"].waitForExistence(timeout: 8))
        capture("plan")
        tap(app.buttons["Done"].firstMatch)
        tap(app.tabBars.buttons["Applications"])
        tap(app.buttons["activity"])
        XCTAssertTrue(app.navigationBars["Activity"].waitForExistence(timeout: 8))
        capture("activity")
        tap(app.buttons["Done"].firstMatch)
        tap(app.tabBars.buttons["Boards"])
        tap(app.buttons["addBoard"])
        XCTAssertTrue(app.navigationBars["Add board"].waitForExistence(timeout: 8))
    }

    @MainActor private func tap(_ element: XCUIElement) {
        XCTAssertTrue(element.waitForExistence(timeout: 10), "Missing \(element)")
        element.tap()
    }

    @MainActor private func capture(_ title: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = title
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
