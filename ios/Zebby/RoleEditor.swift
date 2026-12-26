import SwiftUI

struct RoleEditor: View {
    let initial: Job
    let saved: (Job) -> Void
    @Environment(Ledger.self) private var ledger
    @Environment(\.dismiss) private var dismiss
    @Environment(\.palette) private var palette
    @State private var draft: Job
    @State private var location = ""
    @State private var reading = false
    @State private var choosing = false
    @State private var discard = false
    @State private var message: String?
    @State private var previousSummary = ""
    @State private var fetch: Task<Void, Never>?
    @FocusState private var enteringLocation: Bool

    init(initial: Job, saved: @escaping (Job) -> Void) {
        self.initial = initial
        self.saved = saved
        _draft = State(initialValue: initial)
    }
    private var isNew: Bool { !ledger.jobs.contains { $0.id == initial.id } }
    private var dirty: Bool { draft != initial || !location.isEmpty }
    private var title: String {
        if draft.plan { return isNew ? "New plan" : "Edit plan" }
        return isNew ? "Add application" : "Edit application"
    }

    var body: some View {
        NavigationStack {
            Form {
                listing
                role
                if !draft.plan { application }
                resume
                Section("Job description") {
                    TextField("Paste a job description", text: $draft.description, axis: .vertical)
                        .lineLimit(4...14).accessibilityIdentifier("description")
                }
                if !draft.plan {
                    Section("Notes") {
                        TextField("Contacts, next steps or reminders", text: $draft.notes, axis: .vertical).lineLimit(3...12)
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollContentBackground(.hidden).background(palette.canvas)
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { if dirty { discard = true } else { dismiss() } }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save).disabled(reading).accessibilityIdentifier("saveRole")
                }
            }
            .interactiveDismissDisabled(dirty)
            .confirmationDialog("Discard changes?", isPresented: $discard, titleVisibility: .visible) {
                Button("Discard", role: .destructive) { dismiss() }
            }
            .modifier(ResumePicker(presented: $choosing) { draft.resumeID = $0.id })
            .reportErrors($message)
            .onAppear {
                if isNew && draft.plan { previousSummary = (try? ledger.store.lastOverview()) ?? "" }
            }
            .onDisappear { fetch?.cancel() }
        }
    }

    private var listing: some View {
        Section {
            HStack {
                TextField("Listing link", text: $draft.url)
                    .textInputAutocapitalization(.never).keyboardType(.URL).autocorrectionDisabled()
                    .disabled(reading).submitLabel(.go)
                    .onSubmit { if !draft.url.isEmpty { read() } }
                if draft.url.isEmpty {
                    PasteButton(payloadType: String.self) { strings in
                        draft.url = strings.first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    }.labelStyle(.iconOnly).buttonBorderShape(.circle)
                }
            }
            if reading {
                HStack {
                    ProgressView()
                    Text("Reading posting").foregroundStyle(.secondary)
                    Spacer()
                    Button("Stop") { fetch?.cancel() }
                }
            } else if !draft.url.isEmpty {
                Button("Fill from listing", systemImage: "text.viewfinder", action: read)
            }
        } footer: {
            Text("Use a public link, including LinkedIn, to fill empty fields.")
        }
    }

    private var role: some View {
        Section("Role") {
            TextField("Company", text: $draft.company).accessibilityIdentifier("company")
            TextField("Job title", text: $draft.title).accessibilityIdentifier("jobTitle")
            TextField("Team", text: $draft.team)
            ForEach(draft.locations, id: \.self) { place in
                HStack {
                    Text(place)
                    Spacer()
                    Button("Remove \(place)", systemImage: "minus.circle") { draft.locations.removeAll { $0 == place } }
                        .buttonStyle(.borderless).labelStyle(.iconOnly)
                }
            }
            HStack {
                TextField("Add location", text: $location).focused($enteringLocation)
                    .onSubmit { addPlace(); enteringLocation = true }
                Button("Add location", systemImage: "plus.circle.fill") { addPlace(); enteringLocation = true }
                    .buttonStyle(.borderless).labelStyle(.iconOnly).disabled(location.isEmpty)
            }
        }
    }

    private var application: some View {
        Section("Application") {
            if draft.appliedDate != nil {
                DatePicker("Applied", selection: Binding(get: { draft.appliedDate ?? Date() }, set: { draft.appliedDate = $0 }),
                           displayedComponents: .date)
                Button("Clear date") { draft.appliedDate = nil }
            } else {
                Button("Set application date") { draft.appliedDate = Date() }
            }
            Picker("Status", selection: Binding(get: { draft.status }, set: { draft.setStage($0) })) {
                ForEach(JobStatus.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            if draft.status == .interview {
                Picker("Interview", selection: $draft.interviewType) {
                    Text("Unspecified").tag("")
                    ForEach(Job.interviewTypes, id: \.self) { Text($0).tag($0) }
                }
            }
            if draft.status == .rejected {
                Picker("Stage", selection: $draft.rejectionStage) {
                    Text("Unspecified").tag("")
                    ForEach(Job.rejectionStages, id: \.self) { Text($0).tag($0) }
                }
            }
            if draft.explanation.isEmpty {
                if let value = draft.score {
                    Stepper("Match \(value)%", value: Binding(get: { value }, set: { draft.score = $0 }), in: 0...100)
                    Button("Clear match") { draft.score = nil }
                } else { Button("Set match manually") { draft.score = 50 } }
            }
        }
    }

    private var resume: some View {
        Section {
            if !ledger.resumes.isEmpty {
                Picker("Resume", selection: $draft.resumeID) {
                    Text("None").tag(nil as String?)
                    ForEach(ledger.resumes) { file in Text(file.name).tag(Optional(file.id)) }
                }
            }
            Button("Add resume", systemImage: "doc.badge.plus") { choosing = true }
            if draft.plan {
                TextField("Current summary", text: $draft.currentOverview, axis: .vertical).lineLimit(2...8)
                if draft.currentOverview.isEmpty, !previousSummary.isEmpty {
                    Button("Use previous summary") { draft.currentOverview = previousSummary }
                }
            }
        } header: { Text("Your resume") } footer: {
            if AnalysisEngine.autoMatch {
                Text("Matching runs on save with \(AnalysisEngine.providerName) when a resume and description are available.")
            } else {
                Text("Choose a PDF, Word document or text file up to 10 MB.")
            }
        }
    }

    private func addPlace() {
        let place = location.trimmingCharacters(in: .whitespacesAndNewlines)
        if !place.isEmpty && !draft.locations.contains(where: { $0.caseInsensitiveCompare(place) == .orderedSame }) {
            draft.locations.append(place)
        }
        location = ""
    }

    private func read() {
        guard !reading else { return }
        reading = true
        fetch = Task {
            defer { reading = false }
            do {
                let listing = try await ListingReader.read(draft.url)
                try Task.checkCancellation()
                draft.fillGaps(from: listing)
            } catch { if !Task.isCancelled { message = error.localizedDescription } }
        }
    }

    private func save() {
        addPlace()
        draft.url = draft.url.trimmingCharacters(in: .whitespacesAndNewlines)
        if !initial.explanation.isEmpty &&
            (draft.description != initial.description || draft.resumeID != initial.resumeID ||
             draft.currentOverview != initial.currentOverview || draft.url != initial.url) {
            draft.score = nil
            draft.explanation = ""
        }
        do {
            try ledger.save(draft, auto: true)
            dismiss()
            saved(draft)
        } catch { message = error.localizedDescription }
    }
}
