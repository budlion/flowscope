import ActivityKit
import SwiftUI
import WidgetKit

@main
struct RelayCombWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RelayCombActivity.self) { context in
            VStack(spacing: 12) {
                HStack {
                    Image(systemName: "hexagon.fill").foregroundStyle(.teal)
                    Text("RelayComb").fontWeight(.semibold)
                    Text(context.attributes.overview ? "总览" : "当前任务")
                        .foregroundStyle(.secondary)
                    Spacer()
                    timestamp(context)
                }
                counters(context.state)
            }
            .padding(16)
            .activityBackgroundTint(Color(uiColor: .secondarySystemBackground).opacity(0.94))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label("RelayComb", systemImage: "hexagon.fill")
                        .font(.headline).foregroundStyle(.mint)
                }
                DynamicIslandExpandedRegion(.trailing) { timestamp(context) }
                DynamicIslandExpandedRegion(.bottom) {
                    counters(context.state).padding(.vertical, 4)
                }
            } compactLeading: {
                Image(systemName: context.isStale ? "clock" : "hexagon.fill")
                    .foregroundStyle(context.isStale ? .gray : .mint)
            } compactTrailing: {
                if context.isStale {
                    Text("—")
                } else {
                    let count = context.state.attention > 0 ? context.state.attention : context.state.active
                    Text(count > 99 ? "99+" : String(count)).monospacedDigit()
                        .foregroundStyle(context.state.attention > 0 ? .orange : .mint)
                }
            } minimal: {
                Image(systemName: context.isStale ? "clock" :
                        context.state.attention > 0 ? "exclamationmark.circle.fill" : "hexagon.fill")
                    .foregroundStyle(context.isStale ? .gray :
                        context.state.attention > 0 ? .orange : .mint)
            }
        }
    }

    private func timestamp(_ context: ActivityViewContext<RelayCombActivity>) -> some View {
        HStack(spacing: 4) {
            Text(context.isStale ? "上次记录" : "更新于")
            Text(Date(timeIntervalSince1970: context.state.observedAt), style: .time)
        }.font(.caption).foregroundStyle(.secondary).lineLimit(1)
    }

    private func counters(_ state: RelayCombActivity.ContentState) -> some View {
        HStack(alignment: .firstTextBaseline) {
            metric("运行中", state.active, "waveform", .teal)
            metric("已完成", state.completed, "checkmark.circle", .blue)
            metric("需关注", state.attention, "bell.badge", .orange)
        }
    }

    private func metric(_ label: String, _ count: Int, _ icon: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(label, systemImage: icon).font(.caption).foregroundStyle(.secondary)
            Text(String(count)).font(.title2.weight(.semibold).monospacedDigit())
                .foregroundStyle(color)
        }.frame(maxWidth: .infinity).accessibilityElement(children: .combine)
    }
}
