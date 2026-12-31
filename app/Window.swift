// The window: the dashboard page, or a plain message while it isn't running. Closing it only hides it, so unsaved edits stay.
import Combine
import SwiftUI
import WebKit

@MainActor final class HQWindow: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    let hq: HQ, window: NSWindow, web: WKWebView
    private let cover: NSHostingView<Cover>; private var watching: AnyCancellable?, page = 0.0

    init(_ hq: HQ) {
        self.hq = hq
        let c = WKWebViewConfiguration(); c.mediaTypesRequiringUserActionForPlayback = []; c.preferences.isElementFullscreenEnabled = true; c.preferences.inactiveSchedulingPolicy = .none; c.applicationNameForUserAgent = "Version/26.0 Safari/605.1.15"
        Self.keepRunningInBackground(preferences: c.preferences)
        web = WKWebView(frame: .zero, configuration: c); web.allowsBackForwardNavigationGestures = true; web.isInspectable = true
        Self.disableOcclusionDetection(on: web)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        cover = NSHostingView(rootView: Cover(hq: hq)); super.init()
        window.title = "Buckets HQ"; window.isReleasedWhenClosed = false; window.minSize = NSSize(width: 420, height: 480); window.appearance = NSAppearance(named: .aqua) // the dashboard is light only
        window.titlebarAppearsTransparent = true; window.titleVisibility = .hidden; window.backgroundColor = NSColor(XP.edge); window.delegate = self; window.tabbingMode = .disallowed
        for b in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] { window.standardWindowButton(b)?.isHidden = true } // the title bar draws its own
        let box = NSView(), bar = NSHostingView(rootView: TitleBar(hq: hq, window: window)); bar.safeAreaRegions = []; cover.safeAreaRegions = []; window.contentView = box
        for v in [bar, web, cover] { v.translatesAutoresizingMaskIntoConstraints = false; box.addSubview(v); NSLayoutConstraint.activate([v.leadingAnchor.constraint(equalTo: box.leadingAnchor), v.trailingAnchor.constraint(equalTo: box.trailingAnchor)]) }
        NSLayoutConstraint.activate([bar.topAnchor.constraint(equalTo: box.topAnchor), bar.heightAnchor.constraint(equalToConstant: 29)] + [web, cover].flatMap { [$0.topAnchor.constraint(equalTo: bar.bottomAnchor), $0.bottomAnchor.constraint(equalTo: box.bottomAnchor)] })
        window.center(); window.setFrameAutosaveName("main"); web.navigationDelegate = self; web.uiDelegate = self
        watching = hq.$phase.sink { [weak self] phase in self?.cover.isHidden = phase == .running }
    }
    func show() { window.makeKeyAndOrderFront(nil); NSApp.activate() }
    func go(_ hash: String) { show(); if web.url == nil { load(hash) } else { web.evaluateJavaScript("location.hash = '\(hash)'") } }
    func load(_ hash: String = "") { page = hq.info?.page ?? 0; web.load(URLRequest(url: URL(string: hash, relativeTo: hq.home) ?? hq.home)) }
    /// Shows new page code, unless work is in flight or that would lose something you're typing.
    func freshen() {
        guard hq.phase == .running, let info = hq.info, !info.isWorking else { return }
        let now = info.page
        guard web.url != nil, web.url?.port == hq.port else { load(); return }; guard now != page else { return }
        web.evaluateJavaScript("window.hqSafe ? window.hqSafe() : true") { [weak self] safe, _ in if safe as? Bool != false { self?.page = now; self?.web.reload() } }
    }
    /// Prevent macOS WebKit from suspending or throttling background idea generation, polling, and streams when another app covers this window.
    private static func keepRunningInBackground(preferences: WKPreferences) {
        for (selector, key) in [
            ("_setPageVisibilityBasedProcessSuppressionEnabled:", "pageVisibilityBasedProcessSuppressionEnabled"),
            ("_setHiddenPageDOMTimerThrottlingEnabled:", "hiddenPageDOMTimerThrottlingEnabled"),
            ("_setHiddenPageDOMTimerThrottlingAutoIncreases:", "hiddenPageDOMTimerThrottlingAutoIncreases"),
        ] {
            if preferences.responds(to: NSSelectorFromString(selector)) {
                preferences.setValue(false, forKey: key)
            }
        }
    }
    private static func disableOcclusionDetection(on webView: WKWebView) {
        if webView.responds(to: NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")) {
            webView.setValue(false, forKey: "windowOcclusionDetectionEnabled")
        }
    }
    @objc func reload() { if web.url == nil { load() } else { page = hq.info?.page ?? page; web.reload() } }
    @objc func back() { web.goBack() }
    @objc func forward() { web.goForward() }
    @objc func bigger() { web.pageZoom = min(2, web.pageZoom + 0.1) }
    @objc func smaller() { web.pageZoom = max(0.6, web.pageZoom - 0.1) }
    @objc func normal() { web.pageZoom = 1 }
    // The standard buttons are hidden, and macOS ignores its own versions of these without them.
    @objc func closeWindow() { (NSApp.keyWindow ?? window).close() }
    @objc func minimize() { window.miniaturize(nil) }
    @objc func fullScreen() { window.toggleFullScreen(nil) }

    // Links to other sites open in your browser.
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = a.request.url, a.targetFrame?.isMainFrame == true, !(url.host == "localhost" && url.port == hq.port) else { return decisionHandler(.allow) }
        if ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }; decisionHandler(.cancel)
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = a.request.url, ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }; return nil
    }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { Task { try? await Task.sleep(for: .seconds(1)); if hq.phase == .running, w.url == nil { load() } } }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { w.reload() }
    // Questions and file pickers from the page.
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        _ = XPMessage.show(m, over: window); completionHandler()
    }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        completionHandler(XPMessage.show(m, icon: .question, buttons: ["OK", "Cancel"], over: window).button == 0)
    }
    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        let o = NSOpenPanel(); o.allowsMultipleSelection = p.allowsMultipleSelection; o.beginSheetModal(for: window) { completionHandler($0 == .OK ? o.urls : nil) }
    }
}

/// Covers the page while the dashboard isn't answering.
private struct Cover: View {
    @ObservedObject var hq: HQ
    var body: some View {
        switch hq.phase {
        case .stopped(let why): stopped(why)
        default:
            VStack(spacing: 34) {
                HStack(spacing: 14) { Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 84, height: 84); XPWordmark(size: 46) }
                XPMarquee(color: Color(xp: 0x4D7BE8), dark: true).frame(width: 150, height: 17)
                Text("Starting").font(XP.font()).foregroundStyle(Color(xp: 0xB8B8B8))
            }.frame(maxWidth: .infinity, maxHeight: .infinity).background(.black)
        }
    }
    private func stopped(_ why: String) -> some View {
        VStack(spacing: 0) {
            Text("Buckets HQ").font(XP.heading(13)).foregroundStyle(.white).shadow(color: Color(xp: 0x0F1089), radius: 0, x: 1, y: 1).padding(.horizontal, 8).frame(maxWidth: .infinity, minHeight: 28, alignment: .leading).background(XP.title)
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 13) {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 30)).foregroundStyle(.white, Color(xp: 0xD62B12)).accessibilityHidden(true)
                    Text(why).font(XP.font()).foregroundStyle(.black).textSelection(.enabled).frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                }
                HStack { Spacer(); Button("Choose the folder…") { chooseFolder() }.buttonStyle(XPButton()); Button("Try again") { Task { await hq.tryAgain() } }.buttonStyle(XPButton(main: true)).keyboardShortcut(.defaultAction) }
            }.padding(14).background(XP.face).padding([.horizontal, .bottom], 3)
        }.background(XP.edge).clipShape(UnevenRoundedRectangle(topLeadingRadius: 8, topTrailingRadius: 8)).frame(maxWidth: 480).padding(20)
            .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color(xp: 0x5A7EDC))
    }
    private func chooseFolder() {
        let o = NSOpenPanel(); o.canChooseDirectories = true; o.canChooseFiles = false; o.message = "Choose the buckets-hq folder."
        guard o.runModal() == .OK, let url = o.url else { return }
        guard FileManager.default.fileExists(atPath: url.appendingPathComponent("server.mjs").path) else { hq.note = "That isn't the HQ folder."; return }
        UserDefaults.standard.set(url.path, forKey: "folder"); _ = XPMessage.show("Quit and open Buckets HQ again to use that folder.")
    }
}

/// The Luna title bar. An update or a note shows up next to the buttons.
private struct TitleBar: View {
    let hq: HQ; weak var window: NSWindow?
    var body: some View {
        HStack(spacing: 6) {
            Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 17, height: 17).accessibilityHidden(true)
            Text("Buckets HQ").font(XP.heading(13)).foregroundStyle(.white).shadow(color: Color(xp: 0x0F1089), radius: 0, x: 1, y: 1)
            Spacer(minLength: 8); UpdateBar(hq: hq)
            HStack(spacing: 2) {
                XPCaption(kind: .min, label: "Minimize") { window?.miniaturize(nil) }
                XPCaption(kind: .max, label: "Maximize or restore") { guard let w = window else { return }; if w.styleMask.contains(.fullScreen) { w.toggleFullScreen(nil) } else { w.zoom(nil) } }
                XPCaption(kind: .close, label: "Close") { window?.close() }
            }
        }.padding(.leading, 7).padding(.trailing, 5).frame(height: 29).background(XP.title)
    }
}
private struct UpdateBar: View {
    @ObservedObject var hq: HQ
    var body: some View {
        HStack(spacing: 8) {
            if let w = hq.working { XPMarquee().frame(width: 60, height: 13); Text(w).lineLimit(1) }
            else {
                if let n = hq.note { Text(n).lineLimit(1).truncationMode(.tail).help(n) }
                if hq.behind > 0 { Button("Update") { Task { await hq.update() } }.buttonStyle(XPButton(main: true)).help("\(hq.behind) pushed \(hq.behind == 1 ? "change" : "changes") on GitHub") }
            }
        }.font(XP.font(11)).foregroundStyle(.white).padding(.trailing, 6)
    }
}
