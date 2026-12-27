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
        tap(app.buttons["dock.Settings"])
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
        tap(app.buttons["dock.Applications"])
        tap(app.buttons["activity"])
        XCTAssertTrue(app.navigationBars["Activity"].waitForExistence(timeout: 8))
        capture("activity")
        tap(app.buttons["Done"].firstMatch)
        tap(app.buttons["dock.Boards"])
        tap(app.buttons["addBoard"])
        XCTAssertTrue(app.navigationBars["Add board"].waitForExistence(timeout: 8))
    }

    @MainActor
    func testApplicationAndBoardEditors() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-UITesting", "-Seed"]
        app.launch()
        tap(app.buttons["dock.Applications"])
        tap(app.buttons["newApplication"])
        let role = app.textFields["jobTitle"]
        XCTAssertTrue(app.textFields["listingLink"].waitForExistence(timeout: 8))
        XCTAssertTrue(role.waitForExistence(timeout: 8))
        XCTAssertLessThan(app.textFields["listingLink"].frame.minY, role.frame.minY)
        tap(role)
        role.typeText("Research lead")
        capture("application-focus")
        tap(app.buttons["saveRole"])
        XCTAssertTrue(app.buttons["role.Research lead"].firstMatch.waitForExistence(timeout: 10))
        tap(app.buttons["dock.Boards"])
        tap(app.buttons["addBoard"])
        let link = app.textFields["boardLink"]
        tap(link)
        XCTAssertFalse(app.buttons["saveBoard"].isEnabled)
        link.typeText("https://figma.com/careers")
        tap(app.buttons["Fill company"])
        XCTAssertTrue(app.buttons["saveBoard"].isEnabled)
        capture("board-focus")
        tap(app.buttons["Cancel"].firstMatch)
        tap(app.buttons["Discard"].firstMatch)
        XCTAssertTrue(app.buttons["addBoard"].waitForExistence(timeout: 8))
    }

    @MainActor
    func testSampleWorkspaceAndCompactDock() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-UITesting", "-motion", "NO"]
        app.launch()
        tap(app.buttons["sampleWorkspace"])
        XCTAssertTrue(app.buttons["role.Product Manager, AI"].firstMatch.waitForExistence(timeout: 10))
        let titles = ["Plan", "Applications", "Boards", "Settings"]
        for title in titles {
            let button = app.buttons["dock." + title]
            XCTAssertTrue(button.exists)
            XCTAssertEqual(button.label, title)
            XCTAssertGreaterThanOrEqual(button.frame.width, 44)
            XCTAssertGreaterThanOrEqual(button.frame.height, 44)
            XCTAssertLessThanOrEqual(button.frame.height, 54)
        }
        for title in ["Boards", "Settings", "Applications", "Plan"] {
            let button = app.buttons["dock." + title]
            tap(button)
            XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 8))
            XCTAssertTrue(button.isSelected)
            if app.tabBars.firstMatch.exists { XCTAssertFalse(app.tabBars.firstMatch.isHittable) }
        }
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
