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

    init(initial: Job, saved: @escaping (Job) -> Void) {
        self.initial = initial
        self.saved = saved
        _draft = State(initialValue: initial)
        _notesVisible = State(initialValue: !initial.notes.isEmpty)
    }
    private var isNew: Bool { !ledger.jobs.contains { $0.id == initial.id } }
    private var dirty: Bool { draft != initial || !location.isEmpty }
    private var title: String {
        if draft.plan { return isNew ? "New plan" : "Edit plan" }
        return isNew ? "Add application" : "Edit application"
    }

    private enum Panel: String, Identifiable {
        case places = "Locations", date = "Date applied", score = "Match"
        var id: String { rawValue }
    }
    @State private var panel: Panel?
    @State private var notesVisible = false
    @State private var manualScore = 50
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduced
    @AppStorage("motion") private var motion = true

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    listing
                    InkField("Job title", $draft.title, "Role name", id: "jobTitle")
                    let compact = typeSize <= .large
                    let pair = compact ? AnyLayout(HStackLayout(alignment: .top, spacing: 12)) :
                                         AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
                    pair {
                        InkField("Company", $draft.company, "Company name", id: "company", company: true)
                        InkField("Team", $draft.team, "Team name", id: "team")
                    }
                    properties
                    if draft.plan {
                        InkField("Current summary", $draft.currentOverview, "Your resume summary", id: "summary", lines: 2...8)
                        if draft.currentOverview.isEmpty, !previousSummary.isEmpty {
                            Button("Use previous summary") { draft.currentOverview = previousSummary }
                        }
                    }
                    InkField("Job description", $draft.description, "Paste the job description", id: "description", lines: 4...14)
                    if !draft.plan { notes }
                }
                .padding(.horizontal, 22).padding(.vertical, 16)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(palette.paper)
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { if dirty { discard = true } else { dismiss() } }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save).buttonStyle(.borderedProminent)
                        .disabled(reading).accessibilityIdentifier("saveRole")
                }
            }
            .interactiveDismissDisabled(dirty)
            .confirmationDialog("Discard changes?", isPresented: $discard, titleVisibility: .visible) {
                Button("Discard", role: .destructive) { dismiss() }
            }
            .modifier(ResumePicker(presented: $choosing) { draft.resumeID = $0.id })
            .sheet(item: $panel) { selection in
                NavigationStack {
                    ScrollView { panelContent(selection).padding(.horizontal, 22).padding(.vertical) }
                        .scrollDismissesKeyboard(.interactively)
                        .navigationTitle(selection.rawValue).navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement: .confirmationAction) {
                                Button("Done") {
                                    if selection == .places { addPlace() }
                                    if selection == .score { draft.score = manualScore }
                                    panel = nil
                                }
                            }
                        }
                }
                .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
            }
            .reportErrors($message)
            .onAppear {
                if isNew && draft.plan { previousSummary = (try? ledger.store.lastOverview()) ?? "" }
            }
            .onDisappear { fetch?.cancel() }
        }
        .tint(palette.accent)
        .presentationDetents(draft.plan || typeSize.isAccessibilitySize ? [.large] : [.fraction(0.87), .large])
        .presentationDragIndicator(.visible)
    }

    private var listing: some View {
        InkField("Job listing link", $draft.url, "Paste a job link", id: "listingLink", link: true,
                 locked: reading, submit: { if !draft.url.isEmpty { read() } }) {
            if reading {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.small)
                    Button("Stop") { fetch?.cancel() }.frame(minHeight: 44)
                }
            } else if draft.url.isEmpty {
                PasteButton(payloadType: String.self) { strings in
                    draft.url = strings.first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                }.labelStyle(.iconOnly).buttonBorderShape(.circle)
            } else {
                Button(action: read) {
                    HStack(spacing: 5) { Image(systemName: "sparkles"); Text("Fill") }.frame(minHeight: 44)
                }.accessibilityLabel("Fill from listing")
            }
        }
    }

    private var properties: some View {
        VStack(spacing: 0) {
            Divider().padding(.bottom, 5)
            Button { panel = .places } label: {
                PropertyRow(label: "Locations", icon: "mappin", value: locations,
                            symbol: draft.locations.isEmpty ? "plus" : "chevron.right")
            }
            if !draft.plan { application }
            resume
            if !draft.plan && draft.explanation.isEmpty {
                Button { manualScore = draft.score ?? 50; panel = .score } label: {
                    PropertyRow(label: "Match", icon: "gauge.medium", value: matchText, symbol: "pencil")
                }
            }
            Divider().padding(.top, 5)
        }.buttonStyle(.plain)
    }

    private var locations: String {
        if !location.isEmpty { return location }
        if draft.locations.count > 1 { return "\(draft.locations.count) locations" }
        return draft.locations.first ?? "Add location"
    }

    private var matchText: String {
        if let score = draft.score { return "\(score)%" }
        return AnalysisEngine.autoMatch && draft.hasInput ? "On save" : "Score later"
    }

    @State private var editingType = false
    @ViewBuilder private var application: some View {
        Button { panel = .date } label: {
            PropertyRow(label: "Date applied", icon: "calendar",
                        value: draft.appliedDate?.formatted(date: .abbreviated, time: .omitted) ?? "Set date")
        }
        Menu {
            ForEach(JobStatus.allCases, id: \.self) { option in
                Button(option.rawValue) { if draft.status != option { draft.setStage(option) } }
            }
        } label: {
            PropertyRow(label: "Status", icon: "circle.dashed", value: draft.status.rawValue,
                        marker: draft.status.ink, symbol: "chevron.up.chevron.down")
        }
        if draft.status == .interview {
            stage("Interview", options: Job.interviewTypes, selection: $draft.interviewType)
                .modifier(InterviewEditor(showing: $editingType, job: draft) { draft = $0 })
        } else if draft.status == .rejected {
            stage("Stage", options: Job.rejectionStages, selection: $draft.rejectionStage)
        }
    }

    private func stage(_ name: String, options: [String], selection: Binding<String>) -> some View {
        Menu {
            Picker(name, selection: selection) {
                Text("Unspecified").tag("")
                ForEach(options, id: \.self) { Text($0).tag($0) }
                if draft.status == .interview && !draft.customInterviewType.isEmpty {
                    Text(draft.customInterviewType).tag("Custom")
                }
            }
            if draft.status == .interview {
                Divider()
                Button(draft.customInterviewType.isEmpty ? "Add custom type" : "Edit custom type") { editingType = true }
            }
        } label: {
            PropertyRow(label: name, icon: "list.bullet", value: selection.wrappedValue.isEmpty ? "Unspecified" :
                        (selection.wrappedValue == "Custom" ? draft.customInterviewType : selection.wrappedValue),
                        symbol: "chevron.up.chevron.down")
        }
    }

    private var resume: some View {
        Menu {
            Button("Upload resume", systemImage: "doc.badge.plus") { choosing = true }
            if !ledger.resumes.isEmpty {
                Picker("Resume", selection: $draft.resumeID) {
                    Text("None").tag(nil as String?)
                    ForEach(ledger.resumes) { file in Text(file.name).tag(Optional(file.id)) }
                }
            }
        } label: {
            PropertyRow(label: "Resume", icon: "doc.text",
                        value: ledger.resumes.first { $0.id == draft.resumeID }?.name ?? "Choose resume",
                        symbol: draft.resumeID == nil ? "plus" : "chevron.right")
        }
    }

    @ViewBuilder private var notes: some View {
        let visible = notesVisible
        if visible {
            InkField("Notes", $draft.notes, "Contacts, next steps or reminders", id: "notes", lines: 3...12)
        }
        Button {
            withAnimation(motion && !reduced ? .easeOut(duration: 0.2) : nil) { notesVisible.toggle() }
        } label: {
            Label(visible ? "Hide notes" : draft.notes.isEmpty ? "Add notes" : "Show notes",
                  systemImage: visible ? "minus" : "plus").font(.callout.weight(.medium)).frame(minHeight: 44)
        }
    }

    @ViewBuilder private func panelContent(_ selection: Panel) -> some View {
        switch selection {
        case .places:
            VStack(spacing: 12) {
                InkField("Location", $location, "City or remote", id: "location", submit: addPlace) {
                    Button("Add", action: addPlace).disabled(location.isEmpty).frame(minHeight: 44)
                }
                ForEach(draft.locations, id: \.self) { place in
                    HStack {
                        Text(place)
                        Spacer()
                        Button("Remove \(place)", systemImage: "minus.circle") { draft.locations.removeAll { $0 == place } }
                            .labelStyle(.iconOnly).frame(width: 44, height: 44)
                    }
                }
            }
        case .date:
            DatePicker("Date applied", selection: Binding(get: { draft.appliedDate ?? Date() },
                                                         set: { draft.appliedDate = $0 }), displayedComponents: .date)
                .datePickerStyle(.graphical)
            if draft.appliedDate != nil {
                Button("Clear date") { draft.appliedDate = nil; panel = nil }
            } else {
                Button("Use today") { draft.appliedDate = Date(); panel = nil }
            }
        case .score:
            Stepper("Match \(manualScore)%", value: $manualScore, in: 0...100)
            Slider(value: Binding(get: { Double(manualScore) }, set: { manualScore = Int($0) }),
                   in: 0...100, step: 1).accessibilityLabel("Match strength")
            Button(draft.score == nil ? "Cancel" : "Clear match") { draft.score = nil; panel = nil }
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

struct InkField<Accessory: View>: View {
    let label: String
    @Binding var text: String
    let hint: String
    var identifier: String
    var lines: ClosedRange<Int>?
    var company = false
    var link = false
    var locked = false
    var optional = false
    var submit: (() -> Void)?
    @ViewBuilder let accessory: () -> Accessory
    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduced
    @AppStorage("motion") private var motion = true
    @FocusState private var focused: Bool

    init(_ label: String, _ text: Binding<String>, _ hint: String, id: String,
         lines: ClosedRange<Int>? = nil, company: Bool = false, link: Bool = false,
         locked: Bool = false, optional: Bool = false, submit: (() -> Void)? = nil,
         @ViewBuilder accessory: @escaping () -> Accessory = { EmptyView() }) {
        self.label = label
        _text = text
        self.hint = hint
        identifier = id
        self.lines = lines
        self.company = company
        self.link = link
        self.locked = locked
        self.optional = optional
        self.submit = submit
        self.accessory = accessory
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(label)
                    .fontWeight(focused ? .bold : .medium)
                    .foregroundStyle(focused ? palette.accent : Color.secondary)
                    .animation(motion && !reduced ? .easeOut(duration: 0.16) : nil, value: focused)
                if optional { Spacer(); Text("Optional").foregroundStyle(.secondary) }
            }
            .font(.footnote).accessibilityHidden(true)
            HStack(spacing: 9) {
                if link {
                    Image(systemName: "link").foregroundStyle(.secondary).accessibilityHidden(true)
                }
                if company, let (image, background) = LogoCatalog.shared.logo(for: text) {
                    Image(uiImage: image).resizable().scaledToFit().frame(width: 19, height: 19)
                        .background(background == "dark" ? Color(white: 0.15) : .white)
                        .clipShape(RoundedRectangle(cornerRadius: 4)).accessibilityHidden(true)
                }
                Group {
                    if let lines {
                        TextField(hint, text: $text, axis: .vertical)
                            .lineLimit(lines).padding(.vertical, 10)
                    } else {
                        TextField(hint, text: $text)
                            .keyboardType(link ? .URL : .default)
                            .textInputAutocapitalization(link ? .never : .words)
                            .autocorrectionDisabled(link || company)
                            .submitLabel(link ? .go : .done)
                            .onSubmit { submit?() }
                    }
                }
                .font(.body.weight(identifier == "jobTitle" ? .medium : .regular))
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .focused($focused).disabled(locked)
                .accessibilityLabel(label).accessibilityIdentifier(identifier)
                accessory().font(.subheadline.weight(.semibold)).fixedSize(horizontal: true, vertical: false)
            }
            .padding(.horizontal, 13)
            .background(palette.canvas, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }
}

private struct PropertyRow: View {
    @Environment(\.dynamicTypeSize) private var size
    let label: String
    let icon: String
    let value: String
    var marker: Color?
    var symbol = "chevron.right"

    var body: some View {
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                                             : AnyLayout(HStackLayout(spacing: 10))
        layout {
            Label {
                Text(label).foregroundStyle(.primary)
            } icon: {
                Image(systemName: icon).frame(width: 20).foregroundStyle(.secondary)
            }
            .fixedSize(horizontal: !size.isAccessibilitySize, vertical: true)
            if !size.isAccessibilitySize { Spacer(minLength: 0) }
            HStack(spacing: 7) {
                if let marker { Circle().fill(marker).frame(width: 7, height: 7) }
                Text(value).lineLimit(2).multilineTextAlignment(.trailing)
                Image(systemName: symbol).font(.caption.weight(.medium))
            }
            .foregroundStyle(.secondary)
        }
        .labelStyle(.titleAndIcon).font(.callout).frame(maxWidth: .infinity, minHeight: 45, alignment: .leading)
        .contentShape(Rectangle())
    }
}
