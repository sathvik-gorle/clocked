import ClockedCore
import SwiftUI

struct DashboardView: View {
    let model: AppModel
    let openSettings: () -> Void

    var body: some View {
        let totals = model.totals // one pass per tick, shared by every section
        VStack(spacing: 0) {
            header
            Hairline()
            TimerSection(model: model)
            Hairline()
            TodaySection(model: model, totals: totals)
            if !model.others.isEmpty {
                Hairline()
                RoommatesSection(model: model, totals: totals)
            }
            Hairline()
            WeekSection(model: model, totals: totals)
            Hairline()
            footer
        }
    }

    private var header: some View {
        HStack(spacing: 8) {
            Wordmark()
            if let name = model.workspace?.name {
                Text(name)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            Spacer(minLength: 8)
            ConnectionBadge(connection: model.connection)
        }
        .padding(.horizontal, Theme.pad)
        .padding(.vertical, 12)
    }

    private var footer: some View {
        HStack(spacing: 2) {
            if model.config?.webURL != nil {
                QuietButton(title: "Open clocked", systemImage: "arrow.up.right") { model.openWeb() }
            }
            Spacer()
            QuietButton(title: "Settings", action: openSettings)
            QuietButton(title: "Quit", action: model.quit)
        }
        .padding(.horizontal, Theme.pad - 8)
        .padding(.vertical, 8)
    }
}

struct ConnectionBadge: View {
    let connection: AppModel.Connection
    var body: some View {
        HStack(spacing: 5) {
            Dot(color: connection == .online ? Theme.lime.opacity(0.9) : Theme.faint, size: 6)
            Text(connection == .online ? "Synced" : "Offline")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(connection == .online ? Theme.faint : Theme.muted)
        }
        .accessibilityElement(children: .combine)
        .help(connection == .online
            ? "Up to date with the server."
            : "Can't reach the server. A running timer keeps counting; start and pause need a connection.")
    }
}

// ───────────────────────────── my timer ─────────────────────────────

struct TimerSection: View {
    let model: AppModel

    var body: some View {
        let session = model.mySession
        let elapsed = session.map(model.elapsed) ?? 0
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(Format.clock(elapsed))
                    .font(.system(size: 46, weight: .medium).monospacedDigit())
                    .kerning(-1.2)
                    .foregroundStyle(session == nil ? Theme.faint : Theme.fg)
                    .contentTransition(.identity)
                    .accessibilityLabel(session == nil ? "Timer stopped" : "Focusing for \(Format.duration(elapsed))")
                HStack(spacing: 6) {
                    if session != nil { Dot(color: Color(model.myColor), size: 6) }
                    Text(statusLine(session))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                    Spacer(minLength: 6)
                    CategoryMenu(model: model, current: session?.category ?? model.selectedCategory)
                }
            }
            Button(action: model.toggle) {
                HStack(spacing: 7) {
                    Image(systemName: session == nil ? "play.fill" : "pause.fill")
                        .font(.system(size: 11, weight: .bold))
                    Text(session == nil ? "Start focus" : "Pause")
                    Text(HotKey.displayString)
                        .font(.system(size: 11, weight: .medium))
                        .opacity(model.hotkeyEnabled ? 0.55 : 0)
                        .frame(width: model.hotkeyEnabled ? nil : 0)
                }
            }
            .buttonStyle(PillButtonStyle(
                fill: session == nil ? Color(model.myColor) : Theme.surface2,
                foreground: session == nil ? .black : Theme.fg,
                stroke: session == nil ? .clear : Theme.borderStrong
            ))
            .disabled(model.busy)
            if let notice = model.notice {
                Text(notice)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.danger)
                    .fixedSize(horizontal: false, vertical: true)
                    .transition(.opacity)
            }
        }
        .padding(Theme.pad)
        .animation(.easeOut(duration: 0.15), value: model.notice)
    }

    private func statusLine(_ session: FocusSession?) -> String {
        if let session {
            return "Focusing since \(time(session.startedAt))"
        }
        let last = model.sessions.last { $0.userId == model.user?.id && $0.endedAt != nil }
        if let end = last?.endedAt, DayMath.dayKey(end, model.timeZone) == model.today {
            return "On a break since \(time(end))"
        }
        return "Ready when you are"
    }

    private func time(_ date: Date) -> String {
        date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, timeZone: model.timeZone))
    }
}

struct CategoryMenu: View {
    let model: AppModel
    let current: String?

    var body: some View {
        Menu {
            Button("No category") { model.setCategory(nil) }
            Divider()
            ForEach(model.categories, id: \.self) { c in
                Button(c) { model.setCategory(c) }
            }
        } label: {
            Text(current ?? "No category")
                .font(.system(size: 12))
                .foregroundStyle(current == nil ? Theme.faint : Theme.muted)
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.visible)
        .fixedSize()
        .help("Category for this session")
    }
}

// ───────────────────────────── today ─────────────────────────────

struct TodaySection: View {
    let model: AppModel
    let totals: Totals

    var body: some View {
        let uid = model.user?.id ?? ""
        let seconds = totals.seconds(uid, on: model.today)
        let goal = model.me?.dailyGoalMinutes ?? 0
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                SectionLabel(text: "Today")
                Spacer()
                Text(Format.duration(seconds))
                    .font(.system(size: 13, weight: .semibold).monospacedDigit())
                    .foregroundStyle(Theme.fg)
                if goal > 0 {
                    Text("of \(Format.goal(minutes: goal))")
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(Theme.faint)
                }
            }
            if goal > 0 {
                ProgressLine(Format.progress(seconds, goalMinutes: goal), color: Color(model.myColor))
            }
        }
        .padding(.horizontal, Theme.pad)
        .padding(.vertical, 12)
    }
}

// ───────────────────────────── roommates ─────────────────────────────

struct RoommatesSection: View {
    let model: AppModel
    let totals: Totals

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionLabel(text: model.others.count == 1 ? "Roommate" : "Roommates")
            ForEach(model.others) { m in
                let session = model.running(m.userId)
                HStack(spacing: 10) {
                    Dot(color: .member(m.color), hollow: session == nil)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(m.displayName)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.fg)
                            .lineLimit(1)
                        Text("\(session == nil ? "On a break" : "Focusing") · \(Format.duration(totals.seconds(m.userId, on: model.today))) today")
                            .font(.system(size: 11).monospacedDigit())
                            .foregroundStyle(Theme.faint)
                    }
                    Spacer()
                    if let session {
                        Text(Format.clock(model.elapsed(session)))
                            .font(.system(size: 15, weight: .medium).monospacedDigit())
                            .foregroundStyle(Color.member(m.color))
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, Theme.pad)
        .padding(.vertical, 12)
    }
}

// ───────────────────────────── week ─────────────────────────────

struct WeekSection: View {
    let model: AppModel
    let totals: Totals

    var body: some View {
        let range = model.weekRange
        let rows = model.members.map { m in (m, totals.seconds(m.userId, from: range.from, to: range.to)) }
        let together = rows.reduce(0) { $0 + $1.1 }
        let goal = model.workspace?.sharedWeeklyGoalMinutes ?? 0
        VStack(alignment: .leading, spacing: 9) {
            SectionLabel(text: "This week")
            ForEach(rows, id: \.0.userId) { m, seconds in
                HStack(spacing: 10) {
                    Dot(color: .member(m.color), size: 6)
                    Text(m.userId == model.user?.id ? "You" : m.displayName)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                    Spacer()
                    Text(Format.duration(seconds))
                        .font(.system(size: 12, weight: .medium).monospacedDigit())
                        .foregroundStyle(Theme.fg)
                }
            }
            if goal > 0 {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("Together")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.muted)
                        Spacer()
                        Text(Format.duration(together))
                            .font(.system(size: 12, weight: .semibold).monospacedDigit())
                            .foregroundStyle(Theme.fg)
                        Text("of \(Format.goal(minutes: goal))")
                            .font(.system(size: 12).monospacedDigit())
                            .foregroundStyle(Theme.faint)
                    }
                    ProgressLine(segments: rows.map { m, s in
                        (Format.progress(s, goalMinutes: goal), Color.member(m.color))
                    })
                }
                .padding(.top, 4)
            }
        }
        .padding(.horizontal, Theme.pad)
        .padding(.vertical, 12)
    }
}
