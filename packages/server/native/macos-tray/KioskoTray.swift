// Kioskito in the macOS menu bar, for `kiosko tray`.
//
// Only the drawing: Node (packages/server/src/tray/tray-helper.ts) knows
// Kiosko, its alerts and the menu, and drives this program over its standard
// input; the clicks come back on its standard output. The same protocol as
// Windows' helper (native/windows-tray/KioskoTray.cs): one line per message,
// fields separated by tabs, text in base64 (UTF-8):
//
//   in   icon <png>…              the face at several sizes (the menu bar takes 18 pt, at 1× and 2×)
//        tip <text>               the tooltip
//        menu <item>…             the menu; item = id 0x1F flags 0x1F label
//                                 (id "-" is a separator; flags "d" is greyed out)
//        balloon <id> <title> <text> <info|warn|critical>   a notification
//        quit
//   out  ready | menu <id> | balloon <id> | error <text>
//
// A click on a menu bar item shows its menu, as everywhere on macOS, so there
// is no `click`: the menu's first line opens the editor. It ends when its input
// closes (Node ended, however it did) or on `quit`.
//
// Built by scripts/build-tray-helper.mjs into kiosko-tray.app (no Dock icon,
// signed ad hoc): notifications need an app with a bundle identifier.
import Cocoa
import UserNotifications

final class TrayHelper: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    private var item: NSStatusItem!
    private let menu = NSMenu()
    private var menuLine = ""
    private var notifications: UNUserNotificationCenter?
    private let writing = NSLock()

    func applicationDidFinishLaunching(_ notification: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.isVisible = false // until the first face
        menu.autoenablesItems = false
        item.menu = menu
        // Notifications need an app bundle: run bare (tests, a copied binary), it does without.
        if Bundle.main.bundleURL.pathExtension == "app" {
            let center = UNUserNotificationCenter.current()
            center.delegate = self
            center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
                if !granted { self.send("error", "notifications are off for Kiosko (System Settings, Notifications)") }
            }
            notifications = center
        }
        read()
        send("ready")
    }

    private func read() {
        var pending = Data()
        FileHandle.standardInput.readabilityHandler = { handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
                DispatchQueue.main.async { NSApp.terminate(nil) }
                return
            }
            pending.append(data)
            while let end = pending.firstIndex(of: 10) {
                let line = String(decoding: pending[pending.startIndex..<end], as: UTF8.self)
                pending.removeSubrange(pending.startIndex...end)
                DispatchQueue.main.async { self.handle(line) }
            }
        }
    }

    private func handle(_ line: String) {
        let f = line.trimmingCharacters(in: CharacterSet(charactersIn: "\r")).components(separatedBy: "\t")
        switch f[0] {
        case "icon": setIcon(Array(f.dropFirst()))
        case "tip": item.button?.toolTip = field(f, 1)
        case "menu": setMenu(line, f)
        case "balloon": notify(f)
        case "quit": NSApp.terminate(nil)
        default: send("error", "unknown: \(f[0])")
        }
    }

    private func field(_ f: [String], _ i: Int) -> String {
        guard i < f.count, let data = Data(base64Encoded: f[i]) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }

    func send(_ what: String, _ fields: String...) {
        let line = ([what] + fields.map { Data($0.utf8).base64EncodedString() }).joined(separator: "\t") + "\n"
        writing.lock()
        FileHandle.standardOutput.write(Data(line.utf8))
        writing.unlock()
    }

    // The face, 18 points high: each picture is a representation, and the screen takes the one for its scale.
    private func setIcon(_ pngs: [String]) {
        let image = NSImage(size: NSSize(width: 18, height: 18))
        for b in pngs {
            guard let data = Data(base64Encoded: b), let rep = NSBitmapImageRep(data: data) else { continue }
            rep.size = NSSize(width: 18, height: 18)
            image.addRepresentation(rep)
        }
        guard !image.representations.isEmpty else { return send("error", "icon: no picture") }
        item.button?.image = image
        item.isVisible = true
    }

    private func setMenu(_ line: String, _ f: [String]) {
        if line == menuLine { return } // the same menu: an open one stays as it is
        menuLine = line
        menu.removeAllItems()
        for i in 1..<max(f.count, 1) {
            let parts = field(f, i).components(separatedBy: "\u{1F}")
            if parts[0] == "-" {
                menu.addItem(.separator())
                continue
            }
            let entry = NSMenuItem(title: parts.count > 2 ? parts[2] : parts[0], action: #selector(pick(_:)), keyEquivalent: "")
            entry.target = self
            entry.representedObject = parts[0]
            entry.isEnabled = !(parts.count > 1 && parts[1].contains("d"))
            menu.addItem(entry)
        }
    }

    @objc private func pick(_ sender: NSMenuItem) {
        send("menu", sender.representedObject as? String ?? "")
    }

    private func notify(_ f: [String]) {
        guard let center = notifications else { return send("error", "balloon: notifications need the app bundle") }
        let content = UNMutableNotificationContent()
        content.title = field(f, 2).isEmpty ? "Kiosko" : field(f, 2)
        content.body = field(f, 3)
        if f.count > 4 && f[4] == "critical" { content.sound = .default }
        let request = UNNotificationRequest(identifier: field(f, 1), content: content, trigger: nil)
        center.add(request) { err in
            if let err = err { self.send("error", "balloon: \(err.localizedDescription)") }
        }
    }

    // Shown even while Kiosko's own app (this one) is in front, which it never really is.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        if #available(macOS 11.0, *) { done([.banner, .list, .sound]) } else { done([.alert, .sound]) }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        send("balloon", response.notification.request.identifier)
        done()
    }
}

let app = NSApplication.shared
let helper = TrayHelper()
app.delegate = helper
app.setActivationPolicy(.accessory) // no Dock icon, no menu of its own
app.run()
