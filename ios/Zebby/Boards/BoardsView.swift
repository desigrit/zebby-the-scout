import SwiftUI

@MainActor @Observable
private final class BoardChecks {
    var active: String?
    var pending: BoardFilter?
    var failure: String?
    private var task: Task<Void, Never>?

    func stop() {
        task?.cancel()
        pending = nil
    }

    /// Public checks can run in a queue. A check with instructions always starts in the board sheet.
    func start(_ boards: [Board], ledger: Ledger, approved: BoardFilter? = nil) {
        guard task == nil, let first = boards.first else { return }
        let store = ledger.store
        active = first.id
        task = Task { @MainActor in
            defer { active = nil; task = nil }
            for board in boards {
                guard !Task.isCancelled, ledger.store === store else { return }
                guard ledger.boards.contains(board) else { continue }
                active = board.id
                let postings: [Posting]
                do {
                    if let approved {
                        postings = try await approved.apply()
                    } else {
                        let rows = try await BoardReader.postings(at: board.url)
                        try Task.checkCancellation()
                        if !board.instructions.isEmpty {
                            let request = try await Task.detached(priority: .userInitiated) {
                                try BoardFilter(board: board, postings: rows, provider: AnalysisEngine.provider)
                            }.value
                            try Task.checkCancellation()
                            guard ledger.store === store else { return }
                            if request.batches > 0 {
                                pending = request
                                return
                            }
                            postings = request.postings
                        } else {
                            postings = rows
                        }
                    }
                } catch {
                    guard !Task.isCancelled, ledger.store === store else { return }
                    let message = error.localizedDescription
                    do {
                        try store.recordFailure(message, for: board)
                        try ledger.refresh()
                    } catch { failure = error.localizedDescription }
                    continue
                }
                guard !Task.isCancelled, ledger.store === store else { return }
                do {
                    let updated = try await Task.detached(priority: .userInitiated) {
                        try store.record(postings, for: board)
                        return try store.boards()
                    }.value
                    guard ledger.store === store else { return }
                    if let index = ledger.boards.firstIndex(of: board),
                       let saved = updated.first(where: { $0.id == board.id }) {
                        ledger.boards[index] = saved
                    } else {
                        try ledger.refresh()
                    }
                } catch { failure = error.localizedDescription }
            }
        }
    }

    func refresh(_ boards: [Board], ledger: Ledger) async {
        guard task == nil else { return }
        start(boards, ledger: ledger)
        await task?.value
    }
}

private struct BoardSheet: Identifiable {
    let board: Board?
    var newOnly = false
    var editing = false
    var id: String { board?.id ?? "add-board" }
}

private enum BoardGroup: String, CaseIterable {
    case new = "New listings"
    case failed = "Check incomplete"
    case draft = "Not checked"
    case checked = "Up to date"

    static func group(_ board: Board) -> Self {
        if board.added > 0 { return .new }
        if !board.error.isEmpty { return .failed }
        return board.checked == nil ? .draft : .checked
    }
}

struct BoardsView: View {
    let plan: (Job) -> Void
    @Environment(Ledger.self) private var ledger
    @Environment(\.palette) private var palette
    @State private var checks = BoardChecks()
    @State private var query = ""
    @State private var sheet: BoardSheet?
    @State private var nextPlan: Job?

    private var visible: [Board] {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return ledger.boards.filter { board in
            text.isEmpty || board.company.localizedStandardContains(text) ||
            board.url.localizedStandardContains(text) || board.postings.contains { $0.title.localizedStandardContains(text) }
        }
    }
    private var publicBoards: [Board] { ledger.boards.filter { $0.instructions.isEmpty } }

    var body: some View {
        @Bindable var checks = checks
        Group {
            if ledger.boards.isEmpty {
                ContentUnavailableView {
                    Label("Follow a careers page", systemImage: "rectangle.stack")
                } description: {
                    Text("Check your favorite companies for new openings and turn a role into a plan.")
                } actions: {
                    Button("Add board") { sheet = BoardSheet(board: nil) }
                        .buttonStyle(PrimaryAction()).frame(maxWidth: 310)
                }
            } else {
                boardList
                    .searchable(text: $query, prompt: "Company or role")
                    .refreshable { await checks.refresh(publicBoards, ledger: ledger) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.canvas)
        .navigationTitle("Boards")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { Zebra(size: 32) }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Add board", systemImage: "plus") { sheet = BoardSheet(board: nil) }
                    .accessibilityIdentifier("addBoard")
                    .keyboardShortcut("n")
            }
        }
        .sheet(item: $sheet, onDismiss: finishSheet) { route in
            NavigationStack {
                if let board = route.board, !route.editing {
                    BoardDetail(boardID: board.id, checks: checks, newOnly: route.newOnly) { job in
                        nextPlan = job
                        sheet = nil
                    }
                } else {
                    BoardEditor(original: route.board, checks: checks)
                }
            }
            .presentationDetents(route.board == nil || route.editing ? [.fraction(0.65), .large] : [.fraction(0.78), .large])
            .presentationDragIndicator(.visible)
            .tint(palette.accent)
        }
        .reportErrors($checks.failure)
    }

    private func finishSheet() {
        checks.pending = nil
        if let nextPlan {
            self.nextPlan = nil
            plan(nextPlan)
        }
    }

    private var boardList: some View {
        let filtered = visible
        return List {
            if !filtered.isEmpty {
                HStack {
                    let count = filtered.count
                    let added = filtered.reduce(0) { $0 + $1.added }
                    Text("\(count) \(count == 1 ? "board" : "boards") · \(added) new")
                        .font(.subheadline).foregroundStyle(.secondary)
                    Spacer()
                    if checks.active != nil {
                        Button("Stop", systemImage: "stop.circle") { checks.stop() }
                    } else if !publicBoards.isEmpty {
                        Button("Check all", systemImage: "arrow.clockwise") {
                            checks.start(publicBoards, ledger: ledger)
                        }
                    }
                }
                .buttonStyle(.borderless)
                .frame(minHeight: 44)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 18))
                .listRowSeparator(.hidden)
            }
            ForEach(BoardGroup.allCases, id: \.self) { group in
                let boards = filtered.filter { BoardGroup.group($0) == group }
                if !boards.isEmpty {
                    Section {
                        ForEach(boards) { board in
                            BoardRow(board: board, running: checks.active == board.id) { fresh in
                                sheet = BoardSheet(board: board, newOnly: fresh)
                            }
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 6, leading: 18, bottom: 6, trailing: 18))
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                Button("Edit", systemImage: "pencil") { sheet = BoardSheet(board: board, editing: true) }
                                    .disabled(checks.active == board.id).tint(palette.accent)
                                if board.instructions.isEmpty {
                                    Button("Check", systemImage: "arrow.clockwise") {
                                        checks.start([board], ledger: ledger)
                                    }.disabled(checks.active != nil)
                                }
                            }
                        }
                    } header: {
                        Text(group.rawValue).font(.subheadline.weight(.semibold)).textCase(nil).foregroundStyle(.primary)
                    }
                }
            }
            if filtered.contains(where: { !$0.instructions.isEmpty }) {
                Text("Open boards with tracking instructions to check them individually.")
                    .font(.footnote).foregroundStyle(.secondary)
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .overlay { if filtered.isEmpty { ContentUnavailableView.search(text: query) } }
    }
}

private struct BoardRow: View {
    let board: Board
    let running: Bool
    let open: (Bool) -> Void
    @Environment(\.palette) private var palette
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
        layout {
            Button { open(false) } label: {
                HStack(spacing: 12) {
                    if !type.isAccessibilitySize { EmployerIcon(company: board.company) }
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 5) {
                            Text(board.company).font(.body.weight(.semibold))
                            if !board.instructions.isEmpty {
                                Image(systemName: "pencil").font(.footnote).foregroundStyle(.secondary)
                                    .accessibilityLabel("Tracking instructions")
                            }
                        }
                        Group {
                            if running {
                                HStack { ProgressView().controlSize(.small); Text("Checking…") }
                            } else if !board.error.isEmpty {
                                Label("Check incomplete", systemImage: "exclamationmark.circle")
                                    .foregroundStyle(JobStatus.rejected.ink)
                            } else if let date = board.checked {
                                Text("Checked \(date, style: .relative) ago")
                            } else {
                                Text("Not checked")
                            }
                        }.font(.subheadline).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 6)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Show all listings")
            Button { open(board.added > 0) } label: {
                HStack(spacing: 6) {
                    if board.added > 0 {
                        Text("\(board.added) new").font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.accent)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(palette.accent.opacity(0.12), in: Capsule())
                    } else if board.checked != nil {
                        Text("\(board.postings.count)").font(.subheadline).foregroundStyle(.secondary)
                    }
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                }
                .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(board.added > 0 ? "\(board.added) new listings at \(board.company)" : "View \(board.company)")
        }
    }
}

private struct BoardEditor: View {
    let original: Board?
    let checks: BoardChecks
    @Environment(Ledger.self) private var ledger
    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var board: Board
    @State private var error: String?

    init(original: Board?, checks: BoardChecks) {
        self.original = original
        self.checks = checks
        _board = State(initialValue: original ?? Board())
    }

    private var valid: Bool {
        !board.company.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            board.company.count <= 120 && board.url.count <= 4_000 && board.instructions.count <= 2_000 &&
            CareersPage.publicURL(board.url) != nil
    }

    @State private var discard = false

    private var changed: Bool {
        board.company != (original?.company ?? "") || board.url != (original?.url ?? "") ||
            board.instructions != (original?.instructions ?? "")
    }

    private var companySuggestion: String? {
        guard let url = CareersPage.publicURL(board.url), let host = url.host?.lowercased() else { return nil }
        let parts = host.split(separator: ".")
        let index = parts.count >= 3 && ["co", "com"].contains(parts[parts.count - 2]) ? 3 : 2
        guard parts.count >= index else { return nil }
        let domain = String(parts[parts.count - index])
        let shared = ["greenhouse", "lever", "ashbyhq", "smartrecruiters"]
        let name = shared.contains(domain) ? url.pathComponents.dropFirst().first : domain
        return name?.replacingOccurrences(of: "-", with: " ").capitalized
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 21) {
                InkField("Careers page", $board.url, "Paste a careers link", id: "boardLink", link: true) {
                    if board.url.isEmpty {
                        PasteButton(payloadType: String.self) { items in
                            board.url = items.first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                        }.labelStyle(.iconOnly).buttonBorderShape(.circle)
                    } else if board.company.isEmpty, let suggestion = companySuggestion {
                        Button { board.company = suggestion } label: {
                            HStack(spacing: 5) { Image(systemName: "sparkles"); Text("Fill") }.frame(minHeight: 44)
                        }.accessibilityLabel("Fill company")
                    }
                }
                InkField("Company", $board.company, "Company name", id: "boardCompany", company: true)
                InkField("Tracking instructions", $board.instructions, "Which roles should Zebby track?",
                         id: "trackingInstructions", lines: 5...10, optional: true)
                feedback
            }
            .padding(.horizontal, 22).padding(.vertical, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(palette.paper)
        .navigationTitle(original == nil ? "Add board" : "Edit board")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { if changed { discard = true } else { dismiss() } }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button(original == nil ? "Add" : "Save", action: save).buttonStyle(.borderedProminent)
                    .disabled(!valid).accessibilityIdentifier("saveBoard")
            }
        }
        .interactiveDismissDisabled(changed)
        .confirmationDialog("Discard changes?", isPresented: $discard, titleVisibility: .visible) {
            Button("Discard", role: .destructive) { dismiss() }
        }
        .reportErrors($error)
    }

    private var feedback: some View {
        VStack(alignment: .leading, spacing: 10) {
            if board.company.count > 120 || board.url.count > 4_000 {
                Text("Use up to 120 characters for the company and 4,000 for the link.").foregroundStyle(JobStatus.rejected.ink)
            } else if board.instructions.count > 2_000 {
                Text("Use up to 2,000 characters for tracking instructions.").foregroundStyle(JobStatus.rejected.ink)
            } else if !board.url.isEmpty && CareersPage.publicURL(board.url) == nil {
                Text("Use a public HTTPS link.").foregroundStyle(JobStatus.rejected.ink)
            } else if !board.instructions.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Label("Review model use before checking this board.", systemImage: "info.circle")
            }
            if let original, original.checked != nil,
               original.url != board.url || original.instructions != board.instructions {
                Text("Changing the link or instructions starts a new history for this board.")
            }
        }.font(.footnote).foregroundStyle(.secondary)
    }

    private func save() {
        board.company = board.company.trimmingCharacters(in: .whitespacesAndNewlines)
        board.url = board.url.trimmingCharacters(in: .whitespacesAndNewlines)
        board.instructions = board.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try ledger.store.save(board)
            try ledger.refresh()
            if let saved = ledger.boards.first(where: { $0.id == board.id }),
               saved.instructions.isEmpty, saved.checked == nil {
                checks.start([saved], ledger: ledger)
            }
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

private struct BoardDetail: View {
    let boardID: String
    let checks: BoardChecks
    @State var newOnly: Bool
    let plan: (Job) -> Void
    @Environment(Ledger.self) private var ledger
    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var confirmRemoval = false
    @State private var editing = false
    @State private var search = ""
    @State private var error: String?

    private var running: Bool { checks.active == boardID }
    private var approval: Binding<Bool> {
        Binding(get: { checks.pending?.boardID == boardID }, set: { if !$0 { checks.pending = nil } })
    }

    var body: some View {
        if let board = ledger.boards.first(where: { $0.id == boardID }) {
            list(board)
                .navigationTitle(board.company)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { actions(board) }
                .sheet(isPresented: $editing) {
                    NavigationStack { BoardEditor(original: board, checks: checks) }
                        .presentationDetents([.fraction(0.65), .large]).presentationDragIndicator(.visible)
                        .tint(palette.accent)
                }
                .alert("Remove \(board.company) and its history?", isPresented: $confirmRemoval) {
                    Button("Remove", role: .destructive) { remove(board) }
                    Button("Cancel", role: .cancel) {}
                }
                .alert("Apply tracking instructions?", isPresented: approval, presenting: checks.pending) { request in
                    Button("Continue") {
                        checks.start([board], ledger: ledger, approved: request)
                    }
                    Button("Cancel", role: .cancel) {}
                } message: { request in
                    let service = request.provider.title
                    let calls = request.batches == 1 ? "1 request" : "\(request.batches) requests"
                    Text("Send your instructions and \(request.unknown.count) role titles, departments and locations to \(service) in \(calls).")
                }
                .reportErrors($error)
                .onDisappear {
                    if running && !board.instructions.isEmpty { checks.stop() }
                }
        } else {
            ContentUnavailableView("Board unavailable", systemImage: "rectangle.stack")
        }
    }

    @ToolbarContentBuilder
    private func actions(_ board: Board) -> some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button("Done") { dismiss() }
        }
        ToolbarItem(placement: .primaryAction) {
            Menu {
                Button("Edit board", systemImage: "pencil") { editing = true }
                Button("Remove board", systemImage: "trash", role: .destructive) { confirmRemoval = true }
            } label: {
                Label("Board options", systemImage: "ellipsis.circle")
            }
            .disabled(running)
        }
    }

    private func list(_ board: Board) -> some View {
        let results = board.postings.filter { row in
            search.isEmpty || [row.title, row.location, row.department].joined(separator: " ").localizedStandardContains(search)
        }
        let fresh = results.filter(\.fresh)
        let previous = results.filter { !$0.fresh }
        return List {
            Section {
                HStack(spacing: 12) {
                    EmployerIcon(company: board.company)
                    VStack(alignment: .leading, spacing: 4) {
                        if let link = CareersPage.publicURL(board.url) {
                            Link(destination: link) {
                                Label(link.host ?? "Careers page", systemImage: "arrow.up.right")
                                    .lineLimit(1).truncationMode(.middle)
                            }
                            .buttonStyle(.plain).foregroundStyle(palette.accent)
                        }
                        if let time = board.checked {
                            Text(time.formatted(date: .abbreviated, time: .shortened))
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
                if !board.instructions.isEmpty {
                    Label(board.instructions, systemImage: "pencil")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                if !board.error.isEmpty && !running {
                    Text(board.error).font(.subheadline).foregroundStyle(JobStatus.rejected.ink)
                }
                if running {
                    Button(action: checks.stop) {
                        HStack {
                            ProgressView()
                            Text("Checking…").foregroundStyle(.secondary)
                            Spacer()
                            Text("Stop")
                        }
                    }
                } else {
                    Button("Check now", systemImage: "arrow.clockwise") {
                        checks.start([board], ledger: ledger)
                    }
                    .disabled(checks.active != nil)
                }
            }
            .listRowBackground(palette.paper)
            if board.added > 0 {
                Picker("Listings", selection: $newOnly) {
                    Text("All (\(board.postings.count))").tag(false)
                    Text("New (\(board.added))").tag(true)
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            if !fresh.isEmpty {
                Section {
                    ForEach(fresh) { posting in role(posting, board: board) }
                    if search.isEmpty {
                        Button("Mark all reviewed") { reviewed(board) }.disabled(running)
                    }
                } header: {
                    Text("New listings")
                }.listRowBackground(palette.paper)
            }
            if !newOnly && !previous.isEmpty {
                Section("Existing listings") {
                    ForEach(previous) { posting in role(posting, board: board) }
                }.listRowBackground(palette.paper)
            }
            if fresh.isEmpty && (previous.isEmpty || newOnly) && !running {
                if !search.isEmpty {
                    ContentUnavailableView.search(text: search).listRowBackground(Color.clear)
                } else if board.error.isEmpty {
                    Text(board.checked == nil ? "Check this page to save the current openings." : "No matching openings.")
                        .font(.subheadline).foregroundStyle(.secondary).listRowBackground(Color.clear)
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(palette.canvas)
        .searchable(text: $search, prompt: "Role, team or location")
        .onChange(of: board.added) { _, count in if count == 0 { newOnly = false } }
    }

    private func role(_ item: Posting, board: Board) -> some View {
        let location = [item.department, item.location].filter { !$0.isEmpty }.joined(separator: " · ")
        let name = item.title.isEmpty ? item.url : item.title
        return HStack(spacing: 12) {
            if let link = CareersPage.publicURL(item.url) {
                Link(destination: link) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(name).font(.body.weight(.medium)).foregroundStyle(palette.accent)
                        if !location.isEmpty {
                            Text(location).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                Button {
                    var job = Job()
                    job.company = board.company
                    job.title = item.title
                    job.url = item.url
                    job.team = item.department
                    job.locations = item.location.components(separatedBy: "; ")
                        .filter { !$0.isEmpty }
                    plan(job)
                } label: {
                    Image(systemName: "doc.badge.plus").frame(width: 44, height: 44)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Create plan for \(name)")
            } else {
                Text(name).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }

    private func reviewed(_ board: Board) {
        do {
            try ledger.store.markReviewed(board)
            try ledger.refresh()
            newOnly = false
        } catch { self.error = error.localizedDescription }
    }

    private func remove(_ board: Board) {
        do {
            try ledger.store.delete(board)
            try ledger.refresh()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}
