// Buckets HQ for Mac: a window, a Dock icon and a menu bar icon around the dashboard. It keeps running until you choose Quit.
import Combine
import SwiftUI

@MainActor final class App: NSObject, NSApplicationDelegate, NSPopoverDelegate {
    let hq = HQ(); lazy var main = HQWindow(hq)
    private var item: NSStatusItem!, panel = NSPopover(), watching: AnyCancellable?, awake: NSObjectProtocol?, busyAwake: NSObjectProtocol?

    func applicationDidFinishLaunching(_ n: Notification) {
        // Only one at a time, or both would run a dashboard.
        if let first = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "").first(where: { $0 != .current && !$0.isTerminated }) { first.activate(); exit(0) }
        // Opened by macOS at login: stay in the menu bar.
        let event = NSAppleEventManager.shared().currentAppleEvent, quiet = event?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem
        awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason: "Buckets HQ runs background generation and scheduled posts")
        NSApp.mainMenu = menu()
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength); item.autosaveName = "hq"; item.button?.target = self; item.button?.action = #selector(togglePanel); item.button?.setAccessibilityLabel("Buckets HQ")
        panel.behavior = .transient; panel.delegate = self; panel.contentViewController = NSHostingController(rootView: Panel(hq: hq) { [weak self] hash in self?.panel.close(); hash.isEmpty ? self?.main.show() : self?.main.go(hash); self?.current() })
        watching = hq.objectWillChange.receive(on: RunLoop.main).sink { [weak self] in self?.drawIcon() }; drawIcon()
        hq.onReady = { [weak self] in self?.main.freshen() }
        if !quiet { main.show() }
        Task { await hq.start(); await hq.opened() }
        Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in Task { @MainActor in await self?.hq.refresh() } }
        Timer.scheduledTimer(withTimeInterval: 1800, repeats: true) { [weak self] _ in Task { @MainActor in await self?.hq.look() } }
    }
    private func drawIcon() {
        syncBusyActivity()
        var bad = false; if case .stopped = hq.phase { bad = true }; if hq.info?.problems.isEmpty == false { bad = true }
        let image = bad ? NSImage(systemSymbolName: "exclamationmark.triangle.fill", accessibilityDescription: "Needs a look") : NSImage(named: "menubar"); image?.isTemplate = true
        item.button?.image = image; item.button?.appearsDisabled = !bad && hq.info?.paused == true
        item.button?.toolTip = bad ? "Buckets HQ needs a look" : hq.info?.paused == true ? "The queue is paused" : hq.info?.line.first?.at.map { "Next post: \(Panel.when($0, hq.info!.timezone))" } ?? "Buckets HQ"
    }
    private func syncBusyActivity() {
        let active = hq.phase == .running && hq.info?.isWorking == true
        if active && busyAwake == nil {
            busyAwake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: "Buckets HQ is generating ideas or posts")
        } else if !active, let token = busyAwake {
            ProcessInfo.processInfo.endActivity(token)
            busyAwake = nil
        }
    }
    @objc private func togglePanel() {
        guard let b = item.button else { return }; if panel.isShown { return panel.close() }
        Task { await hq.refresh() }; panel.show(relativeTo: b.bounds, of: b, preferredEdge: .minY); panel.contentViewController?.view.window?.makeKey()
    }

    // Closing the window leaves everything running. The Dock icon brings it back.
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows v: Bool) -> Bool { if !v { main.show() }; current(); return true }
    func applicationDidBecomeActive(_ n: Notification) { if main.window.isVisible { current() } }
    /// Every time you come to the app, it starts using what is in the folder now.
    private func current() { if hq.phase != .starting { Task { await hq.opened(); main.freshen() } } }
    func applicationSupportsSecureRestorableState(_ a: NSApplication) -> Bool { true }

    private var stopped = false, asking = false
    func applicationShouldTerminate(_ a: NSApplication) -> NSApplication.TerminateReply {
        if stopped || hq.isRelaunching { return .terminateNow } // the dashboard has already stopped
        // Logging out or restarting the Mac: don't hold that up with a question.
        let why = NSAppleEventManager.shared().currentAppleEvent?.attributeDescriptor(forKeyword: AEKeyword(kAEQuitReason))?.enumCodeValue
        if let why, [kAELogOut, kAEReallyLogOut, kAEShowRestartDialog, kAERestart, kAEShowShutdownDialog, kAEShutDown].contains(AEEventID(why)) { Task { await hq.stop(); NSApp.reply(toApplicationShouldTerminate: true) }; return .terminateLater }
        if !asking { asking = true; Task { if await mayQuit() { await hq.stop(); stopped = true; NSApp.terminate(nil) }; asking = false } }
        return .terminateCancel
    }
    private func mayQuit() async -> Bool {
        guard !UserDefaults.standard.bool(forKey: "quitQuietly"), hq.phase == .running, let i = await hq.refresh(within: 2) ?? hq.info else { return true }
        let waiting = i.line.filter(\.needsMac).count
        let pending = i.line.filter(\.awaitingHost).count
        guard i.isWorking || waiting > 0 || pending > 0 else { return true }
        var details: [String] = []
        if i.writing { details.append("It's still making a post, and that will stop.") }
        else if i.busy == true { details.append("It's still generating ideas or running research, and that will stop.") }
        if waiting > 0 {
            details.append(waiting == 1 ? "1 post needs this Mac to stay awake with Buckets HQ running." : "\(waiting) posts need this Mac to stay awake with Buckets HQ running.")
        }
        if pending > 0 {
            details.append(pending == 1 ? "The hosted scheduler hasn't confirmed 1 post yet." : "The hosted scheduler hasn't confirmed \(pending) posts yet.")
        }
        if waiting > 0 || pending > 0 {
            details.append("You can close the window and leave Buckets HQ running.")
        }
        NSApp.activate()
        let a = XPMessage.show("Quit Buckets HQ?", details.joined(separator: "\n\n"), icon: .warning, buttons: ["Quit", "Keep running"], suppress: i.isWorking ? nil : "Don't ask again", over: main.window)
        guard a.button == 0 else { return false }
        if a.suppressed { UserDefaults.standard.set(true, forKey: "quitQuietly") }; return true
    }

    @objc private func about() {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        _ = XPMessage.show("Buckets HQ " + version, "Plans NBA coverage, makes drafts and publishes the posts you approve.", over: main.window)
    }
    @objc private func checkForUpdates() { main.show(); Task { await hq.look(asked: true); if hq.behind == 0 { await hq.opened(); main.freshen() } } }
    @objc private func update() { main.show(); Task { await hq.update(); main.freshen() } }
    @objc private func openPage() { NSWorkspace.shared.open(hq.home) }
    @objc private func openFolder() { NSWorkspace.shared.open(hq.folder) }
    @objc private func openLog() { NSWorkspace.shared.open(hq.log) }
    @objc private func showWindow() { main.show(); current() }

    private func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) -> NSMenu { let m = NSMenu(title: title); items.forEach(m.addItem); let i = NSMenuItem(); i.submenu = m; bar.addItem(i); return m }
        func it(_ t: String, _ s: Selector?, _ k: String = "", _ target: AnyObject? = nil, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem { let i = NSMenuItem(title: t, action: s, keyEquivalent: k); i.target = target; i.keyEquivalentModifierMask = mods; return i }
        _ = add("Buckets HQ", [it("About Buckets HQ", #selector(about), "", self), .separator(), it("Check for Updates…", #selector(checkForUpdates), "", self), it("Update From GitHub", #selector(update), "u", self), .separator(), it("Hide Buckets HQ", #selector(NSApplication.hide(_:)), "h"), it("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", nil, [.command, .option]), .separator(), it("Quit Buckets HQ", #selector(NSApplication.terminate(_:)), "q")])
        _ = add("File", [it("Open HQ Folder", #selector(openFolder), "", self), it("Open in Browser", #selector(openPage), "", self), it("Show Log", #selector(openLog), "", self), .separator(), it("Close Window", #selector(HQWindow.closeWindow), "w", main)])
        _ = add("Edit", [it("Undo", Selector(("undo:")), "z"), it("Redo", Selector(("redo:")), "z", nil, [.command, .shift]), .separator(), it("Cut", #selector(NSText.cut(_:)), "x"), it("Copy", #selector(NSText.copy(_:)), "c"), it("Paste", #selector(NSText.paste(_:)), "v"), it("Select All", #selector(NSText.selectAll(_:)), "a")])
        _ = add("View", [it("Reload", #selector(HQWindow.reload), "r", main), it("Back", #selector(HQWindow.back), "[", main), it("Forward", #selector(HQWindow.forward), "]", main), .separator(), it("Actual Size", #selector(HQWindow.normal), "0", main), it("Zoom In", #selector(HQWindow.bigger), "+", main), it("Zoom Out", #selector(HQWindow.smaller), "-", main), .separator(), it("Enter or Leave Full Screen", #selector(HQWindow.fullScreen), "f", main, [.command, .control])])
        NSApp.windowsMenu = add("Window", [it("Minimize", #selector(HQWindow.minimize), "m", main), it("Buckets HQ", #selector(showWindow), "1", self)])
        return bar
    }
}

MainActor.assumeIsolated { let app = NSApplication.shared, delegate = App(); app.delegate = delegate; app.setActivationPolicy(.regular); withExtendedLifetime(delegate) { app.run() } }
