import XCTest
@testable import Zebby

final class BoardsTests: XCTestCase {
    private let linkedIn = URL(string: "https://www.linkedin.com/jobs/view/4489133558/?trk=share")!
    private let html = """
        <link rel="canonical" href="https://www.linkedin.com/jobs/view/content-discovery-at-roku-4489133558">
        <main><section class="top-card-layout">
        <h1 class="top-card-layout__title">Senior Product Manager - Content Discovery</h1>
        <div class="topcard__flavor-row"><a class="topcard__org-name-link">Roku</a>
        <span class="topcard__flavor topcard__flavor--bullet">San Jose, CA</span></div>
        <span class="topcard__flavor--bullet topcard__flavor--metadata">200 applicants</span></section>
        <div class="description__text"><section><div class="show-more-less-html__markup">
        <strong>Responsibilities</strong><p>Help viewers find content with recommendations across the home screen.</p>
        <ul><li>Partner with research &amp; design.</li><li>Define success measures.</li></ul>
        </div></section><button>Show more</button></div><article>Other jobs and sign-in prompts</article></main>
        """

    func testLinkedInMatchesPrimaryListingOnly() throws {
        let job = try ListingReader.parse(html, original: linkedIn, destination: linkedIn)
        XCTAssertEqual(job.title, "Senior Product Manager")
        XCTAssertEqual(job.company, "Roku")
        XCTAssertEqual(job.team, "Content Discovery")
        XCTAssertEqual(job.locations, ["San Jose, CA"])
        XCTAssertEqual(job.url, linkedIn.absoluteString)
        XCTAssertTrue(job.description.hasPrefix("Responsibilities"))
        XCTAssertTrue(job.description.contains("• Partner with research & design."))
        XCTAssertTrue(job.description.hasSuffix("Define success measures."))
        let city = html.replacingOccurrences(of: "Content Discovery", with: "San Jose")
        XCTAssertEqual(try ListingReader.parse(city, original: linkedIn, destination: linkedIn).team, "")
    }

    func testLinkedInRejectsDifferentJobAndInterstitial() {
        let different = html.replacingOccurrences(of: "4489133558", with: "111")
        XCTAssertThrowsError(try ListingReader.parse(different, original: linkedIn, destination: linkedIn))
        let redirected = URL(string: "https://linkedin.com/jobs/view/1")!
        XCTAssertThrowsError(try ListingReader.parse(html, original: linkedIn, destination: redirected))
        let signIn = "<main>\(String(repeating: "Sign in to see the listing. ", count: 10))</main>"
        XCTAssertThrowsError(try ListingReader.parse(signIn, original: linkedIn, destination: linkedIn))
    }

    func testJSONLDGraphWithNestedLocationsAndEntities() throws {
        let url = URL(string: "https://jobs.example.org/open/42")!
        let html = """
          <script type="application/ld+json">{"@graph":[{"@type":"Organization"},
          {"@type":["JobPosting"], "hiringOrganization":{"name":"Anemone"}, "title":"Product Manager, Growth",
          "description":"<p>Partner with research &amp; design. Define customer success measures for the new team and work with sales.</p>",
          "jobLocation":[{"address":{"addressLocality":"Seattle","addressRegion":"WA","addressCountry":{"name":"US"}}}],
          "jobLocationType":"TELECOMMUTE"}]}</script>
          """
        let job = try ListingReader.parse(html, original: url, destination: url)
        XCTAssertEqual(job.company, "Anemone")
        XCTAssertEqual(job.title, "Product Manager")
        XCTAssertEqual(job.team, "Growth")
        XCTAssertEqual(job.locations, ["Seattle, WA, US", "Remote"])
        XCTAssertTrue(job.description.contains("research & design."))
    }

    func testNoPrivateSchemesAndNoExpansionOfFilteredSearch() throws {
        for address in ["file:///etc", "http://jobs.example.org", "https://127.0.0.1", "https://test.local",
                        "https://test.example.com:80", "https://person@jobs.example.com", "https://localhost"] {
            XCTAssertNil(CareersPage.publicURL(address))
        }
        XCTAssertEqual(try BoardReader.source("https://job-boards.greenhouse.io/acme/"), .greenhouse("acme"))
        XCTAssertEqual(try BoardReader.source("https://boards.greenhouse.io/embed/job_board?for=acme"), .greenhouse("acme"))
        XCTAssertEqual(try BoardReader.source("https://jobs.eu.lever.co/acme"), .lever("acme", europe: true, filters: []))
        let page = URL(string: "https://jobs.ashbyhq.com/acme?location=Seattle")!
        XCTAssertEqual(try BoardReader.source(page.absoluteString), .careersPage(page))
        XCTAssertEqual(try BoardReader.source("https://www.lifeatcanva.com/en/jobs/?pagesize=50#results"), .smartRecruiters("Canva"))
    }

    func testRejectsIncompleteOrUnsafeFeedAndSkipsUnlistedRoles() throws {
        let green = #"{"jobs":[{"id":42,"title":"PM"}],"meta":{"total":1}}"#
        let source = BoardReader.Feed.greenhouse("acme")
        XCTAssertEqual(try BoardReader.decode(source, data: Data(green.utf8)).first?.title, "PM")
        let truncated = green.replacingOccurrences(of: #"total":1"#, with: #"total":2"#)
        XCTAssertThrowsError(try BoardReader.decode(source, data: Data(truncated.utf8)))
        let invalid = green.replacingOccurrences(of: "42", with: "-1")
        XCTAssertThrowsError(try BoardReader.decode(source, data: Data(invalid.utf8)))

        let lever = #"[{"id":"42","text":"Product manager","hostedUrl":"https://jobs.lever.co/acme/42","categories":{"team":"Growth","location":"Seattle"}}]"#
        let results = try BoardReader.decode(.lever("acme", europe: false, filters: []), data: Data(lever.utf8))
        XCTAssertEqual(results, [Posting(url: "https://jobs.lever.co/acme/42", title: "Product manager", department: "Growth", location: "Seattle")])
        let ashby = #"{"jobs":[{"isListed":false},{"title":"PM","jobUrl":"https://jobs.ashbyhq.com/acme/42"}]}"#
        XCTAssertEqual(try BoardReader.decode(.ashby("acme"), data: Data(ashby.utf8)).count, 1)
        XCTAssertThrowsError(try BoardReader.decode(.ashby("other"), data: Data(ashby.utf8)))
    }

    func testLeverValidatesFiltersAndReadsUntilEmpty() async throws {
        let lever = #"[{"id":"42","text":"Product manager","hostedUrl":"https://jobs.lever.co/acme/42","categories":{"team":"Growth","location":"Seattle"}}]"#
        let source = try BoardReader.source("https://jobs.lever.co/acme?team=Operations")
        XCTAssertThrowsError(try BoardReader.decode(source, data: Data(lever.utf8)))
        let results = try await BoardReader.postings(at: "https://jobs.lever.co/acme?team=Growth") { address in
            XCTAssertTrue(address.contains("team=Growth"))
            let data = address.contains("skip=0") ? lever : "[]"
            return CareersPage(url: URL(string: address)!, data: Data(data.utf8))
        }
        XCTAssertEqual(results.map(\.title), ["Product manager"])
    }

    func testSmartRecruitersPaginationRequiresConsistentCounts() async throws {
        let link = "https://careers.smartrecruiters.com/Canva"
        let results = try await BoardReader.postings(at: link) { requested in
            let offset = requested.hasSuffix("offset=0") ? 0 : 1
            let json = """
                {"offset":\(offset),"totalFound":2,"content":[{"name":"Engineer","id":"\(offset + 1)"}]}
                """
            return CareersPage(url: URL(string: requested)!, data: Data(json.utf8))
        }
        XCTAssertEqual(results.map(\.url), ["https://jobs.smartrecruiters.com/Canva/1", "https://jobs.smartrecruiters.com/Canva/2"])
        do {
            _ = try await BoardReader.postings(at: link) { requested in
                let json = #"{"offset":0,"totalFound":12,"content":[]}"#
                return CareersPage(url: URL(string: requested)!, data: Data(json.utf8))
            }
            XCTFail("Partial results must never replace a complete scan.")
        } catch ListingError.board {}
    }

    func testStructuredCareersPageFollowsRelativeNextLink() async throws {
        let results = try await BoardReader.postings(at: "https://jobs.example.org/page/1") { requested in
            let page = URL(string: requested)!
            let next = requested.hasSuffix("/1") ? "<a rel=next href='/page/2'>Next</a>" : ""
            let source = """
                <script type="application/ld+json">
                [{"@type":"JobPosting","url":"/role/\(page.lastPathComponent)","title":"Product manager"}]
                </script>\(next)
                """
            return CareersPage(url: page, data: Data(source.utf8))
        }
        XCTAssertEqual(results.map(\.url), ["https://jobs.example.org/role/1", "https://jobs.example.org/role/2"])
    }

    func testCachedDecisionsSurviveURLChangesAndNeedNoModel() throws {
        let saved = Board(instructions: "Remote only", known: ["greenhouse:acme:1": false, "greenhouse:acme:2": true])
        let roles = [Posting(url: "https://job-boards.greenhouse.io/acme/jobs/1?src=foo"),
                     Posting(url: "https://boards.greenhouse.io/acme/jobs/2")]
        let filter = try BoardFilter(board: saved, postings: roles, provider: .offline)
        XCTAssertEqual(filter.batches, 0)
        XCTAssertEqual(filter.postings.map(\.matches), [false, true])
    }

    func testModelAnswersMustExactlyMatchTheRequestedRoles() throws {
        let response = #"{"decisions":{"r1":true,"r0":false}}"#
        XCTAssertEqual(try BoardFilter.decode(response, ids: ["r0", "r1"]), [false, true])
        XCTAssertThrowsError(try BoardFilter.decode(response, ids: ["r1", "r2"]))
        XCTAssertThrowsError(try BoardFilter.decode(#"{"decisions":{"r1":1}}"#, ids: ["r1"]))
        let board = Board(instructions: "Seattle roles")
        XCTAssertThrowsError(try BoardFilter(board: board, postings: [Posting(url: "https://jobs.example.org/role")], provider: .offline))
    }
}
