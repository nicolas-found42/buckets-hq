// Windows XP parts for the Mac side: colors, buttons, the title bar, the start-up screen and message boxes.
// `@State` is a macro in newer SDKs and the command line tools can't expand it, so State is stored without the @.
import SwiftUI

extension Color {
    init(xp hex: UInt32) { self.init(red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255) }
}
enum XP {
    static let face = Color(xp: 0xECE9D8), edge = Color(xp: 0x0831D9), link = Color(xp: 0x0A3EC4), red = Color(xp: 0xB3200B)
    static let title = LinearGradient(stops: [.init(color: Color(xp: 0x0997FF), location: 0), .init(color: Color(xp: 0x0053EE), location: 0.08), .init(color: Color(xp: 0x0050EE), location: 0.4), .init(color: Color(xp: 0x0066FF), location: 0.9), .init(color: Color(xp: 0x003DD7), location: 1)], startPoint: .top, endPoint: .bottom)
    static let start = LinearGradient(colors: [Color(xp: 0x1868CE), Color(xp: 0x1164CF), Color(xp: 0x2170DD), Color(xp: 0x0D56BD)], startPoint: .top, endPoint: .bottom)
    static func font(_ size: CGFloat = 12, bold: Bool = false) -> Font { .custom(bold ? "Tahoma-Bold" : "Tahoma", fixedSize: size) }
    static func heading(_ size: CGFloat) -> Font { .custom("TrebuchetMS-Bold", fixedSize: size) }
}

/// A Luna push button. `main` has the blue ring of a default button.
struct XPButton: ButtonStyle {
    var main = false
    func makeBody(configuration c: Configuration) -> some View { Face(c: c, main: main) }
    private struct Face: View {
        let c: Configuration, main: Bool; let over = State(initialValue: false); @Environment(\.isEnabled) private var on
        var body: some View {
            c.label.font(XP.font()).foregroundStyle(on ? Color.black : Color(xp: 0x8A877A)).padding(.horizontal, 11).frame(minHeight: 23)
                .background(LinearGradient(colors: c.isPressed ? [Color(xp: 0xCDCAC3), Color(xp: 0xF2F2F1)] : [.white, Color(xp: 0xECEBE5), Color(xp: 0xD8D0C4)], startPoint: .top, endPoint: .bottom))
                .overlay(RoundedRectangle(cornerRadius: 2).inset(by: 1.5).strokeBorder(over.wrappedValue && on ? Color(xp: 0xF8B636) : Color(xp: 0x98B8EA), lineWidth: 2).opacity((over.wrappedValue || main) && on && !c.isPressed ? 1 : 0))
                .clipShape(RoundedRectangle(cornerRadius: 3)).overlay(RoundedRectangle(cornerRadius: 3).strokeBorder(on ? Color(xp: 0x003C74) : Color(xp: 0xC9C7BA), lineWidth: 1))
                .contentShape(Rectangle()).onHover { over.wrappedValue = $0 }
        }
    }
}
struct XPLink: ButtonStyle { func makeBody(configuration c: Configuration) -> some View { c.label.font(XP.font()).underline().foregroundStyle(c.isPressed ? XP.red : XP.link).contentShape(Rectangle()) } }
struct XPCheck: ToggleStyle {
    func makeBody(configuration c: Configuration) -> some View {
        Button { c.isOn.toggle() } label: {
            HStack(spacing: 6) {
                ZStack { Rectangle().fill(LinearGradient(colors: [Color(xp: 0xDCDCD7), .white], startPoint: .topLeading, endPoint: .bottomTrailing)); Rectangle().strokeBorder(Color(xp: 0x1C5180), lineWidth: 1); if c.isOn { Image(systemName: "checkmark").font(.system(size: 9, weight: .black)).foregroundStyle(Color(xp: 0x21A121)) } }.frame(width: 13, height: 13)
                c.label.font(XP.font())
            }.contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityAddTraits(.isToggle).accessibilityValue(c.isOn ? "On" : "Off")
    }
}

/// The square buttons at the right of a title bar.
struct XPCaption: View {
    enum Kind { case min, max, close }
    let kind: Kind, label: String, action: () -> Void; private let over = State(initialValue: false)
    var body: some View {
        Button(action: action) {
            ZStack {
                RoundedRectangle(cornerRadius: 3).fill(LinearGradient(colors: kind == .close ? [Color(xp: 0xF0A792), Color(xp: 0xE0502B), Color(xp: 0xC93410)] : [Color(xp: 0x7FA7F3), Color(xp: 0x2F6AE4), Color(xp: 0x1B50CF)], startPoint: .topLeading, endPoint: .bottomTrailing))
                RoundedRectangle(cornerRadius: 3).strokeBorder(.white, lineWidth: 1)
                switch kind {
                case .min: Rectangle().fill(.white).frame(width: 7, height: 3).offset(x: -2, y: 5)
                case .max: Rectangle().strokeBorder(.white, lineWidth: 1.5).frame(width: 11, height: 11).overlay(alignment: .top) { Rectangle().fill(.white).frame(width: 11, height: 3) }
                case .close: Path { p in p.move(to: CGPoint(x: 0, y: 0)); p.addLine(to: CGPoint(x: 10, y: 10)); p.move(to: CGPoint(x: 10, y: 0)); p.addLine(to: CGPoint(x: 0, y: 10)) }.stroke(.white, lineWidth: 2.2).frame(width: 10, height: 10)
                }
            }.frame(width: 21, height: 21).brightness(over.wrappedValue ? 0.1 : 0)
        }.buttonStyle(.plain).onHover { over.wrappedValue = $0 }.accessibilityLabel(label).help(label)
    }
}

/// The progress bar with moving blocks.
struct XPMarquee: View {
    var color = Color(xp: 0x3FD13F), dark = false
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { t in
            GeometryReader { g in
                let at = still ? 0.5 : t.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 2.2) / 2.2
                HStack(spacing: 2) { ForEach(0..<3, id: \.self) { _ in RoundedRectangle(cornerRadius: 1).fill(LinearGradient(colors: [color.opacity(0.55), color, color.opacity(0.75)], startPoint: .top, endPoint: .bottom)).frame(width: 9) } }
                    .padding(.vertical, 3).offset(x: at * (g.size.width + 34) - 34)
            }
        }
        .background(dark ? Color.black : .white).clipShape(RoundedRectangle(cornerRadius: 4)).overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Color(xp: dark ? 0xB2B2B2 : 0x686868), lineWidth: dark ? 1.5 : 1))
        .accessibilityLabel("Working")
    }
}

struct XPWordmark: View {
    var size: CGFloat = 34, color = Color.white
    var body: some View { HStack(alignment: .top, spacing: 3) { Text("Buckets").font(XP.heading(size)).foregroundStyle(color); Text("HQ").font(XP.heading(size * 0.5)).italic().foregroundStyle(Color(xp: 0xFF9A4D)) } }
}

// MARK: Message boxes

private final class Box: NSPanel { override var canBecomeKey: Bool { true } }
@MainActor enum XPMessage {
    enum Icon: String { case warning = "exclamationmark.triangle.fill", question = "questionmark.circle.fill", info = "info.circle.fill"; var color: Color { self == .warning ? Color(xp: 0xE8A800) : Color(xp: 0x1C49C2) } }
    /// Shows a box and waits. The answer is the position of the button; closing the box gives the last one.
    static func show(_ title: String, _ text: String = "", icon: Icon = .info, buttons: [String] = ["OK"], suppress: String? = nil, over parent: NSWindow? = nil) -> (button: Int, suppressed: Bool) {
        var answer = (button: buttons.count - 1, suppressed: false)
        let box = Box(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        box.styleMask = [.borderless]; box.isOpaque = false; box.backgroundColor = .clear; box.hasShadow = true; box.isMovableByWindowBackground = true; box.level = .modalPanel; box.title = title; box.isReleasedWhenClosed = false; box.appearance = NSAppearance(named: .aqua)
        let view = NSHostingView(rootView: Contents(title: title, text: text, icon: icon, buttons: buttons, suppress: suppress) { answer = ($0, $1); NSApp.stopModal() })
        box.contentView = view; box.setContentSize(view.fittingSize)
        if let f = parent?.isVisible == true ? parent?.frame : nil { box.setFrameOrigin(NSPoint(x: f.midX - box.frame.width / 2, y: f.midY - box.frame.height / 2)) } else { box.center() }
        box.makeKeyAndOrderFront(nil); NSApp.runModal(for: box); box.orderOut(nil); return answer
    }
    private struct Contents: View {
        let title, text: String, icon: Icon, buttons: [String], suppress: String?, done: (Int, Bool) -> Void
        private let quiet = State(initialValue: false)
        var body: some View {
            VStack(spacing: 0) {
                HStack { Text("Buckets HQ").font(XP.heading(13)).foregroundStyle(.white).shadow(color: Color(xp: 0x0F1089), radius: 0, x: 1, y: 1); Spacer(); XPCaption(kind: .close, label: "Close") { done(buttons.count - 1, false) } }.padding(.leading, 8).padding(.trailing, 5).frame(height: 29).background(XP.title)
                VStack(alignment: .leading, spacing: 14) {
                    HStack(alignment: .top, spacing: 13) {
                        Image(systemName: icon.rawValue).font(.system(size: 30)).foregroundStyle(.white, icon.color).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 6) { Text(title).font(XP.font(12, bold: !text.isEmpty)); if !text.isEmpty { Text(text).font(XP.font()) } }.foregroundStyle(.black).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                    }
                    if let suppress { Toggle(suppress, isOn: quiet.projectedValue).toggleStyle(XPCheck()).foregroundStyle(.black).padding(.leading, 43) }
                    HStack(spacing: 8) { ForEach(buttons.indices, id: \.self) { i in Button { done(i, quiet.wrappedValue) } label: { Text(buttons[i]).frame(minWidth: 52) }.buttonStyle(XPButton(main: i == 0)).keyboardShortcut(i == 0 ? .defaultAction : .cancelAction) } }.frame(maxWidth: .infinity)
                }.padding(14).background(XP.face).padding([.horizontal, .bottom], 3)
            }.frame(width: 390).background(XP.edge).clipShape(UnevenRoundedRectangle(topLeadingRadius: 8, topTrailingRadius: 8))
        }
    }
}
