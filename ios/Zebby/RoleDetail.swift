import SwiftUI

struct RoleDetail: View {
    let id: String
    let closable: Bool
    let close: () -> Void
    let didApply: (String) -> Void
    @Environment(Ledger.self) private var ledger
    @Environment(\.palette) private var palette
    @State private var editing = false
    @State private var revising = false
    @State private var deleting = false
    @State private var replacing = false
    @State private var exporting = false
    @State private var share: FileBundle?
    @State private var message: String?
    @State private var showingAll = false
    @State private var copied: String?
    @State private var applied = false

    private var matching: Bool { ledger.matching[id] != nil }

    var body: some View {
        if let job = ledger.jobs.first(where: { $0.id == id }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    header(job)
                    if !job.plan { progress(job) }
                    if job.score != nil || matching { matchSummary(job) }
                    materials(job)
                    if job.score == nil && !matching { matchButton(job) }
                    if !job.keywords.isEmpty { suggestions("ATS keywords", job.keywords) }
                    if !job.themes.isEmpty { suggestions("Resume themes", job.themes) }
                    if !job.overview.isEmpty { overview(job) }
                    if !job.notes.isEmpty { block("Notes", job.notes) }
                    if job.plan {
                        Button { move(job) } label: { Label("Move to Applied", systemImage: "briefcase.fill") }
                            .buttonStyle(PrimaryAction()).disabled(matching || applied)
                            .accessibilityIdentifier("moveToApplied")
                    }
                }
                .frame(maxWidth: 660, alignment: .leading).padding(22).frame(maxWidth: .infinity)
            }
            .background(palette.canvas)
            .navigationTitle(job.plan ? "Plan" : "Application").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if closable {
                    ToolbarItem(placement: .cancellationAction) { Button("Done", action: close) }
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button("Edit") { editing = true }.disabled(matching)
                    Menu {
                        if job.plan {
                            Button("Move to Applied", systemImage: "briefcase") { move(job) }.disabled(applied)
                            Button("Edit analysis", systemImage: "square.and.pencil") { revising = true }
                        }
                        Button("Delete", systemImage: "trash", role: .destructive) { deleting = true }
                    } label: { Label("More", systemImage: "ellipsis") }
                    .disabled(matching).accessibilityIdentifier("roleActions")
                }
            }
            .sheet(isPresented: $editing) { RoleEditor(initial: job) { _ in } }
            .sheet(isPresented: $revising) { AnalysisEditor(job: job) }
            .sheet(item: $share) { ShareFiles(urls: $0.urls) }
            .confirmationDialog("Delete \(job.role)?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete", role: .destructive) {
                    do { try ledger.store.delete(job); try ledger.refresh(); close() }
                    catch { message = error.localizedDescription }
                }
            }
            .confirmationDialog("Replace this analysis and its edits?", isPresented: $replacing, titleVisibility: .visible) {
                Button("Analyze again") { ledger.match(job) }
            }
            .reportErrors($message)
            .onChange(of: ledger.error) {
                if let error = ledger.error, closable { message = error; ledger.error = nil }
            }
            .task(id: copied) {
                guard copied != nil else { return }
                do { try await Task.sleep(for: .seconds(1.4)); copied = nil } catch {}
            }
        }
    }

    private func header(_ job: Job) -> some View {
        HStack(alignment: .top, spacing: 14) {
            EmployerIcon(company: job.company)
            VStack(alignment: .leading, spacing: 5) {
                Text(job.role).font(.title2.bold()).fixedSize(horizontal: false, vertical: true)
                Text([job.company, job.team].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.headline).foregroundStyle(.secondary)
                if !job.locations.isEmpty {
                    Text(job.locations.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                }
            }
        }
    }

    private func progress(_ job: Job) -> some View {
        VStack(alignment: .leading) {
            StatusMenu(job: job)
            if let date = job.appliedDate {
                Text("Applied \(date.formatted(date: .long, time: .omitted))").foregroundStyle(.secondary)
            }
            if !job.rejectionStage.isEmpty { Text(job.rejectionStage) }
        }
    }

    private func materials(_ job: Job) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let url = CareersPage.publicURL(job.url) { Link("Open listing", destination: url) }
            if !job.description.isEmpty {
                DisclosureGroup("Job description", isExpanded: $showingAll) {
                    Text(job.description).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
                }.frame(minHeight: 44)
            }
            if let resume = ledger.resumes.first(where: { $0.id == job.resumeID }) {
                Label(resume.name, systemImage: "doc.text").font(.subheadline).foregroundStyle(.secondary)
            }
            if !job.currentOverview.isEmpty {
                DisclosureGroup("Current summary") { Text(job.currentOverview).textSelection(.enabled).padding(.top, 8) }
            }
        }
    }

    private func matchSummary(_ job: Job) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Resume match").font(.headline)
                Spacer()
                if let score = job.score { Score(value: score) }
            }
            if !job.explanation.isEmpty {
                DisclosureGroup("Why this score") {
                    Text(job.explanation).textSelection(.enabled).padding(.top, 8)
                }.frame(minHeight: 44)
            }
            matchButton(job)
        }.padding(18).background(palette.paper, in: RoundedRectangle(cornerRadius: 20))
    }

    @ViewBuilder private func matchButton(_ job: Job) -> some View {
        if matching {
            HStack {
                ProgressView()
                Text("Matching resume")
                Spacer()
                Button("Cancel") { ledger.matching[job.id]?.cancel() }
            }
        } else if job.hasInput {
            Button {
                if job.score != nil || !job.keywords.isEmpty || !job.overview.isEmpty { replacing = true }
                else { ledger.match(job) }
            } label: {
                Label(job.score == nil ? "Analyze with \(AnalysisEngine.providerName)" : "Analyze again with \(AnalysisEngine.providerName)",
                      systemImage: "text.magnifyingglass")
                    .multilineTextAlignment(.leading)
            }.accessibilityIdentifier("analyze")
        } else if job.score == nil {
            Button { editing = true } label: {
                Label("Add a resume and job description to match", systemImage: "doc.badge.plus")
            }
        }
    }

    private func suggestions(_ title: String, _ rows: [Recommendation]) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title).font(.title3.weight(.semibold))
            ForEach(Array(rows.enumerated()), id: \.offset) { _, item in
                Divider()
                HStack {
                    Text(item.text).textSelection(.enabled)
                    Spacer(minLength: 4)
                    if let value = item.importance {
                        Text("\(value)%").font(.subheadline).foregroundStyle(.secondary).monospacedDigit().fixedSize()
                            .accessibilityLabel("\(value) percent importance")
                    }
                    copyButton(item.text)
                }
            }
        }
    }

    private func overview(_ job: Job) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            block("Suggested summary", job.overview)
            if !job.rationale.isEmpty {
                DisclosureGroup("Why this wording") {
                    Text(job.rationale).textSelection(.enabled).padding(.top, 8)
                }
            }
            if job.resumeID != nil {
                Button("Create Word and PDF copies", systemImage: "square.and.arrow.up") {
                    exporting = true
                    Task {
                        defer { exporting = false }
                        do {
                            let resume = try await ledger.text(for: job)
                            let files = try await ResumeDocument.export(resume: resume, currentSummary: job.currentOverview,
                                                                         overview: job.overview, role: job.role)
                            share = FileBundle(urls: files)
                        } catch { message = error.localizedDescription }
                    }
                }.disabled(exporting || matching)
                if exporting { ProgressView() }
            }
        }
    }

    private func block(_ title: String, _ content: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(title).font(.title3.weight(.semibold))
                Spacer()
                copyButton(content)
            }
            Text(content).textSelection(.enabled)
        }
    }

    private func copyButton(_ value: String) -> some View {
        Button {
            UIPasteboard.general.string = value
            copied = value
            UIAccessibility.post(notification: .announcement, argument: "Copied")
        } label: {
            Image(systemName: copied == value ? "checkmark" : "doc.on.doc").frame(width: 44, height: 44)
        }.accessibilityLabel(copied == value ? "Copied" : "Copy \(value.prefix(50))")
    }

    private func move(_ job: Job) {
        guard !applied else { return }
        do {
            let app = try ledger.store.moveToApplied(job)
            try ledger.refresh()
            applied = true
            didApply(app.id)
        } catch { message = error.localizedDescription }
    }
}

private struct AnalysisEditor: View {
    @State var job: Job
    @Environment(\.dismiss) private var dismiss
    @Environment(Ledger.self) private var ledger
    @State private var error: String?
    var body: some View {
        NavigationStack {
            Form {
                section("ATS keywords", $job.keywords)
                section("Resume themes", $job.themes)
                Section("Suggested summary") {
                    TextField("Summary", text: $job.overview, axis: .vertical).lineLimit(4...14)
                }
            }
            .navigationTitle("Edit analysis").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        job.keywords.removeAll { $0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                        job.themes.removeAll { $0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                        do { try ledger.save(job); dismiss() } catch { self.error = error.localizedDescription }
                    }
                }
            }
            .reportErrors($error)
        }
    }

    private func section(_ title: String, _ items: Binding<[Recommendation]>) -> some View {
        Section(title) {
            ForEach(items.wrappedValue.indices, id: \.self) { index in
                TextField("Text", text: items[index].text, axis: .vertical)
            }.onDelete { items.wrappedValue.remove(atOffsets: $0) }
            Button("Add item") { items.wrappedValue.append(Recommendation(text: "")) }
        }
    }
}
