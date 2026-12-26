import SwiftUI

enum Destination: String, CaseIterable {
    case plans = "Plan"
    case applications = "Applications"
    case boards = "Boards"
    case settings = "Settings"

    var icon: String { "Dock" + rawValue }

    var shortcut: KeyEquivalent {
        switch self {
        case .plans: "1"
        case .applications: "2"
        case .boards: "3"
        case .settings: "4"
        }
    }
}

/// The selected button receives the width of its label in addition to a full icon slot.
/// Keep the other three targets equal, even when switching to Applications.
struct DockMetrics {
    static let height: CGFloat = 52
    static let gap: CGFloat = 6
    let base: CGFloat
    let extra: CGFloat
    var showsLabel: Bool { extra > 0 }

    init(width: CGFloat, labelWidth: CGFloat) {
        let count = CGFloat(Destination.allCases.count)
        let label = ceil(labelWidth) + Self.gap
        extra = width >= count * 44 + label ? label : 0
        base = max(0, (width - extra) / count)
    }

    func width(selected: Bool) -> CGFloat { base + (selected ? extra : 0) }
}

struct PhoneDock: View {
    @Binding var selection: Destination
    let newListings: Int

    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.colorSchemeContrast) private var contrast
    @AppStorage("motion") private var motion = true
    @ScaledMetric(relativeTo: .footnote) private var labelSize: CGFloat = 13
    @State private var touches = 0

    // Match the Android dock and its inverse in dark mode, including the four outline glyphs.
    private let surface = Color(0x282726, 0xEEE9E0)
    private let ink = Color(0xFFFAF3, 0x272524)
    private let accent = Color(0xFFB292, 0x973C21)
    private var animate: Bool { motion && !reduced }

    var body: some View {
        GeometryReader { proxy in
            let label = (selection.rawValue as NSString).size(withAttributes: [
                .font: UIFont.systemFont(ofSize: labelSize, weight: .semibold)
            ])
            let metrics = DockMetrics(width: proxy.size.width, labelWidth: label.width)
            HStack(spacing: 0) {
                ForEach(Destination.allCases, id: \.self) { item in
                    button(item, metrics: metrics)
                }
            }
            .animation(animate ? .smooth(duration: 0.22) : nil, value: selection)
        }
        .frame(height: DockMetrics.height)
        .padding(.horizontal, 6)
        .frame(maxWidth: 420)
        .background(surface, in: Capsule())
        .clipShape(Capsule())
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity)
        .background(palette.canvas.ignoresSafeArea(edges: .bottom))
        .sensoryFeedback(.selection, trigger: touches)
    }

    private func button(_ item: Destination, metrics: DockMetrics) -> some View {
        let active = item == selection
        let title = item.rawValue
        let hint = item == .boards && newListings > 0
            ? "\(newListings) new \(newListings == 1 ? "listing" : "listings")" : ""
        let bounce = animate
        return Button {
            guard !active else { return }
            selection = item
            touches += 1
        } label: {
            HStack(spacing: DockMetrics.gap) {
                Image(item.icon).renderingMode(.template).resizable()
                    .frame(width: 21, height: 21)
                    .foregroundStyle(active ? accent : ink.opacity(contrast == .increased ? 1 : 0.81))
                    .overlay(alignment: .bottom) {
                        if active && !metrics.showsLabel {
                            Capsule().fill(ink).frame(width: 12, height: 2).offset(y: 7)
                        }
                    }
                    .keyframeAnimator(initialValue: CGFloat(1), trigger: active) { view, scale in
                        view.scaleEffect(bounce && active ? scale : 1)
                    } keyframes: { _ in
                        CubicKeyframe(0.935, duration: 0.063)
                        CubicKeyframe(1.025, duration: 0.115)
                        CubicKeyframe(0.994, duration: 0.083)
                        CubicKeyframe(1, duration: 0.069)
                    }
                if active && metrics.showsLabel {
                    Text(title).font(.system(size: labelSize, weight: .semibold))
                        .foregroundStyle(ink).lineLimit(1).fixedSize()
                        .transition(.opacity)
                }
            }
            .frame(width: metrics.width(selected: active), height: DockMetrics.height)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(hint)
        .accessibilityIdentifier("dock." + title)
        .accessibilityAddTraits(active ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Label(title, image: item.icon) }
        .keyboardShortcut(item.shortcut, modifiers: .command)
    }
}
