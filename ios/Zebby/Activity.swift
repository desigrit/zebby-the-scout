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
                ActivityChart(activity: activity, selection: .constant(nil)).frame(minWidth: 80, minHeight: 44)
                    .allowsHitTesting(false)
                average(activity)
                Image(systemName: "chevron.right").foregroundStyle(.tertiary)
            }
            VStack(alignment: .leading) { totals(activity); average(activity) }
        }.padding(.vertical, 6)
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
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}
