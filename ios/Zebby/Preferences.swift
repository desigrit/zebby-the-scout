import SwiftUI
import UniformTypeIdentifiers

struct FileBundle: Identifiable {
    let id = UUID()
    var urls: [URL]
}

struct ShareFiles: UIViewControllerRepresentable {
    var urls: [URL]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: urls, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

struct Preferences: View {
    @Environment(Ledger.self) private var ledger
    @Environment(\.palette) private var palette
    @AppStorage("palette") private var theme: Palette = .ember
    @AppStorage("appearance") private var appearance = "System"
    @AppStorage("motion") private var motion = true
    @State private var checking = false
    @State private var latest: URL?
    @State private var result = ""
    private let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""

    var body: some View {
        Form {
            AnalysisSettings()
            Section("Your data") {
                NavigationLink {
                    Workspaces()
                } label: {
                    LabeledContent("Workspace", value: ledger.current?.name ?? "")
                }
                NavigationLink {
                    ResumeLibrary()
                } label: {
                    LabeledContent("Resumes", value: String(ledger.resumes.count))
                }
            }
            Section("Appearance") {
                Picker("Appearance", selection: $appearance) {
                    ForEach(["System", "Light", "Dark"], id: \.self) { Text($0) }
                }
                LabeledContent("Theme", value: theme.rawValue)
                HStack {
                    ForEach(Palette.allCases, id: \.self) { option in
                        Button { theme = option } label: {
                            Circle().fill(option.accent).frame(width: 32, height: 32)
                                .overlay {
                                    if option == theme {
                                        Image(systemName: "checkmark").bold().foregroundStyle(option.actionText)
                                    }
                                }
                                .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                        }.buttonStyle(.plain).accessibilityLabel(option.rawValue)
                            .accessibilityAddTraits(option == theme ? .isSelected : [])
                    }
                }.sensoryFeedback(.selection, trigger: theme)
                Toggle("Animations", isOn: $motion)
            }
            Section {
                LabeledContent {
                    Text(version).foregroundStyle(.secondary)
                } label: {
                    HStack { Zebra(size: 36); Text("Zebby for iOS") }
                }
                if let latest {
                    Link("View new preview", destination: latest)
                } else {
                    Button { Task { await check() } } label: {
                        HStack { Text("Check for updates"); Spacer(); if checking { ProgressView() } }
                    }.disabled(checking)
                }
                Link("Report an issue", destination: URL(string: "https://github.com/desigrit/zebby-the-scout/issues")!)
                NavigationLink("Artwork and licenses") {
                    ScrollView {
                        Text(notices).font(.footnote).textSelection(.enabled).padding()
                    }.navigationTitle("Artwork and licenses")
                }
            } header: { Text("About") } footer: {
                if !result.isEmpty { Text(result) }
            }
        }
        .scrollContentBackground(.hidden).background(palette.canvas).navigationTitle("Settings")
        .toolbar { ToolbarItem(placement: .topBarLeading) { Zebra(size: 32) } }
    }

    private var notices: String {
        guard let url = Bundle.main.url(forResource: "NOTICES", withExtension: "txt", subdirectory: "company-logos") else { return "" }
        let dependencies = Bundle.main.url(forResource: "iOS-third-party", withExtension: "txt")
        return [dependencies, url].compactMap { $0 }.compactMap { try? String(contentsOf: $0, encoding: .utf8) }.joined(separator: "\n\n")
    }

    private func check() async {
        checking = true
        defer { checking = false }
        do {
            let endpoint = URL(string: "https://api.github.com/repos/desigrit/zebby-the-scout/releases?per_page=100")!
            let (data, response) = try await URLSession.shared.data(from: endpoint)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            let releases = try JSONDecoder().decode([PreviewRelease].self, from: data)
            latest = PreviewRelease.update(from: version, in: releases)
            result = latest == nil ? "You’re up to date." : "A newer iOS preview is available on GitHub."
        } catch { result = "Couldn’t check for updates. Try again later." }
    }
}

struct PreviewRelease: Decodable {
    var tag_name: String
    var draft: Bool
    static func update(from current: String, in releases: [Self]) -> URL? {
        let tags = releases.filter { !$0.draft && $0.tag_name.wholeMatch(of: #/ios-v[0-9]+\.[0-9]+\.[0-9]+/#) != nil }
        guard let newest = tags.map(\.tag_name).max(by: { $0.compare($1, options: .numeric) == .orderedAscending }),
              newest.compare("ios-v" + current, options: .numeric) == .orderedDescending else { return nil }
        return URL(string: "https://github.com/desigrit/zebby-the-scout/releases/tag/" + newest)
    }
}

private struct Workspaces: View {
    @Environment(Ledger.self) private var ledger
    @Environment(\.palette) private var palette
    @State private var picking = false
    @State private var sharing: FileBundle?
    @State private var exporting = false
    var body: some View {
        Form {
            Section("On this device") {
                ForEach(ledger.libraries) { library in
                    Button {
                        do { try ledger.open(library) } catch { ledger.error = error.localizedDescription }
                    } label: {
                        HStack {
                            Text(library.name).foregroundStyle(.primary)
                            Spacer()
                            if library == ledger.current { Image(systemName: "checkmark").accessibilityLabel("Current") }
                        }
                    }
                }
            }
            Section {
                Button("Create database", systemImage: "plus") {
                    Task {
                        do { try await ledger.install() } catch { ledger.error = error.localizedDescription }
                    }
                }
                Button("Open existing database", systemImage: "folder") { picking = true }
                #if DEBUG && targetEnvironment(simulator)
                SampleWorkspaceButton()
                #endif
                Button("Export both files", systemImage: "square.and.arrow.up") {
                    let store = ledger.store
                    exporting = true
                    Task {
                        defer { exporting = false }
                        do {
                            let directory = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
                            let files = try await Task.detached { try store.export(to: directory) }.value
                            sharing = FileBundle(urls: files)
                        } catch { ledger.error = error.localizedDescription }
                    }
                }
                if ledger.busy || exporting { ProgressView() }
            } footer: {
                Text("Close Zebby on your computer first. Select Applications.sqlite and its optional companion, Applications-boards.sqlite, together. Each import creates a separate copy. Export both files to take changes back to your computer.")
            }
        }
        .disabled(ledger.busy || exporting || !ledger.matching.isEmpty)
        .navigationTitle("Workspace").scrollContentBackground(.hidden).background(palette.canvas)
        .databasePicker(isPresented: $picking, ledger: ledger)
        .sheet(item: $sharing) { ShareFiles(urls: $0.urls) }
    }
}

struct ResumePicker: ViewModifier {
    @Environment(Ledger.self) private var ledger
    @Binding var presented: Bool
    var selected: (Resume) -> Void
    @State private var message: String?
    @State private var reading = false

    func body(content: Content) -> some View {
        content.disabled(reading)
            .overlay { if reading { ProgressView("Reading resume").padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16)) } }
            .fileImporter(isPresented: $presented, allowedContentTypes: [.pdf, .plainText, .init(filenameExtension: "docx") ?? .data]) { result in
                Task { @MainActor in
                    reading = true
                    defer { reading = false }
                    do { selected(try await ledger.addResume(result.get())) }
                    catch { message = error.localizedDescription }
                }
            }
            .reportErrors($message)
    }
}

private struct ResumeLibrary: View {
    @Environment(Ledger.self) private var ledger
    @Environment(\.palette) private var palette
    @State private var choosing = false
    @State private var deleting: Resume?
    @State private var sharing: FileBundle?
    var body: some View {
        List {
            Button("Add resume", systemImage: "doc.badge.plus") { choosing = true }
            ForEach(ledger.resumes) { resume in
                Button {
                    do {
                        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
                        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                        let url = folder.appending(component: (resume.name as NSString).lastPathComponent)
                        try ledger.store.resumeData(resume).write(to: url, options: [.atomic, .completeFileProtection])
                        sharing = FileBundle(urls: [url])
                    } catch { ledger.error = error.localizedDescription }
                } label: {
                    Label(resume.name, systemImage: "doc.text")
                }
                .swipeActions {
                    Button("Delete", role: .destructive) { deleting = resume }
                }
            }
        }
        .navigationTitle("Resumes").scrollContentBackground(.hidden).background(palette.canvas)
        .modifier(ResumePicker(presented: $choosing) { _ in })
        .sheet(item: $sharing) { ShareFiles(urls: $0.urls) }
        .confirmationDialog("Delete this resume?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            if let deleting {
                Button("Delete", role: .destructive) {
                    do { try ledger.store.delete(deleting); try ledger.refresh() }
                    catch { ledger.error = error.localizedDescription }
                }
            }
        }
    }
}
