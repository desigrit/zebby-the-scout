import SwiftUI
import Charts

struct Activity {
    struct Day: Identifiable {
        let date: Date
        let counts: [JobStatus: Int]
        var total: Int { counts.values.reduce(0, +) }
        var id: Date { date }
    }

    let days: [Day]
    let average: Int?
    var recent: Int { days.reduce(0) { $0 + $1.total } }

    init(_ jobs: [Job], today: Date = .now, calendar: Calendar = .current) {
        let dated = Dictionary(grouping: jobs.filter { $0.appliedDate != nil }) {
            calendar.startOfDay(for: $0.appliedDate ?? today)
        }
        days = (-29...0).compactMap { index in
            guard let date = calendar.date(byAdding: .day, value: index, to: calendar.startOfDay(for: today)) else { return nil }
            return Day(date: date, counts: Dictionary(grouping: dated[date] ?? [], by: \.status).mapValues(\.count))
        }
        let scores = jobs.compactMap(\.score)
        average = scores.isEmpty ? nil : Int((Double(scores.reduce(0, +)) / Double(scores.count)).rounded())
    }
}

private struct ActivityChart: View {
    let activity: Activity
    @Binding var selection: Date?

    var body: some View {
        Chart(activity.days) { day in
            ForEach(JobStatus.allCases, id: \.self) { status in
                let count = day.counts[status] ?? 0
                BarMark(x: .value("Date", day.date, unit: .day), y: .value("Applications", count))
                    .foregroundStyle(status.ink)
                    .accessibilityLabel(day.date.formatted(date: .abbreviated, time: .omitted) + ", " + status.rawValue)
                    .accessibilityValue(String(count))
            }
            if let selection, Calendar.current.isDate(selection, inSameDayAs: day.date) {
                RuleMark(x: .value("Selected", day.date, unit: .day)).foregroundStyle(.secondary)
            }
        }
        .chartYScale(domain: 0...max(1, activity.days.map(\.total).max() ?? 0))
        .chartXAxis(.hidden).chartYAxis(.hidden)
        .chartXSelection(value: $selection)
    }
}

struct ActivityStrip: View {
    let jobs: [Job]
    var body: some View {
        let activity = Activity(jobs)
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                totals(activity)
                // Keep chart gestures in the detail sheet. The entire summary is a single button.
                Sparkline(activity: activity).frame(minWidth: 80).frame(height: 42)
                average(activity)
                Image(systemName: "chevron.right").foregroundStyle(.tertiary)
            }
            VStack(alignment: .leading) { totals(activity); average(activity) }
        }.padding(.vertical, 7).frame(maxWidth: .infinity).contentShape(Rectangle())
            .accessibilityElement(children: .combine)
    }
    private func totals(_ activity: Activity) -> some View {
        VStack(alignment: .leading) {
            Text("\(activity.recent)").font(.title3.bold()).monospacedDigit()
            Text("Last 30 days").font(.caption).foregroundStyle(.secondary)
        }.fixedSize(horizontal: true, vertical: false)
    }
    private func average(_ activity: Activity) -> some View {
        VStack(alignment: .trailing) {
            if let value = activity.average {
                Text("\(value)%").font(.title3.bold()).monospacedDigit()
                Text("Avg. match").font(.caption).foregroundStyle(.secondary)
            }
        }.fixedSize(horizontal: true, vertical: false)
    }
}

private struct Sparkline: View {
    let activity: Activity
    var body: some View {
        Canvas { context, size in
            let step = size.width / CGFloat(activity.days.count)
            let unit = (size.height - 1) / CGFloat(max(1, activity.days.map(\.total).max() ?? 0))
            let width = min(step * 0.68, 6)
            for (index, day) in activity.days.enumerated() {
                let x = step * (CGFloat(index) + 0.5) - width / 2
                var y = size.height
                if day.total == 0 {
                    context.fill(Path(roundedRect: CGRect(x: x, y: y - 2, width: width, height: 2), cornerRadius: 1),
                                 with: .color(.secondary.opacity(0.25)))
                }
                for status in JobStatus.allCases {
                    guard let count = day.counts[status] else { continue }
                    let height = CGFloat(count) * unit
                    y -= height
                    context.fill(Path(roundedRect: CGRect(x: x, y: y, width: width, height: max(1, height - 1)), cornerRadius: 1.6),
                                 with: .color(status.ink))
                }
            }
        }.accessibilityHidden(true).allowsHitTesting(false)
    }
}

struct ActivityDetail: View {
    let jobs: [Job]
    @Binding var filter: JobStatus?
    @State private var selected: Date?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.palette) private var palette

    var body: some View {
        let activity = Activity(jobs)
        NavigationStack {
            List {
                Section("Last 30 days") {
                    VStack(alignment: .leading, spacing: 16) {
                        if let selected, let day = activity.days.first(where: { Calendar.current.isDate($0.date, inSameDayAs: selected) }) {
                            Text("\(day.date.formatted(date: .abbreviated, time: .omitted)) · \(day.total)").font(.headline)
                            Text(JobStatus.allCases.compactMap { stage in
                                day.counts[stage].map { "\(stage.rawValue) \($0)" }
                            }.joined(separator: " · ")).font(.footnote)
                        } else {
                            Text("\(activity.recent) applications").font(.headline)
                        }
                        ActivityChart(activity: activity, selection: $selected).frame(height: 142)
                        HStack {
                            if let first = activity.days.first { Text(first.date.formatted(.dateTime.month().day())) }
                            Spacer()
                            Text("Today")
                        }.font(.caption).foregroundStyle(.secondary)
                    }.padding(.vertical, 6)
                }
                Section("All time") {
                    if let score = activity.average { LabeledContent("Average match", value: "\(score)%") }
                    ForEach(JobStatus.allCases, id: \.self) { status in
                        Button {
                            filter = status
                            dismiss()
                        } label: {
                            HStack {
                                Label(status.rawValue, systemImage: status.symbol)
                                Spacer()
                                Text(String(jobs.filter { $0.status == status }.count)).monospacedDigit()
                            }.foregroundStyle(status.ink).frame(minHeight: 36)
                        }
                    }
                    Button("All applications") { filter = nil; dismiss() }
                }
            }
            .scrollContentBackground(.hidden).background(palette.canvas)
            .navigationTitle("Activity")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}
