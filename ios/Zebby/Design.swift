import SwiftUI

private extension UIColor {
    convenience init(rgb: Int) {
        self.init(red: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                  blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }
}

extension Color {
    init(_ light: Int, _ dark: Int) {
        self.init(uiColor: UIColor { UIColor(rgb: $0.userInterfaceStyle == .dark ? dark : light) })
    }
}

enum Palette: String, CaseIterable {
    case ember = "Ember", pine = "Pine", ink = "Ink", plum = "Plum", ochre = "Ochre"

    var accent: Color {
        switch self {
        case .ember: Color(0xA6442B, 0xFFAC8C)
        case .pine: Color(0x236752, 0x84D7B5)
        case .ink: Color(0x3F5D98, 0xA2C0FF)
        case .plum: Color(0x79436B, 0xEBA8D7)
        case .ochre: Color(0x8B5A17, 0xF2BD7D)
        }
    }
    var canvas: Color {
        switch self {
        case .ember: Color(0xF8F6F3, 0x23211F)
        case .pine: Color(0xEFF5EF, 0x1E2723)
        case .ink: Color(0xF0F3F9, 0x1E222C)
        case .plum: Color(0xF6F0F4, 0x2A2028)
        case .ochre: Color(0xF8F2E8, 0x27221B)
        }
    }
    var paper: Color { Color(0xFFFFFF, 0x343230) }
    var actionText: Color { Color(0xFFFFFF, 0x211C1A) }
}

private struct PaletteKey: EnvironmentKey {
    static let defaultValue: Palette = .ember
}

extension EnvironmentValues {
    var palette: Palette {
        get { self[PaletteKey.self] }
        set { self[PaletteKey.self] = newValue }
    }
}

extension JobStatus {
    var ink: Color {
        switch self {
        case .applied: Color(0x625D58, 0xC6C1BC)
        case .heardBack: Color(0x855B15, 0xF3C86F)
        case .interview: Color(0x17664A, 0x87D8B3)
        case .offer: Color(0x215EAA, 0x9BC9FF)
        case .rejected: Color(0xA13729, 0xFFAC95)
        case .declined: Color(0x765295, 0xCEB8F1)
        }
    }
    var symbol: String {
        switch self {
        case .applied: "paperplane"
        case .heardBack: "bubble.left"
        case .interview: "calendar.badge.clock"
        case .offer: "party.popper"
        case .rejected: "minus.circle"
        case .declined: "nosign"
        }
    }
}

struct Zebra: View {
    var size: CGFloat

    // The original desktop PNG is bundled as a file outside the asset catalog.
    static let image = Bundle.main.path(forResource: "brand-icon", ofType: "png")
        .flatMap { UIImage(contentsOfFile: $0) }

    var body: some View {
        Image(uiImage: Self.image ?? UIImage()).renderingMode(.original)
            .resizable().scaledToFit().frame(width: size, height: size)
            .clipShape(Circle()).accessibilityHidden(true)
    }
}

struct PrimaryAction: ButtonStyle {
    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.isEnabled) private var enabled
    @AppStorage("motion") private var motion = true
    @State private var width: CGFloat = 360

    func makeBody(configuration: Configuration) -> some View {
        let compression = min(0.065, 12 / max(1, width))
        let shouldAnimate = motion && !reduced
        return configuration.label.font(.headline)
            .padding(.horizontal, 16).padding(.vertical, 14)
            .frame(maxWidth: .infinity, minHeight: 50)
            .foregroundStyle(palette.actionText)
            .background(palette.accent, in: Capsule())
            .background(GeometryReader { proxy in
                Color.clear.onChange(of: proxy.size.width, initial: true) { _, new in width = new }
            })
            .keyframeAnimator(initialValue: CGFloat(1), trigger: configuration.isPressed) { view, scale in
                view.scaleEffect(shouldAnimate ? scale : 1)
            } keyframes: { _ in
                if configuration.isPressed {
                    CubicKeyframe(1 - compression, duration: 0.063)
                    CubicKeyframe(1 + compression * 0.39, duration: 0.115)
                    CubicKeyframe(1 - compression * 0.09, duration: 0.083)
                    CubicKeyframe(1, duration: 0.069)
                } else {
                    CubicKeyframe(1, duration: 0.15)
                }
            }
            .opacity(!enabled ? 0.48 : configuration.isPressed ? 0.84 : 1)
            .contentShape(Capsule())
    }
}

struct Score: View {
    let value: Int
    var color: Color {
        if value >= 80 { return JobStatus.interview.ink }
        if value >= 60 { return JobStatus.heardBack.ink }
        return JobStatus.rejected.ink
    }
    var body: some View {
        VStack(alignment: .trailing, spacing: 5) {
            Text("\(value)%").font(.subheadline.weight(.semibold)).monospacedDigit()
            Capsule().fill(color.opacity(0.15)).frame(width: 40, height: 4)
                .overlay(alignment: .leading) {
                    Capsule().fill(color).frame(width: 0.4 * CGFloat(min(100, max(0, value))))
                }
        }
        .fixedSize()
        .accessibilityElement(children: .ignore).accessibilityLabel("\(value) percent match")
    }
}

// Read the shared WebP pack directly. A shared short name never chooses an arbitrary employer.
struct LogoCatalog {
    private struct Index: Decodable {
        struct Entry: Decodable {
            let size: Int
            let names: [String]
            let background: String
        }
        var entries: [Entry]
    }
    private var exact: [String: Int] = [:]
    private var variants: [String: Int] = [:]
    private var ranges: [(Range<Int>, String)] = []
    private var artwork = Data()
    private static let spaces = try! NSRegularExpression(pattern: #"\s+"#)
    static let shared = LogoCatalog()

    init() {
        guard let folder = Bundle.main.resourceURL?.appendingPathComponent("company-logos"),
              let data = try? Data(contentsOf: folder.appendingPathComponent("index.json")),
              let catalog = try? JSONDecoder().decode(Index.self, from: data),
              let pack = try? Data(contentsOf: folder.appendingPathComponent("artwork.bin"), options: .mappedIfSafe)
        else { return }
        artwork = pack
        var offset = 0
        for (id, entry) in catalog.entries.enumerated() {
            guard let first = entry.names.first, entry.size > 0, offset + entry.size <= pack.count else { break }
            ranges.append((offset..<(offset + entry.size), entry.background))
            exact[Self.normalize(first)] = id
            for name in entry.names {
                let key = Self.short(Self.normalize(name))
                guard !key.isEmpty else { continue }
                variants[key] = (variants[key] ?? id) == id ? id : -1
            }
            offset += entry.size
        }
    }

    private static func normalize(_ string: String) -> String {
        let text = string.trimmingCharacters(in: .whitespacesAndNewlines)
            .precomposedStringWithCompatibilityMapping.lowercased()
        return spaces.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: " ")
    }

    private static func short(_ text: String) -> String {
        text.folding(options: .diacriticInsensitive, locale: Locale(identifier: "en_US_POSIX"))
            .filter { !" -‐‑’'".contains($0) }
    }

    func logo(for company: String) -> (UIImage, String)? {
        let name = Self.normalize(company)
        let base = name.replacingOccurrences(
            of: #"(?:[,\s]+(?:incorporated|inc|corporation|corp|llc|ltd|limited|plc|pbc|gmbh|sarl|pty|pvt)\.?)+$"#,
            with: "", options: .regularExpression)
        guard let id = exact[name] ?? exact[base] ?? variants[Self.short(name)] ?? variants[Self.short(base)],
              ranges.indices.contains(id) else { return nil }
        let (range, background) = ranges[id]
        guard let image = UIImage(data: artwork.subdata(in: range)) else { return nil }
        return (image, background)
    }
}

struct EmployerIcon: View {
    let company: String
    @Environment(\.palette) private var palette

    var body: some View {
        Group {
            if let (image, background) = LogoCatalog.shared.logo(for: company) {
                Image(uiImage: image).resizable().scaledToFit().padding(8)
                    .background(background == "dark" ? Color(white: 0.15) : .white)
            } else {
                Text(String(company.trimmingCharacters(in: .whitespaces).first ?? "?").uppercased())
                    .font(.headline).foregroundStyle(palette.accent)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(palette.accent.opacity(0.1))
            }
        }
        .frame(width: 44, height: 44).clipShape(RoundedRectangle(cornerRadius: 12))
        .accessibilityHidden(true)
    }
}

extension View {
    func reportErrors(_ message: Binding<String?>) -> some View {
        alert("Zebby", isPresented: Binding(get: { message.wrappedValue != nil }, set: { if !$0 { message.wrappedValue = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(message.wrappedValue ?? "") }
    }
}
