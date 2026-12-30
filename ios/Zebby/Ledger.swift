import SwiftUI
import UniformTypeIdentifiers

extension Job {
    var role: String { title.isEmpty ? (plan ? "Untitled plan" : "Untitled application") : title }
    var stage: String {
        guard status == .interview && !interviewType.isEmpty else { return status.rawValue }
        return interviewType == "Custom" ? customInterviewType : interviewType
    }
    var hasInput: Bool { !description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && resumeID != nil }

    mutating func setStage(_ next: JobStatus, detail: String = "") {
        if next != .declined { declinedFrom = "" }
        else if status != .declined {
            switch status {
            case .interview: declinedFrom = interviewType.isEmpty ? status.rawValue : interviewType
            case .rejected:
                declinedFrom = ["After recruiter screen": "Recruiter screen", "After pre-loop": "Pre-loop",
                                "After full loop": "Full loop"][rejectionStage] ?? JobStatus.applied.rawValue
            default: declinedFrom = status.rawValue
            }
        }
        status = next
        interviewType = next == .interview ? detail : ""
        rejectionStage = next == .rejected ? detail : ""
    }

    mutating func setCustomInterview(_ text: String) {
        let name = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard name.utf16.count <= 60, name.rangeOfCharacter(from: .newlines) == nil else { return }
        if name.isEmpty && interviewType == "Custom" { interviewType = "" }
        if !name.isEmpty && customInterviewType.isEmpty { setStage(.interview, detail: "Custom") }
        customInterviewType = name
    }

    mutating func fillGaps(from listing: Job) {
        if title.isEmpty { title = listing.title }
        if company.isEmpty { company = listing.company }
        if team.isEmpty { team = listing.team }
        if locations.isEmpty { locations = listing.locations }
        if description.isEmpty { description = listing.description }
    }

    mutating func apply(_ result: AnalysisResult) {
        score = result.score
        explanation = result.explanation
        keywords = result.keywords.map { Recommendation(text: $0.text, importance: $0.importance) }
        // An offline keyword refresh has no replacement summary or themes.
        if !result.overview.isEmpty {
            themes = result.themes.map { Recommendation(text: $0.text, importance: $0.importance) }
            overview = result.overview
            rationale = result.overviewRationale
        }
    }
}

struct Library: Identifiable, Hashable {
    let url: URL
    var id: String { url.lastPathComponent }
    var name: String { UserDefaults.standard.string(forKey: "name.\(id)") ?? "My job search" }
}

@MainActor @Observable final class Ledger {
    let root: URL
    private(set) var store: Workspace
    private(set) var current: Library?
    var libraries: [Library] = []
    var jobs: [Job] = []
    var boards: [Board] = []
    var resumes: [Resume] = []
    var error: String?
    var busy = false
    var celebration: UUID?
    private(set) var matching: [String: Task<Void, Never>] = [:]

    init() {
        var base = URL.applicationSupportDirectory.appending(path: "Workspaces", directoryHint: .isDirectory)
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-UITesting") {
            base = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        }
        #endif
        root = base
        store = Workspace(directory: base)
        do {
            try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
            let folders = try FileManager.default.contentsOfDirectory(at: base, includingPropertiesForKeys: nil)
            libraries = folders.filter { Workspace(directory: $0).exists }.map { Library(url: $0) }
                .sorted { $0.name < $1.name }
            let active = UserDefaults.standard.string(forKey: "activeLibrary")
            if let chosen = libraries.first(where: { $0.id == active }) ?? libraries.first {
                try open(chosen)
            }
        } catch { self.error = error.localizedDescription }
    }

    func open(_ library: Library) throws {
        guard matching.isEmpty, !busy else { throw WorkspaceError("Finish or cancel the current task before switching workspaces.") }
        let candidate = Workspace(directory: library.url)
        let (jobs, boards, resumes) = try (candidate.jobs(), candidate.boards(), candidate.resumes())
        store = candidate
        self.jobs = jobs
        self.boards = boards
        self.resumes = resumes
        current = library
        UserDefaults.standard.set(library.id, forKey: "activeLibrary")
    }

    func install(files: [URL] = [], name: String = "My job search",
                 populate: (@Sendable (Workspace) throws -> Void)? = nil) async throws {
        guard !busy, matching.isEmpty else { throw WorkspaceError("Finish or cancel the current task first.") }
        let library = Library(url: root.appending(path: UUID().uuidString, directoryHint: .isDirectory))
        let fresh = Workspace(directory: library.url)
        busy = true
        defer { busy = false }
        let title = try await Task.detached(priority: .userInitiated) {
            if files.isEmpty {
                try fresh.create()
                try populate?(fresh)
                return name
            }
            let accessed = files.filter { $0.startAccessingSecurityScopedResource() }
            defer { accessed.forEach { $0.stopAccessingSecurityScopedResource() } }
            let companion = files.first { $0.deletingPathExtension().lastPathComponent.lowercased().hasSuffix("-boards") }
            guard files.count <= 2, files.count == 1 || companion != nil,
                  let app = files.first(where: { $0 != companion }) else {
                throw WorkspaceError("Choose one Applications file and, optionally, its companion ending in -boards.sqlite.")
            }
            try fresh.importFiles(applications: app, boards: companion)
            return app.deletingPathExtension().lastPathComponent
        }.value
        var uniqueName = title
        var n = 1
        while libraries.contains(where: { $0.name == uniqueName }) {
            n += 1
            uniqueName = "\(title) \(n)"
        }
        UserDefaults.standard.set(uniqueName, forKey: "name.\(library.id)")
        busy = false
        try open(library)
        libraries.append(library)
    }

    func refresh() throws {
        let snapshot = try (store.jobs(), store.boards(), store.resumes())
        (jobs, boards, resumes) = snapshot
    }

    func save(_ job: Job, auto: Bool = false) throws {
        guard matching[job.id] == nil else { throw WorkspaceError("Cancel this match before editing the role.") }
        let previous = jobs.first { $0.id == job.id }
        try store.save(job)
        try refresh()
        if !job.plan && job.status == .offer && previous?.status != .offer {
            celebration = UUID()
        }
        if auto && AnalysisEngine.autoMatch && job.hasInput && job.score == nil {
            match(job)
        }
    }

    func text(for job: Job) async throws -> String {
        guard let resume = resumes.first(where: { $0.id == job.resumeID }) else {
            throw WorkspaceError("Choose a resume first.")
        }
        let data = try store.resumeData(resume)
        return try await ResumeDocument.text(data: data, name: resume.name)
    }

    func match(_ source: Job) {
        guard matching[source.id] == nil else { return }
        let provider = AnalysisEngine.provider
        matching[source.id] = Task {
            defer { matching[source.id] = nil }
            do {
                let text = try await self.text(for: source)
                try Task.checkCancellation()
                guard provider == AnalysisEngine.provider else { throw WorkspaceError("The analysis method changed. Start a new match.") }
                let result = try await AnalysisEngine.analyze(job: source.description, resume: text,
                                                              summary: source.currentOverview, plan: source.plan)
                try Task.checkCancellation()
                guard var job = jobs.first(where: { $0.id == source.id }) else { return }
                job.apply(result)
                try store.save(job)
                try refresh()
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }

    func addResume(_ url: URL) async throws -> Resume {
        let currentStore = store
        let resume = try await Task.detached(priority: .userInitiated) {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let info = try url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])
            guard let size = info.fileSize, size <= 10_485_760 else { throw WorkspaceError("Choose a resume up to 10 MB.") }
            let data = try Data(contentsOf: url)
            _ = try await ResumeDocument.text(data: data, name: url.lastPathComponent)
            return try currentStore.addResume(name: url.lastPathComponent,
                                              mime: info.contentType?.preferredMIMEType ?? "application/octet-stream", data: data)
        }.value
        guard store === currentStore else { throw WorkspaceError("Return to the previous workspace to use this resume.") }
        resumes = try store.resumes()
        return resume
    }
}
