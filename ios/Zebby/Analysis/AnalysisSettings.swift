import Security
import SwiftUI

enum AnalysisKeychain {
    private static let unavailable = AnalysisProblem("Zebby could not access your Keychain. Unlock the device and try again.")

    private static func query(_ provider: AnalysisProvider) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.desigrit.zebby.analysis",
            kSecAttrAccount as String: provider.rawValue
        ]
    }

    static func read(_ provider: AnalysisProvider) throws -> String? {
        var match = query(provider)
        match[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(match as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data,
              let key = String(data: data, encoding: .utf8) else { throw unavailable }
        return key
    }

    static func write(_ key: String?, for provider: AnalysisProvider) throws {
        var match = query(provider)
        guard let key else {
            let status = SecItemDelete(match as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw unavailable }
            return
        }
        let clean = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, clean.utf8.allSatisfy({ (33...126).contains($0) }) else {
            throw AnalysisProblem("Check your API key for spaces or line breaks.")
        }
        let value = [kSecValueData as String: Data(clean.utf8)]
        let status = SecItemUpdate(match as CFDictionary, value as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw unavailable }
        match[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        match[kSecValueData as String] = value[kSecValueData as String]
        guard SecItemAdd(match as CFDictionary, nil) == errSecSuccess else { throw unavailable }
    }
}

struct AnalysisSettings: View {
    @AppStorage("analysis.provider") private var provider = AnalysisProvider.offline
    @AppStorage("analysis.autoMatch") private var autoMatch = false
    @AppStorage("analysis.server") private var server = ""
    @AppStorage("analysis.ollama.model") private var model = ""

    var body: some View {
        Section {
            Picker("Method", selection: $provider) {
                ForEach(AnalysisProvider.allCases, id: \.rawValue) { option in
                    Text(option.title).tag(option)
                }
            }
            .onChange(of: provider) { autoMatch = false }

            switch provider {
            case .offline:
                Label("Works offline", systemImage: "iphone").foregroundStyle(.secondary)
            case .ollama:
                TextField("Server URL", text: $server, prompt: Text("http://studio.local:11434"))
                    .keyboardType(.URL)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .onChange(of: server) { autoMatch = false }
                if (try? AnalysisEngine.ollamaURL(server)) != nil {
                    OllamaSettings(server: server, model: $model)
                        .id(server)
                        .onChange(of: model) { autoMatch = false }
                } else if !server.isEmpty {
                    Text("Use HTTPS, a private network address or a .local host.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            case .openai, .anthropic:
                KeySettings(provider: provider, autoMatch: $autoMatch).id(provider.rawValue)
            }
            Toggle("Match on save", isOn: $autoMatch)
        } header: {
            Text("Analysis")
        } footer: {
            switch provider {
            case .offline:
                Text("Compare frequent terms in the posting with your resume on this device. Choose a model for resume themes and a rewritten summary.")
            case .ollama:
                Text("Matching sends the posting, resume and summary to your server. Use a trusted network for HTTP. Match on save sends these automatically.")
            case .openai, .anthropic:
                Text("Matching sends the posting, resume and summary to \(provider.title) using your API account. Match on save does this automatically. Your key stays in Keychain on this device.")
            }
        }
    }
}

private struct OllamaSettings: View {
    let server: String
    @Binding var model: String
    @State private var loading = false
    @State private var names: [String] = []
    @State private var problem = ""

    var body: some View {
        if names.isEmpty {
            TextField("Model name", text: $model)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
        } else {
            Picker("Model", selection: $model) {
                if !names.contains(model) {
                    Text(model.isEmpty ? "Choose a model" : model).tag(model)
                }
                ForEach(names, id: \.self) { name in Text(name).tag(name) }
            }
        }
        Button {
            loading = true
        } label: {
            HStack {
                Text(names.isEmpty ? "Load server models" : "Refresh server models")
                if loading { ProgressView().controlSize(.small) }
            }
        }
        .disabled(loading)
        .task(id: loading) {
            guard loading else { return }
            defer { loading = false }
            do {
                problem = ""
                names = try await AnalysisEngine.ollamaModels(server)
            } catch {
                if !Task.isCancelled { problem = error.localizedDescription }
            }
        }
        if !problem.isEmpty { Text(problem).font(.footnote).foregroundStyle(.red) }
    }
}

private struct KeySettings: View {
    let provider: AnalysisProvider
    @Binding var autoMatch: Bool
    @State private var saved = false
    @State private var newKey = ""
    @State private var error = ""
    @State private var current: AnalysisModel?
    @State private var removing = false

    var body: some View {
        Group {
            if let selected = current {
                Picker("Model", selection: Binding(
                    get: { selected.id },
                    set: { id in
                        autoMatch = false
                        UserDefaults.standard.set(id, forKey: "analysis.\(provider.rawValue).model")
                        current = provider.model
                    }
                )) {
                    ForEach(provider.models) { model in Text(model.name).tag(model.id) }
                }
                ThinkingPicker(model: selected).id(selected.id)
            }
            if saved {
                Button("Remove API key", role: .destructive) { removing = true }
                    .confirmationDialog("Remove the \(provider.title) key?", isPresented: $removing, titleVisibility: .visible) {
                        Button("Remove key", role: .destructive) { update(key: nil) }
                    }
            } else {
                SecureField("API key", text: $newKey)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .onSubmit { update(key: newKey) }
                Button("Save key") { update(key: newKey) }.disabled(newKey.isEmpty)
            }
            if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.red) }
        }
        .task {
            current = provider.model
            do { saved = try AnalysisKeychain.read(provider) != nil }
            catch { self.error = error.localizedDescription }
        }
    }

    private func update(key: String?) {
        do {
            try AnalysisKeychain.write(key, for: provider)
            autoMatch = false
            newKey = ""
            saved = key != nil
            error = ""
        } catch { self.error = error.localizedDescription }
    }
}

private struct ThinkingPicker: View {
    let model: AnalysisModel
    @AppStorage private var effort: String

    init(model: AnalysisModel) {
        self.model = model
        _effort = AppStorage(wrappedValue: model.effort, "analysis.thinking.\(model.id)")
    }

    var body: some View {
        Picker("Thinking", selection: $effort) {
            ForEach(model.values, id: \.self) { value in
                Text(value == "xhigh" ? "Extra high" : value.capitalized).tag(value)
            }
        }
    }
}
