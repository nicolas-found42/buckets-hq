// The panel under the menu bar icon.
import SwiftUI

struct Panel: View {
    @ObservedObject var hq: HQ
    let open: (String) -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 34, height: 34).padding(3).background(LinearGradient(colors: [Color(xp: 0xFFF5D6), Color(xp: 0xF3B23C)], startPoint: .topLeading, endPoint: .bottomTrailing)).clipShape(RoundedRectangle(cornerRadius: 4)).overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Color(xp: 0xD6E3FF), lineWidth: 2))
                Text("Buckets HQ").font(XP.heading(16)).foregroundStyle(.white).shadow(color: .black.opacity(0.6), radius: 1, x: 1, y: 1); Spacer()
                if let i = hq.info, hq.phase == .running { Button(i.paused ? "Start the queue" : "Pause the queue") { Task { await hq.setPaused(!i.paused) } }.buttonStyle(XPButton()) }
            }.padding(9).background(XP.start)
            Rectangle().fill(Color(xp: 0xF0902C)).frame(height: 2)
            VStack(alignment: .leading, spacing: 9) { content }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(.white)
            VStack(alignment: .leading, spacing: 9) { updates; Toggle("Open when I log in", isOn: Binding(get: { hq.atLogin }, set: hq.setAtLogin)).toggleStyle(XPCheck()) }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(Color(xp: 0xD3E5FA))
            HStack {
                Button("Open Buckets HQ") { open("") }.buttonStyle(XPButton(main: true)); Spacer()
                Button { NSApp.terminate(nil) } label: { HStack(spacing: 6) { Image(systemName: "power").font(.system(size: 11, weight: .heavy)).frame(width: 20, height: 20).background(Color(xp: 0xD8421C)).clipShape(RoundedRectangle(cornerRadius: 3)).overlay(RoundedRectangle(cornerRadius: 3).strokeBorder(.white, lineWidth: 1)); Text("Quit").font(XP.font()) }.foregroundStyle(.white).contentShape(Rectangle()) }.buttonStyle(.plain).help("Confirmed hosted posts can go out after quitting")
            }.padding(9).background(LinearGradient(colors: [Color(xp: 0x4282D6), Color(xp: 0x245DBA), Color(xp: 0x1A4AA0)], startPoint: .top, endPoint: .bottom))
        }.font(XP.font()).foregroundStyle(.black).frame(width: 340).environment(\.colorScheme, .light)
    }

    @ViewBuilder private var content: some View {
        switch hq.phase {
        case .starting: HStack { XPMarquee().frame(width: 90, height: 14); Text("Starting") }
        case .stopped(let why): Text(why).foregroundStyle(XP.red).lineLimit(6); Button("Try again") { Task { await hq.tryAgain() } }.buttonStyle(XPButton())
        case .running:
            if let i = hq.info {
                ForEach(i.problems, id: \.self) { Label($0, systemImage: "exclamationmark.triangle.fill").foregroundStyle(XP.red).fixedSize(horizontal: false, vertical: true) }
                if i.sending { Label("Posting now", systemImage: "arrow.up.circle.fill").foregroundStyle(Color(xp: 0x1C6E12)) }
                if i.writing { Label("Making a post", systemImage: "pencil.circle.fill").foregroundStyle(XP.link) }
                if i.busy == true && !i.writing { Label("Working in background", systemImage: "sparkles").foregroundStyle(XP.link) }
                Text(i.paused ? "The queue is paused" : i.line.isEmpty ? "The queue is empty" : "Next up").font(XP.font(12, bold: true))
                ForEach(i.line.prefix(4)) { x in Button { open("#studio/\(x.id)") } label: { row(x, i) }.buttonStyle(.plain) }
                if i.line.count > 4 { Button("\(i.line.count - 4) more in the queue") { open("#queue") }.buttonStyle(XPLink()) }
                Button(i.drafts == 0 ? "No drafts are waiting" : i.drafts == 1 ? "1 draft is waiting" : "\(i.drafts) drafts are waiting") { open("#studio") }.buttonStyle(XPLink())
            }
        }
    }
    private func row(_ x: Info.Item, _ i: Info) -> some View {
        let time = x.at.map { Self.when($0, i.timezone) } ?? "When you start the queue"
        let schedule = x.awaitingHost ? "Awaiting hosted confirmation" : x.isHosted ? time + " · Hosted" : time
        return HStack(spacing: 10) {
            AsyncImage(url: x.cover.flatMap { URL(string: $0, relativeTo: hq.home) }) { $0.resizable().aspectRatio(contentMode: .fill) } placeholder: { Color(xp: 0xF1EFE2) }.frame(width: 32, height: 40).clipped().overlay(Rectangle().strokeBorder(Color(xp: 0xACA899), lineWidth: 1))
            VStack(alignment: .leading, spacing: 2) { Text(x.title).lineLimit(1); Text(schedule).font(XP.font(11)).foregroundStyle(Color(xp: 0x4F4F4F)) }
            Spacer(minLength: 0)
        }.contentShape(Rectangle()).accessibilityElement(children: .combine)
    }
    static func when(_ d: Date, _ zone: String) -> String { let f = DateFormatter(); f.dateStyle = .medium; f.timeStyle = .short; f.doesRelativeDateFormatting = true; f.timeZone = TimeZone(identifier: zone); return f.string(from: d) }

    @ViewBuilder private var updates: some View {
        HStack(spacing: 8) {
            if let w = hq.working { XPMarquee().frame(width: 60, height: 13); Text(w) }
            else {
                Text(hq.behind > 0 ? "\(hq.behind) new \(hq.behind == 1 ? "change" : "changes") on GitHub" : hq.note ?? "Up to date").fixedSize(horizontal: false, vertical: true); Spacer()
                Button(hq.behind > 0 ? "Update" : "Check for updates") { Task { if hq.behind > 0 { await hq.update() } else { await hq.look(asked: true) } } }.buttonStyle(XPButton())
            }
        }
        if hq.behind > 0, let n = hq.note { Text(n).font(XP.font(11)).foregroundStyle(Color(xp: 0x4F4F4F)) }
    }
}
