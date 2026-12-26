import SwiftUI
import UniformTypeIdentifiers

@main struct ZebbyApp: App {
    @State private var ledger = Ledger()
    @AppStorage("palette") private var palette: Palette = .ember
    @AppStorage("appearance") private var appearance = "System"

    var body: some Scene {
        WindowGroup {
            Root().environment(ledger)
                .environment(\.palette, palette)
                .tint(palette.accent)
                .preferredColorScheme(appearance == "System" ? nil : appearance == "Light" ? .light : .dark)
        }
    }
}

private struct Root: View {
    @Environment(Ledger.self) private var ledger
    @Environment(\.palette) private var palette
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.accessibilityReduceMotion) private var reduced
    @AppStorage("motion") private var motion = true
    @State private var destination: Destination = .plans
    @State private var boardDraft: Job?
    @State private var celebration = false
    @State private var applicationID: String?

    private var useDock: Bool {
        if #available(iOS 18, *), UIDevice.current.userInterfaceIdiom == .pad, horizontal == .regular {
            return false
        }
        return true
    }

    var body: some View {
        @Bindable var ledger = ledger
        ZStack {
            palette.canvas.ignoresSafeArea()
            if ledger.current == nil {
                Welcome()
            } else {
                let tabBar: Visibility = useDock ? .hidden : .automatic
                let newListings = ledger.boards.reduce(0) { $0 + $1.added }
                TabView(selection: $destination) {
                    Roles(plan: true, pending: .constant(nil)) { id in
                        applicationID = id
                        destination = .applications
                    }
                    .toolbar(tabBar, for: .tabBar)
                    .tabItem { Label("Plan", systemImage: "doc.text.magnifyingglass") }.tag(Destination.plans)
                    Roles(plan: false, pending: $applicationID) { _ in }
                        .toolbar(tabBar, for: .tabBar)
                        .tabItem { Label("Applications", systemImage: "briefcase") }.tag(Destination.applications)
                    NavigationStack {
                        BoardsView { job in boardDraft = job }
                    }
                    .toolbar(tabBar, for: .tabBar)
                    .tabItem { Label("Boards", systemImage: "rectangle.3.group") }
                    .badge(newListings)
                    .tag(Destination.boards)
                    NavigationStack { Preferences() }
                        .toolbar(tabBar, for: .tabBar)
                        .tabItem { Label("Settings", systemImage: "gearshape") }.tag(Destination.settings)
                }
                .id(ledger.current?.id)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if useDock { PhoneDock(selection: $destination, newListings: newListings) }
                }
            }
            if celebration {
                OfferCelebration(animated: motion && !reduced)
                    .allowsHitTesting(false).transition(.opacity)
            }
        }
        .sheet(item: $boardDraft) { job in
            RoleEditor(initial: job) { _ in destination = .plans }
        }
        .reportErrors($ledger.error)
        .task(id: ledger.celebration) {
            guard ledger.celebration != nil else { return }
            celebration = true
            UIAccessibility.post(notification: .announcement, argument: "Congratulations on your offer!")
            do {
                try await Task.sleep(for: .seconds(3))
                withAnimation(.easeOut(duration: 0.2)) { celebration = false }
            } catch {}
        }
        .sensoryFeedback(.success, trigger: ledger.celebration)
        #if DEBUG
        .task {
            do { destination = try await PreviewContent.load(in: ledger) }
            catch { ledger.error = error.localizedDescription }
        }
        #endif
    }
}

private struct OfferCelebration: View {
    let animated: Bool
    @State private var falling = false
    var body: some View {
        GeometryReader { space in
            if animated {
                ForEach(0..<40, id: \.self) { i in
                    Group {
                        if i % 5 == 0 {
                            Zebra(size: 27)
                        } else {
                            HStack(spacing: 0) {
                                Color.black
                                Color.white
                                Color.black
                            }.frame(width: 10, height: 18)
                        }
                    }
                    .rotationEffect(.degrees(falling ? Double(i * 53 + 240) : 0))
                    .position(x: space.size.width * CGFloat((i * 37) % 101) / 100,
                              y: falling ? space.size.height + 44 : -44)
                    .animation(.easeIn(duration: 1.9).delay(Double((i * 7) % 13) / 13), value: falling)
                    .accessibilityHidden(true)
                }
            }
            Label("Congratulations on your offer!", systemImage: "party.popper.fill")
                .font(.headline).padding().background(.regularMaterial, in: Capsule())
                .frame(maxWidth: .infinity).padding()
        }.onAppear { falling = true }
    }
}

private struct Welcome: View {
    @Environment(Ledger.self) private var ledger
    @Environment(\.palette) private var palette
    @State private var picking = false
    var body: some View {
        GeometryReader { proxy in
            ScrollView {
                VStack(spacing: 18) {
                    Spacer(minLength: 24)
                    Zebra(size: min(144, proxy.size.width * 0.34))
                    Text("Zebby").font(.largeTitle.bold())
                    Text("Your job search, in one place.").font(.title2.weight(.semibold))
                        .multilineTextAlignment(.center)
                    Text("Save promising roles, compare your resume and follow each application from first contact to offer.")
                        .font(.body).foregroundStyle(.secondary).multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 30)
                    Button {
                        Task {
                            do { try await ledger.install() }
                            catch { ledger.error = error.localizedDescription }
                        }
                    } label: {
                        if ledger.busy { ProgressView().tint(palette.actionText) }
                        else { Label("Create database", systemImage: "plus") }
                    }.buttonStyle(PrimaryAction()).accessibilityIdentifier("createDatabase")
                    Button { picking = true } label: {
                        Label("Open existing database", systemImage: "folder")
                            .font(.headline).frame(maxWidth: .infinity, minHeight: 44)
                    }
                    #if DEBUG && targetEnvironment(simulator)
                    SampleWorkspaceButton()
                    #endif
                    Text("Open a copy from Files, including iCloud Drive.")
                        .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
                .disabled(ledger.busy)
                .frame(maxWidth: 420, minHeight: max(0, proxy.size.height - 68))
                .padding(32).frame(maxWidth: .infinity)
            }
        }
        .databasePicker(isPresented: $picking, ledger: ledger)
    }
}

extension View {
    func databasePicker(isPresented: Binding<Bool>, ledger: Ledger) -> some View {
        fileImporter(isPresented: isPresented, allowedContentTypes: [.data], allowsMultipleSelection: true) { result in
            Task { @MainActor in
                do {
                    let files = try result.get()
                    if !files.isEmpty { try await ledger.install(files: files) }
                } catch { ledger.error = error.localizedDescription }
            }
        }
    }
}
