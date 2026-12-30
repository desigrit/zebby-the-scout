import SwiftUI

struct Roles: View {
    let plan: Bool
    @Binding var pending: String?
    let didApply: (String) -> Void
    @Environment(Ledger.self) private var ledger
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.palette) private var palette
    @State private var draft: Job?
    @State private var selectedID: String?
    @State private var movedID: String?
    @State private var query = ""
    @State private var filter: JobStatus?
    @State private var sort = Sort.recent
    @State private var activity = false
    @State private var company = ""

    enum Sort: String, CaseIterable { case recent = "Most recent", strength = "Best match", employer = "Company" }
    private var records: [Job] { ledger.jobs.filter { $0.plan == plan } }
    private var visible: [Job] {
        let rows = records.filter { job in
            (filter == nil || job.status == filter) && (company.isEmpty || job.company == company) &&
                (query.isEmpty || ([job.title, job.company, job.team, job.notes] + job.locations)
                    .contains { $0.localizedStandardContains(query) })
        }
        switch sort {
        case .recent: return rows
        case .strength: return rows.sorted { ($0.score ?? -1) > ($1.score ?? -1) }
        case .employer: return rows.sorted { $0.company.localizedStandardCompare($1.company) == .orderedAscending }
        }
    }

    private var groups: [RoleGroup] {
        let items = visible
        if !plan || sort != .recent { return [RoleGroup(title: "", jobs: items)] }
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: .now)
        let recent = calendar.date(byAdding: .day, value: -6, to: today) ?? today
        return [
            RoleGroup(title: "Today", jobs: items.filter { $0.updatedAt >= today }),
            RoleGroup(title: "Last 7 days", jobs: items.filter { $0.updatedAt >= recent && $0.updatedAt < today }),
            RoleGroup(title: "Earlier", jobs: items.filter { $0.updatedAt < recent })
        ].filter { !$0.jobs.isEmpty }
    }

    private var split: Bool { horizontal == .regular }
    private var compactSelection: Binding<Job?> {
        Binding(get: { split ? nil : records.first { $0.id == selectedID } },
                set: { selectedID = $0?.id })
    }
    private var newTitle: String { plan ? "New plan" : "Add application" }

    var body: some View {
        Group {
            if split {
                NavigationSplitView {
                    listing.navigationSplitViewColumnWidth(min: 330, ideal: 395, max: 520)
                } detail: {
                    NavigationStack {
                        if let job = records.first(where: { $0.id == selectedID }) ?? visible.first {
                            detail(job).id(job.id)
                        } else {
                            ContentUnavailableView("Select a role", systemImage: "doc.text")
                        }
                    }
                }.navigationSplitViewStyle(.balanced)
            } else {
                NavigationStack { listing }
            }
        }
        .sheet(item: compactSelection, onDismiss: finishMove) { job in
            NavigationStack { detail(job) }
                .presentationDetents([.fraction(0.78), .large])
                .presentationDragIndicator(.visible)
        }
        .sheet(item: $draft) { job in
            RoleEditor(initial: job) { saved in
                query = ""; filter = nil; company = ""
                if split { selectedID = saved.id }
            }
        }
        .sheet(isPresented: $activity) {
            ActivityDetail(jobs: records, filter: $filter)
                .presentationDetents([.large]).presentationDragIndicator(.visible)
        }
        .onChange(of: pending, initial: true) { _, key in
            if let key {
                filter = nil; company = ""; query = ""
                selectedID = key
                pending = nil
            }
        }
        .onChange(of: query) { selectedID = nil }
        .onChange(of: filter) { selectedID = nil }
        .onChange(of: company) { selectedID = nil }
    }

    private func detail(_ job: Job) -> some View {
        RoleDetail(id: job.id, closable: !split, close: { selectedID = nil }) { id in
            movedID = id
            selectedID = nil
            if split { finishMove() }
        }
    }

    private func finishMove() {
        guard let id = movedID else { return }
        movedID = nil
        didApply(id)
    }

    private var listing: some View {
        List {
            if !plan && !records.isEmpty {
                Button { activity = true } label: {
                    ActivityStrip(jobs: records).contentShape(Rectangle())
                }
                    .buttonStyle(.plain).listRowBackground(Color.clear)
                    .accessibilityLabel("Activity")
                    .accessibilityValue(activitySummary)
                    .accessibilityHint("Show activity and filter by stage")
                    .accessibilityIdentifier("activity")
            }
            if filter != nil || !company.isEmpty {
                Button {
                    filter = nil; company = ""
                } label: {
                    HStack {
                        Text([company, filter?.rawValue ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
                        Spacer()
                        Image(systemName: "xmark.circle.fill")
                    }
                }.listRowBackground(palette.accent.opacity(0.08))
            }
            ForEach(groups) { group in
                Section {
                    ForEach(group.jobs) { job in
                        RoleRow(job: job, open: { selectedID = job.id })
                            .listRowBackground(highlight(job) ? palette.accent.opacity(0.10) : Color.clear)
                            .listRowInsets(EdgeInsets(top: 12, leading: 18, bottom: 12, trailing: 18))
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                Button("Edit", systemImage: "pencil") { draft = job }
                                    .disabled(ledger.matching[job.id] != nil).tint(palette.accent)
                            }
                    }
                } header: {
                    if !group.title.isEmpty {
                        HStack {
                            Text(group.title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                            Spacer()
                            if group.title == "Today" {
                                Text(Date.now.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()))
                                    .font(.footnote)
                            }
                        }.textCase(nil)
                    }
                }
            }
            if visible.isEmpty {
                if records.isEmpty {
                    ContentUnavailableView {
                        Label(plan ? "Plan your first role" : "Track your first application",
                              systemImage: plan ? "doc.text.magnifyingglass" : "briefcase")
                    } description: {
                        Text(plan ? "Start with a job link or paste a description. Add a resume to see how it fits." :
                            "Move a saved plan here or add a role you’ve already applied for.")
                    } actions: {
                        Button(newTitle) { draft = Job(plan: plan) }.buttonStyle(PrimaryAction()).frame(maxWidth: 310)
                    }.listRowBackground(Color.clear).listRowSeparator(.hidden).padding(.top, 36)
                } else {
                    ContentUnavailableView.search(text: query).listRowBackground(Color.clear)
                }
            }
        }
        .listStyle(.plain).scrollContentBackground(.hidden).background(palette.canvas)
        .navigationTitle(plan ? "Plan" : "Applications")
        .searchable(text: $query, prompt: "Role, company or location")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { Zebra(size: 32) }
            ToolbarItemGroup(placement: .topBarTrailing) {
                if !records.isEmpty { sortMenu }
                Button(newTitle, systemImage: "plus") { draft = Job(plan: plan) }
                    .accessibilityIdentifier(plan ? "newPlan" : "newApplication")
                    .keyboardShortcut("n")
            }
        }
    }

    private func highlight(_ job: Job) -> Bool {
        split && (selectedID ?? visible.first?.id) == job.id
    }

    private var activitySummary: String {
        let snapshot = Activity(records)
        return "\(snapshot.recent) applications in the last 30 days" +
            (snapshot.average.map { ", \($0) percent average match" } ?? "")
    }

    private var sortMenu: some View {
        Menu {
            Picker("Sort by", selection: $sort) {
                ForEach(Sort.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            if !plan {
                Picker("Stage", selection: $filter) {
                    Text("All applications").tag(nil as JobStatus?)
                    ForEach(JobStatus.allCases, id: \.self) { Text($0.rawValue).tag(Optional($0)) }
                }.pickerStyle(.menu)
            }
            Picker("Company", selection: $company) {
                Text("All companies").tag("")
                ForEach(Set(records.map(\.company).filter { !$0.isEmpty }).sorted(), id: \.self) { Text($0).tag($0) }
            }.pickerStyle(.menu)
        } label: { Label("Sort and filter", systemImage: "line.3.horizontal.decrease.circle") }
    }
}

private struct RoleGroup: Identifiable {
    let title: String
    let jobs: [Job]
    var id: String { title }
}

private struct RoleRow: View {
    let job: Job
    let open: () -> Void
    @Environment(Ledger.self) private var ledger
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
            Button(action: open) {
                HStack(spacing: 12) {
                    if !size.isAccessibilitySize { EmployerIcon(company: job.company) }
                    VStack(alignment: .leading, spacing: 5) {
                        Text(job.role).font(.body.weight(.semibold)).lineLimit(size.isAccessibilitySize ? nil : 2)
                        HStack(spacing: 5) {
                            Text(job.company.isEmpty ? "No company" : job.company)
                            if !job.plan, let value = job.score {
                                Text("· \(value)%").fixedSize()
                            }
                        }.font(.subheadline).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                    if ledger.matching[job.id] != nil {
                        ProgressView().accessibilityLabel("Matching")
                    } else if job.plan, let value = job.score {
                        Score(value: value)
                    }
                }.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(job.role)
            .accessibilityValue([job.company, job.score.map { "\($0) percent match" } ?? ""]
                .filter { !$0.isEmpty }.joined(separator: ", "))
            .accessibilityIdentifier("role." + job.role)
            if !job.plan { StatusMenu(job: job) }
        }
    }
}

struct InterviewEditor: ViewModifier {
    @Binding var showing: Bool
    let job: Job
    let save: (Job) -> Void
    @State private var name = ""

    func body(content: Content) -> some View {
        content.onChange(of: showing) { _, open in if open { name = job.customInterviewType } }
            .alert("Interview type", isPresented: $showing) {
                TextField("Name", text: $name)
                Button("Save") { apply(name) }
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || name.utf16.count > 60)
                if !job.customInterviewType.isEmpty {
                    Button("Delete custom type", role: .destructive) { apply("") }
                }
                Button("Cancel", role: .cancel) {}
            }
    }

    private func apply(_ text: String) {
        var updated = job
        updated.setCustomInterview(text)
        save(updated)
    }
}

struct StatusMenu: View {
    let job: Job
    @Environment(Ledger.self) private var ledger
    @State private var editingType = false

    var body: some View {
        Menu {
            ForEach(JobStatus.allCases, id: \.self) { status in
                if status == .interview || status == .rejected {
                    Menu {
                        Button(status.rawValue) { change(status) }
                        ForEach(status == .interview ? Job.interviewTypes : Job.rejectionStages, id: \.self) { detail in
                            Button(detail) { change(status, detail) }
                        }
                        if status == .interview {
                            if !job.customInterviewType.isEmpty {
                                Button(job.customInterviewType) { change(.interview, "Custom") }
                            }
                            Divider()
                            Button(job.customInterviewType.isEmpty ? "Add custom type" : "Edit custom type") { editingType = true }
                        }
                    } label: { Label(status.rawValue, systemImage: status.symbol) }
                } else {
                    Button { change(status) } label: { Label(status.rawValue, systemImage: status.symbol) }
                }
            }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: job.status.symbol)
                Text(job.stage).multilineTextAlignment(.leading)
                Image(systemName: "chevron.down").font(.caption2)
            }.font(.footnote.weight(.medium)).foregroundStyle(job.status.ink)
                .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.borderless).disabled(ledger.matching[job.id] != nil)
        .accessibilityLabel("Status, \(job.stage)").accessibilityHint("Change application status")
        .modifier(InterviewEditor(showing: $editingType, job: job) { updated in
            do { try ledger.save(updated) } catch { ledger.error = error.localizedDescription }
        })
    }

    private func change(_ status: JobStatus, _ detail: String = "") {
        var copy = job
        copy.setStage(status, detail: detail)
        do { try ledger.save(copy) } catch { ledger.error = error.localizedDescription }
    }
}
