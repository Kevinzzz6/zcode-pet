// macOS-only, invoked on demand. No permission requests or simulated input.
import AppKit
import ApplicationServices
import Darwin

func finish(_ result: String) -> Never {
    print(result)
    exit(0)
}

// Tern assigns a numeric pane ID to each spawned process. Read only that
// key from the matched CLI's launch environment, never dump argv or env.
func ternPane(_ pid: pid_t) -> String? {
    guard pid > 1 else { return nil }
    var mib = [CTL_KERN, KERN_PROCARGS2, pid]
    var size = 0
    guard sysctl(&mib, 3, nil, &size, nil, 0) == 0, size > 4, size <= 2_097_152 else { return nil }
    var bytes = [UInt8](repeating: 0, count: size)
    guard sysctl(&mib, 3, &bytes, &size, nil, 0) == 0, size > 4 else { return nil }
    let argc = bytes.withUnsafeBytes { $0.loadUnaligned(as: Int32.self) }
    guard argc > 0 else { return nil }
    var start = MemoryLayout<Int32>.size
    func field() -> ArraySlice<UInt8> {
        let first = start
        while start < size && bytes[start] != 0 { start += 1 }
        defer { if start < size { start += 1 } }
        return bytes[first..<start]
    }
    let exe = String(decoding: field(), as: UTF8.self).split(separator: "/").last ?? ""
    guard exe.range(of: #"^(claude(-code)?|codex(-[A-Za-z0-9_-]+)?|[0-9]+\.[0-9]+\.[0-9]+)$"#,
                    options: [.regularExpression, .caseInsensitive]) != nil else { return nil }
    while start < size && bytes[start] == 0 { start += 1 }
    for _ in 0..<argc {
        guard start < size else { return nil }
        _ = field()
    }
    let key = Array("TERN_PANE=".utf8)
    while start < size && bytes[start] != 0 {
        let entry = field()
        if entry.starts(with: key) {
            let digits = entry.dropFirst(key.count)
            guard !digits.isEmpty, digits.count <= 20, digits.allSatisfy({ (48...57).contains($0) }) else { return nil }
            return String(decoding: digits, as: UTF8.self)
        }
    }
    return nil
}

let args = CommandLine.arguments
guard args.count == 3 else { finish("missing") }
if args[1] == "tern", let pid = pid_t(args[2]) { finish(ternPane(pid) ?? "missing") }

let bundles = ["ZCode": "dev.zcode.app", "DSH": "com.deepseek.dsh", "Tern": "so.stencil.tern"]
guard let bundle = bundles[args[1]] else { finish("missing") }
let apps = NSRunningApplication.runningApplications(withBundleIdentifier: bundle)
guard apps.count == 1, let app = apps.first else { finish("missing") }
if args[1] == "Tern" || args[1] == "ZCode" && args[2] == "" {
    finish(app.isActive || app.activate(options: []) ? "ok" : "missing")
}
guard AXIsProcessTrusted() else { finish("permission") }
let target = args[2].trimmingCharacters(in: .whitespacesAndNewlines)
guard !target.isEmpty, target.count <= 100 else { finish("missing") }
let root = AXUIElementCreateApplication(app.processIdentifier)
AXUIElementSetMessagingTimeout(root, 0.35)
let deadline = ProcessInfo.processInfo.systemUptime + 4.0
var remaining = 6000
var matches = [AXUIElement]()
func attr(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    let error = AXUIElementCopyAttributeValue(element, key as CFString, &value)
    if error == .cannotComplete || error == .invalidUIElement { finish("missing") }
    return value
}
func sessionItem(_ element: AXUIElement) -> Bool {
    let classes = attr(element, "AXDOMClassList") as? [String] ?? []
    if args[1] == "ZCode" { return classes.contains("group/task-item") }
    // DSH uses a CSS module. Project nodes and action buttons are distinct.
    return classes.contains { $0.contains("sessionRow") } && !classes.contains { $0.contains("archived") }
}
func visit(_ element: AXUIElement, _ item: AXUIElement? = nil, _ depth: Int = 0) {
    remaining -= 1
    guard remaining > 0, depth < 100, ProcessInfo.processInfo.systemUptime < deadline else { finish("missing") }
    let role = attr(element, "AXRole") as? String ?? ""
    if ["AXButton","AXMenu","AXMenuItem","AXTextField","AXTextArea","AXToolbar","AXImage","AXLink"].contains(role) { return }
    if role == "AXStaticText" {
        if let row = item, let text = attr(element, "AXValue") as? String,
           text.trimmingCharacters(in: .whitespacesAndNewlines) == target,
           !matches.contains(where: { CFEqual($0, row) }) {
            if !matches.isEmpty { finish("ambiguous") }
            matches.append(row)
        }
        return
    }
    let parent = sessionItem(element) ? element : item
    for child in attr(element, "AXChildren") as? [AXUIElement] ?? [] {
        visit(child, parent, depth + 1)
    }
}

// Chromium exposes the DOM accessibility tree on request. This setting is
// transient for the running process and cannot grant Accessibility access.
_ = AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
for window in attr(root, "AXWindows") as? [AXUIElement] ?? [] { visit(window) }
guard matches.count == 1, let row = matches.first, sessionItem(row),
      AXUIElementPerformAction(row, kAXPressAction as CFString) == .success else { finish("missing") }
_ = app.activate(options: [])
finish("ok")
