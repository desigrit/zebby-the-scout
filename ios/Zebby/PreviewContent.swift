#if DEBUG
import SwiftUI

#if targetEnvironment(simulator)
struct SampleWorkspaceButton: View {
    @Environment(Ledger.self) private var ledger

    var body: some View {
        Button {
            Task {
                do { try await PreviewContent.createSample(in: ledger) }
                catch { ledger.error = error.localizedDescription }
            }
        } label: {
            Label("Try sample workspace", systemImage: "sparkles")
                .frame(minHeight: 44)
        }
        .disabled(ledger.busy)
        .accessibilityIdentifier("sampleWorkspace")
    }
}
#endif

enum PreviewContent {
    @MainActor static func createSample(in ledger: Ledger) async throws {
        try await ledger.install(name: "Sample workspace") { store in
            try populate(store)
        }
    }

    @MainActor static func load(in ledger: Ledger) async throws -> Destination {
        let args = ProcessInfo.processInfo.arguments
        guard args.contains("-UITesting"), args.contains("-Seed") else { return .plans }
        if ledger.current == nil {
            try await createSample(in: ledger)
        }
        guard let screen = args.firstIndex(of: "-Screen"), screen + 1 < args.count else { return .plans }
        switch args[screen + 1] {
        case "applications": return .applications
        case "boards": return .boards
        case "settings": return .settings
        default: return .plans
        }
    }

    private static func populate(_ store: Workspace) throws {
        let calendar = Calendar.current
        let now = Date()
        func date(_ daysAgo: Int) -> Date {
            calendar.date(byAdding: .day, value: -daysAgo, to: now) ?? now
        }
        let summary = "Product manager building collaboration tools for creative teams."
        let text = """
            Maya Chen
            \(summary)

            Led the launch of AI search across a library of design assets. Partnered with design,
            engineering and research to evaluate prototypes with 24 creative teams. Improved
            search success by 18% and cut time to first result by 30%.

            Built a roadmap for sharing and review. Ran experiments on onboarding, bringing
            activation up 12% across three platforms.
            """
        let resume = try store.addResume(name: "Maya Chen · Product.txt", mime: "text/plain", data: Data(text.utf8))
        let plans = [
            ("Figma", "Product Manager, AI", "Design tools", 93, 0),
            ("Linear", "Product Lead, Growth", "Activation", 88, 0),
            ("Airbnb", "Senior Product Manager", "Guest experience", 83, 0),
            ("Notion", "Product Manager, Search", "Knowledge", 78, 1),
            ("Spotify", "Product Lead, Discovery", "Personalization", 90, 3),
            ("Google", "Group Product Manager", "Workspace", 85, 4),
            ("Stripe", "Senior PM, Platform", "Developer experience", 80, 6),
            ("Dropbox", "Product Lead, Sharing", "Collaboration", 86, 10),
            ("Netflix", "Product Manager, Ads", "Advertising", 72, 14)
        ]
        let today = calendar.startOfDay(for: now)
        let elapsed = now.timeIntervalSince(today)
        var order: [(String, String)] = []
        for (index, item) in plans.enumerated() {
            let (company, title, team, score, days) = item
            let created = date(days + 1)
            var job = Job(company: company, title: title, team: team,
                          locations: ["San Francisco", "New York"],
                          url: "https://jobs.example.org/\(company.lowercased())/\(index)",
                          description: "Work with design, research and engineering to turn customer insights into a roadmap for \(team.lowercased()). Define success metrics, evaluate prototypes and lead launches.",
                          resumeID: resume.id, score: score, currentOverview: summary, createdAt: created)
            if index == 0 {
                job.description = "Build AI features that help designers find, reuse and adapt assets. Partner with research and engineering to evaluate quality, run experiments and define the product roadmap."
                job.explanation = "Your AI search launch and research with 24 creative teams show direct experience with design workflows. Add how you measured the quality of AI results."
                job.overview = "Product manager who launched AI search for creative teams and improved search success by 18%."
                job.rationale = "The opening sentence connects a specific AI launch to a measurable improvement for designers."
                job.keywords = [
                    Recommendation(text: "AI search", importance: 96),
                    Recommendation(text: "Product roadmap", importance: 91),
                    Recommendation(text: "User research", importance: 86),
                    Recommendation(text: "Experimentation", importance: 82),
                    Recommendation(text: "Design systems", importance: 77),
                    Recommendation(text: "Quality metrics", importance: 74)
                ]
                job.themes = [
                    Recommendation(text: "Launch AI tools for designers", importance: 97),
                    Recommendation(text: "Define quality with research partners", importance: 88),
                    Recommendation(text: "Measure adoption after launch", importance: 81)
                ]
            } else {
                job.explanation = "Your work on collaboration tools and onboarding fits the team’s focus on \(team.lowercased()). Include a decision you changed after a customer interview."
            }
            try store.save(job)
            let modified = days == 0 ? today.addingTimeInterval(elapsed / Double(index + 1)) : date(days)
            order.append((modified.timestamp, job.id))
        }
        try store.write { db in
            for (modified, id) in order {
                try db.run("UPDATE plans SET updated_at=? WHERE id=?", [modified, id])
            }
        }

        let applications: [(String, String, Int, JobStatus, Int)] = [
            ("Figma", "Product Lead, FigJam", 92, .interview, 0),
            ("Linear", "Product Manager, Core", 88, .applied, 0),
            ("Airbnb", "Senior PM, Hosting", 83, .heardBack, 0),
            ("Notion", "Product Lead, Mobile", 87, .interview, 1),
            ("Spotify", "Product Manager, Music", 79, .applied, 1),
            ("Google", "Group PM, Maps", 75, .rejected, 3),
            ("Dropbox", "Senior PM, Desktop", 89, .applied, 3),
            ("Stripe", "Product Lead, Billing", 86, .heardBack, 4),
            ("Netflix", "PM, Discovery", 81, .interview, 4),
            ("Microsoft", "Principal PM, Copilot", 93, .applied, 4),
            ("Meta", "Product Lead, Reels", 73, .applied, 5),
            ("Pinterest", "Senior PM, Shopping", 72, .rejected, 7),
            ("Adobe", "Product Manager, Firefly", 91, .heardBack, 8),
            ("GitHub", "PM, Developer Tools", 87, .applied, 8),
            ("Asana", "Product Lead, Teams", 90, .interview, 10),
            ("Atlassian", "Senior PM, Jira", 83, .applied, 11),
            ("Canva", "PM, Design Systems", 91, .offer, 11),
            ("Apple", "Product Manager, Photos", 87, .heardBack, 11),
            ("Shopify", "Product Lead, Checkout", 77, .applied, 14),
            ("Slack", "Senior PM, Channels", 85, .applied, 15),
            ("Uber", "PM, Rider Experience", 72, .rejected, 16),
            ("Duolingo", "Product Lead, Learning", 79, .heardBack, 16),
            ("Reddit", "Product Manager, Search", 88, .applied, 18),
            ("Zoom", "Product Lead, Meetings", 76, .interview, 20),
            ("Salesforce", "Product Manager, CRM", 71, .rejected, 20),
            ("Amazon", "Senior PM, Alexa", 80, .applied, 21),
            ("Lyft", "PM, Marketplace", 83, .heardBack, 24),
            ("Twitch", "Product Lead, Creators", 80, .applied, 25),
            ("Figma", "Product Manager, Slides", 86, .applied, 25),
            ("Notion", "Product Manager, Mail", 85, .rejected, 28)
        ]
        for (index, item) in applications.enumerated() {
            let (company, title, score, status, days) = item
            let applied = date(days)
            let job = Job(plan: false, company: company, title: title, locations: ["Remote"],
                          description: "Work closely with product designers and engineers to launch new collaboration features at \(company).",
                          notes: status == .interview ? "Prepare the search launch case study and two questions about the team." : "",
                          appliedDate: applied, status: status,
                          rejectionStage: status == .rejected ? "After application" : "",
                          interviewType: status == .interview ? (index == 0 ? "Pre-loop" : "Recruiter screen") : "",
                          resumeID: resume.id, score: score, createdAt: applied.addingTimeInterval(-Double(index)))
            try store.save(job)
        }

        for (index, item) in plans.prefix(3).enumerated() {
            let base = "https://jobs.example.org/" + item.0.lowercased()
            let board = Board(company: item.0, url: base, instructions: index == 0 ? "Product management roles" : "")
            try store.save(board)
            let old = Posting(url: base + "/payments", title: "Product Manager, Payments", department: "Product", location: "Seattle")
            let fresh = Posting(url: base + "/\(index)", title: item.1, department: item.2, location: "New York")
            var listings = [old, fresh]
            if index == 1 {
                listings.append(Posting(url: base + "/integrations", title: "Product Manager, Integrations",
                                        department: "Platform", location: "Remote"))
            }
            try store.record([old], for: board)
            try store.record(listings, for: board)
            try store.write(boards: true) { db in
                let checked = now.addingTimeInterval(-Double([120, 900, 3600][index]))
                try db.run("UPDATE boards SET last_checked_at=?,created_at=? WHERE id=?",
                           [checked.timestamp, date(15 - index).timestamp, board.id])
            }
        }
    }
}
#endif
