import SwiftUI

/// The portable chart fence. Shared examples live in packages/shared/test-fixtures/markdown-charts.json.
public nonisolated struct MarkdownChart: Hashable, Sendable {
  struct Row: Hashable, Sendable {
    let label: String
    let amount: String
    let share: String?
    let fraction: Double
  }
  let source: String
  let title: String
  let total: String?
  let rows: [Row]

  static func parse(_ source: String) -> Self? {
    guard source.utf16.count <= 4096 else { return nil }
    let lines = source.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n")
    func fields(_ line: String) -> [String] {
      line.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }
    guard (3...9).contains(lines.count) else { return nil }
    let header = fields(lines[0])
    guard header.count == 3, ["stack", "bars"].contains(header[0]),
          (1...120).contains(header[1].utf16.count), (1...24).contains(header[2].utf16.count) else { return nil }
    let stack = header[0] == "stack"
    let unit = header[2]
    let percent = unit == "%"
    var entries: [(label: String, value: Int)] = []
    for line in lines.dropFirst() {
      let parts = fields(line)
      guard parts.count == 2, (1...120).contains(parts[0].utf16.count),
            parts[1].wholeMatch(of: /[0-9]{1,9}(\.[0-9]{1,3})?/) != nil,
            let number = Double(parts[1]) else { return nil }
      entries.append((parts[0], Int((number * 1000).rounded())))
    }
    let values = entries.map(\.value)
    let sum = values.reduce(0, +)
    guard let maximum = values.max(), sum > 0,
          !percent || (maximum <= 100_000 && (!stack || sum == 100_000)) else { return nil }
    let scale = stack ? sum : (percent ? 100_000 : maximum)
    func amount(_ value: Int) -> String {
      (Double(value) / 1000).formatted(.number.precision(.fractionLength(0...3))) + (percent ? "%" : " " + unit)
    }
    let shares = stack && !percent ? percentages(values, sum: sum) : nil
    let rows = entries.enumerated().map { i, item in
      Row(label: item.label, amount: amount(item.value), share: shares?[i], fraction: Double(item.value) / Double(scale))
    }
    return Self(source: source, title: header[1], total: stack ? amount(sum) : nil, rows: rows)
  }

  // Allocate the remaining tenths to the largest remainders. Never erase a tiny slice.
  private static func percentages(_ values: [Int], sum: Int) -> [String] {
    var tenths = values.map { $0 * 1000 / sum }
    let remainders = values.map { $0 * 1000 % sum }
    let order = values.indices.sorted { remainders[$0] > remainders[$1] }
    for i in order.prefix(1000 - tenths.reduce(0, +)) { tenths[i] += 1 }
    return tenths.enumerated().map { i, n in
      if n == 0 && values[i] > 0 { return "<0.1%" }
      if n == 1000 && values[i] < sum { return ">99.9%" }
      return (Double(n) / 10).formatted() + "%"
    }
  }
}

struct MarkdownChartView: View {
  let chart: MarkdownChart
  private let colors = ["indigo", "teal", "amber", "sky", "rose", "gray", "violet", "lime"]

  var body: some View {
    VStack(alignment: .leading, spacing: WeaveSpacing.s3) {
      HStack(alignment: .firstTextBaseline) {
        Text(chart.title).weaveFont(.headline)
        if let total = chart.total {
          Spacer(minLength: WeaveSpacing.s2)
          Text(total).foregroundStyle(Color.weave.muted)
        }
      }.accessibilityElement(children: .combine)
      if chart.total != nil { bar(nil) }
      ForEach(chart.rows.indices, id: \.self) { i in
        let row = chart.rows[i]
        VStack(alignment: .leading, spacing: WeaveSpacing.s1) {
          HStack(alignment: .firstTextBaseline, spacing: WeaveSpacing.s2) {
            if chart.total != nil {
              Circle().fill(Color.weave.tint(colors[i])).frame(width: 10, height: 10)
            }
            Text(row.label)
            Spacer(minLength: 0)
            Text(row.amount).fontWeight(.medium)
            if let share = row.share { Text(share).foregroundStyle(Color.weave.muted) }
          }
          if chart.total == nil { bar(i) }
        }.accessibilityElement(children: .combine)
      }
    }
    .weaveFont(.callout)
    .monospacedDigit()
    .foregroundStyle(Color.weave.ink)
    .fixedSize(horizontal: false, vertical: true)
    .padding(WeaveSpacing.s3)
    .background(Color.weave.panel, in: RoundedRectangle(cornerRadius: WeaveRadius.md))
    .overlay(RoundedRectangle(cornerRadius: WeaveRadius.md).strokeBorder(Color.weave.line, lineWidth: WeaveSize.hairline))
  }

  private func bar(_ index: Int?) -> some View {
    GeometryReader { bounds in
      HStack(spacing: 0) {
        ForEach(chart.rows.indices, id: \.self) { i in
          if index == nil || index == i {
            Rectangle().fill(Color.weave.tint(colors[index == nil ? i : 0]))
              .frame(width: bounds.size.width * chart.rows[i].fraction)
          }
        }
      }
    }
    .frame(height: index == nil ? 20 : 8)
    .background(Color.weave.sunken)
    .clipShape(RoundedRectangle(cornerRadius: WeaveRadius.sm))
    .accessibilityHidden(true)
  }
}
