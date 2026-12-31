// Runs the dashboard (server.mjs) and keeps it running, up to date and reachable. The window and the menu bar panel only show what this knows.
import AppKit
import ServiceManagement

/// The answer of GET /api/app.
struct Info: Decodable, Equatable {
    struct Item: Decodable, Equatable, Identifiable {
        let id, title, format: String
        let at: Date?
        let cover: String?
        let hosted, confirmed: Bool?
        var isHosted: Bool { hosted == true }
        var awaitingHost: Bool { isHosted && confirmed != true }
        var needsMac: Bool { !isHosted && at != nil }
    }
    let sending, writing, outdated, paused: Bool
    let busy: Bool?
    let page: Double
    let every, drafts: Int
    let timezone: String
    let line: [Item]
    let problems: [String]
    var isWorking: Bool { sending || writing || busy == true }
}

@MainActor final class HQ: ObservableObject {
    enum Phase: Equatable { case starting, running, stopped(String) }
    @Published private(set) var phase = Phase.starting
    @Published private(set) var info: Info?
    @Published private(set) var behind = 0          // pushed changes this folder doesn't have yet
    @Published private(set) var working: String?    // what an update is doing right now
    @Published var note: String?                    // the last thing worth telling
    @Published private(set) var atLogin = SMAppService.mainApp.status == .enabled
    var onReady: () -> Void = {}                    // the dashboard answers again

    let folder: URL, log: URL
    private(set) var port = 4110
    var home: URL { URL(string: "http://localhost:\(port)/")! }

    private var server: Process?, input: Pipe?, meant = false, fails = 0, failedBuild = "", fetched = Date.distantPast, relaunching = false, opening = false

    init() {
        let set = ProcessInfo.processInfo.environment["HQ_FOLDER"] ?? UserDefaults.standard.string(forKey: "folder")
        folder = URL(fileURLWithPath: set ?? Bundle.main.object(forInfoDictionaryKey: "HQFolder") as? String ?? "")
        log = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Logs/Buckets HQ.log")
    }

    // MARK: Programs

    private nonisolated static let path = "\(NSHomeDirectory())/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    /// zsh reads the keys in your startup file, as Terminal does.
    private func program(_ line: String) -> Process {
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/zsh"); p.arguments = ["-c", "export PATH=\"\(Self.path):$PATH\"; \(line)"]
        p.currentDirectoryURL = folder; p.qualityOfService = .userInitiated; var env = ProcessInfo.processInfo.environment; env["GIT_TERMINAL_PROMPT"] = "0"; p.environment = env; return p
    }
    private func run(_ line: String, limit: Double = 60) async -> (ok: Bool, text: String) {
        let p = program(line), out = Pipe(); p.standardOutput = out; p.standardError = out; p.standardInput = FileHandle.nullDevice
        do { try p.run() } catch { return (false, error.localizedDescription) }
        let stop = Task { try await Task.sleep(for: .seconds(limit)); p.terminate() }
        return await withCheckedContinuation { done in
            DispatchQueue.global().async {
                let text = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self); p.waitUntilExit(); stop.cancel()
                done.resume(returning: (p.terminationStatus == 0, text.trimmingCharacters(in: .whitespacesAndNewlines)))
            }
        }
    }

    // MARK: Asking the dashboard

    private static let decoder: JSONDecoder = { let d = JSONDecoder(); d.dateDecodingStrategy = .millisecondsSince1970; return d }()
    /// Nil means nobody answered. 404 means an older dashboard did.
    private func ask(_ route: String, post body: [String: Any]? = nil, within limit: Double = 10) async -> (code: Int, data: Data)? {
        var r = URLRequest(url: home.appendingPathComponent("api/\(route)"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: limit)
        if let body { r.httpMethod = "POST"; r.httpBody = try? JSONSerialization.data(withJSONObject: body); r.setValue("application/json", forHTTPHeaderField: "content-type"); r.setValue("http://localhost:\(port)", forHTTPHeaderField: "origin") }
        guard let (data, answer) = try? await URLSession.shared.data(for: r), let http = answer as? HTTPURLResponse else { return nil }
        return (http.statusCode, data)
    }
    @discardableResult func refresh(within limit: Double = 10) async -> Info? {
        guard phase == .running, let (code, data) = await ask("app", within: limit), code == 200, let new = try? Self.decoder.decode(Info.self, from: data) else { return nil }
        if new != info { info = new }; return new
    }
    func setPaused(_ paused: Bool) async {
        if let (code, _) = await ask("queue/pause", post: ["paused": paused]), code == 200 { note = nil } else { note = "That didn't work. Try again." }
        await refresh()
    }

    func setAtLogin(_ on: Bool) {
        do { if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() } } catch { note = "macOS didn't allow that. Look in System Settings > General > Login Items." }
        atLogin = SMAppService.mainApp.status == .enabled
    }

    // MARK: Starting and stopping

    func start() async {
        phase = .starting
        guard let data = try? Data(contentsOf: folder.appendingPathComponent("config.json")), let cfg = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            phase = .stopped("The HQ folder can't be opened.\n\(folder.path)\n\nIf it moved, choose it again. If macOS asked for permission, allow it in System Settings > Privacy & Security > Files and Folders."); return
        }
        port = cfg["port"] as? Int ?? 4110
        // Another copy, for example in a Terminal window, would send posts too. It has to stop first.
        for turn in 0... {
            guard let (code, _) = await ask("app") else { break }
            if code == 404 { phase = .stopped("An older dashboard is still open in a Terminal window. Close that window, then press Try again."); return }
            _ = await ask("stop", post: [:])
            if turn > 90 { phase = .stopped("Another dashboard is still open and doesn't stop. Close it, then press Try again."); return }
            try? await Task.sleep(for: .seconds(1))
        }
        if (try? FileManager.default.attributesOfItem(atPath: log.path)[.size] as? Int) ?? 0 > 1_000_000 { try? FileManager.default.removeItem(at: log) }
        if !FileManager.default.fileExists(atPath: log.path) { try? FileManager.default.createDirectory(at: log.deletingLastPathComponent(), withIntermediateDirectories: true); FileManager.default.createFile(atPath: log.path, contents: nil) }
        let p = program("exec node server.mjs --app"), pipe = Pipe(); let out = try? FileHandle(forWritingTo: log); _ = try? out?.seekToEnd()
        p.standardOutput = out ?? .nullDevice; p.standardError = out ?? .nullDevice; p.standardInput = pipe // when this app is gone, the pipe closes and the dashboard stops
        p.terminationHandler = { [weak self] gone in Task { @MainActor in self?.ended(gone) } }
        meant = false
        do { try p.run() } catch { phase = .stopped(error.localizedDescription); return }
        server = p; input = pipe
        for _ in 0..<120 {
            guard server === p else { return }
            if let (code, _) = await ask("app"), code == 200 { phase = .running; fails = 0; await refresh(); onReady(); return }
            try? await Task.sleep(for: .milliseconds(250))
        }
        phase = .stopped("The dashboard doesn't answer.\n\n\(lastLines())")
    }
    private func ended(_ gone: Process) {
        guard server === gone else { return }; server = nil; input = nil; if meant { return }
        fails += 1; phase = .stopped("The dashboard stopped. Trying again.\n\n\(lastLines())")
        let wait = [1, 5, 15, 60][min(fails - 1, 3)]
        Task { try? await Task.sleep(for: .seconds(wait)); if server == nil, !meant { await start() } }
    }
    private func lastLines() -> String { ((try? String(contentsOf: log, encoding: .utf8)) ?? "").split(separator: "\n").suffix(6).joined(separator: "\n") }
    /// Waits for a post that is being sent, then stops.
    func stop() async {
        meant = true; guard let p = server else { return }
        try? input?.fileHandleForWriting.close()
        for n in 0... { if !p.isRunning { break }; if n == 1800 { p.terminate() }; try? await Task.sleep(for: .milliseconds(100)) } // three minutes at most
        server = nil; input = nil
    }
    func tryAgain() async { await stop(); fails = 0; await start() }

    // MARK: Updating

    /// You opened the app: use what is in the folder now.
    func opened() async {
        guard working == nil, !relaunching, !opening else { return }; opening = true; defer { opening = false }
        if case .stopped = phase { if server == nil { await tryAgain() } }
        await rebuildIfNeeded(); if relaunching { return }
        if let now = await refresh(), now.outdated { await restart(now) }
        Task { await look() }
    }
    private func restart(_ now: Info) async {
        if now.isWorking { note = "A newer version is ready. It starts once current work finishes."; return }
        working = "Updating"; defer { working = nil }
        // Try the new code before letting go of the old: a mistake in it must not stop your posts.
        let test = await run("node server.mjs --check")
        guard test.ok else { note = "The newest version has a mistake, so the last good one is still running."; try? test.text.appendLine(to: log); return }
        await stop(); await start(); note = phase == .running ? nil : note
    }
    /// The app's own code changed: build it again, swap it, reopen.
    private func rebuildIfNeeded() async {
        guard let mine = Bundle.main.object(forInfoDictionaryKey: "HQSource") as? String, Bundle.main.bundlePath.hasSuffix(".app") else { return }
        let hash = await run("zsh app/build.sh --hash"); guard hash.ok, hash.text.count == 16, hash.text != mine, hash.text != failedBuild else { return }
        if let now = await refresh(), now.isWorking { return }
        working = "Updating the app"; defer { working = nil }
        let build = await run("zsh app/build.sh \(quoted(Bundle.main.bundlePath))", limit: 300)
        guard build.ok else { failedBuild = hash.text; note = "The app couldn't update itself. The last good one is still running."; try? build.text.appendLine(to: log); return }
        relaunching = true; await stop()
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/sh"); p.arguments = ["-c", "while kill -0 $0 2>/dev/null; do sleep 0.2; done; open \"$1\"", "\(ProcessInfo.processInfo.processIdentifier)", Bundle.main.bundlePath]
        try? p.run(); NSApp.terminate(nil)
    }
    private func quoted(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }
    var isRelaunching: Bool { relaunching }

    /// Looks for pushed changes, at most every ten minutes unless you ask.
    func look(asked: Bool = false) async {
        guard asked || Date().timeIntervalSince(fetched) > 600 else { return }; fetched = Date()
        if asked { working = "Checking"; note = nil }; defer { if asked { working = nil } }
        guard await run("git fetch --quiet").ok else { if asked { note = "GitHub didn't answer. Check your connection." }; return }
        let n = await run("git rev-list --count HEAD..@{u}"); behind = Int(n.text) ?? 0
        if asked, behind == 0 { note = "You have the newest version." }
    }
    /// Gets the pushed changes and starts using them.
    func update() async {
        guard working == nil else { return }
        await look(asked: true); guard behind > 0 else { await opened(); return }
        working = "Updating"; let pull = await run("git pull --ff-only", limit: 120); working = nil
        guard pull.ok else {
            try? pull.text.appendLine(to: log)
            note = pull.text.contains("would be overwritten") ? "Some files changed here and on GitHub, so nothing was updated. Ask Claude to save the folder first." : pull.text.contains("fast-forward") || pull.text.contains("divergent") ? "This folder has changes that aren't on GitHub yet, so nothing was updated. Ask Claude to save the folder first." : "The update didn't work. Nothing was changed."
            return
        }
        behind = 0; note = nil; await opened(); if note == nil, phase == .running { note = "Updated." }
    }
}

private extension String {
    func appendLine(to file: URL) throws { let h = try FileHandle(forWritingTo: file); try h.seekToEnd(); try h.write(contentsOf: Data((self + "\n").utf8)); try h.close() }
}
