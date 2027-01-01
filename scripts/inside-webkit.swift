// 系统的 WebKit，给 harness-inside.mjs 用：一个摆在屏幕外面的窗口，从标准输入一行一句 JSON 听吩咐，照样一行一句回答。
// 鼠标、键盘做成事件直接交给网页视图，网页看到的是真的（isTrusted），不动这台电脑的光标，也不抢焦点。
import AppKit
import WebKit

final class Rig: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  var window: NSWindow!
  var view: WKWebView!
  var loaded: (() -> Void)?

  func applicationDidFinishLaunching(_: Notification) {
    Thread.detachNewThread {
      while let text = readLine() {
        let gate = DispatchSemaphore(value: 0)
        DispatchQueue.main.async { self.handle(text) { gate.signal() } }
        gate.wait()
      }
      DispatchQueue.main.async { NSApp.terminate(nil) }
    }
  }

  func answer(_ value: Any?, _ error: String? = nil) {
    var out: [String: Any] = ["value": value ?? NSNull()]
    if let error { out["error"] = error }
    let data = try! JSONSerialization.data(withJSONObject: out, options: [.fragmentsAllowed])
    FileHandle.standardOutput.write(data + Data("\n".utf8))
  }

  func handle(_ text: String, done: @escaping () -> Void) {
    guard let it = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { answer(nil, "看不懂"); return done() }
    switch it["do"] as? String {
    case "open": open(it) { self.answer(true); done() }
    case "evaluate":
      view.evaluateJavaScript(it["code"] as! String) { value, error in
        self.answer(value, error.map { "\($0)" })
        done()
      }
    case "act": act(it) { self.answer(true); done() }
    case "shot":
      view.takeSnapshot(with: nil) { image, error in
        let png = image?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0) }?.representation(using: .png, properties: [:])
        self.answer(png?.base64EncodedString(), png == nil ? "\(error.map { "\($0)" } ?? "没拍到")" : nil)
        done()
      }
    default: answer(nil, "不会做"); done()
    }
  }

  func open(_ it: [String: Any], done: @escaping () -> Void) {
    window?.close()
    let size = NSRect(x: 0, y: 0, width: it["width"] as! Double, height: it["height"] as! Double)
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    // 窗口不在屏幕上也照常逐帧画。
    config.preferences.setValue(false, forKey: "hiddenPageDOMTimerThrottlingEnabled")
    view = WKWebView(frame: size, configuration: config)
    view.navigationDelegate = self
let covered = Selector(("_setWindowOcclusionDetectionEnabled:"))
    if view.responds(to: covered) { view.perform(covered, with: nil) } // nil 就是「不」
    window = Panel(contentRect: size.offsetBy(dx: -20000, dy: -20000), styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.acceptsMouseMovedEvents = true
    window.contentView = view
    window.orderBack(nil)
    window.makeFirstResponder(view)
    loaded = done
    view.load(URLRequest(url: URL(string: it["url"] as! String)!))
  }
  /// 客户端给隔离框的规矩（PluginViewEmbeds.way）：框里能滚到 `#…`；换地址只有最外面那一页给它换另一份才行，自己跳走、重来都拦下。
  /// 隔离框的地址是 /embed/<记号>/<名字>（harness-embeds.mjs），别的框、最外面那一页照常。
  func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let target = action.targetFrame, !target.isMainFrame, let at = target.request.url, at.path.hasPrefix("/embed/"), let url = action.request.url else { return decisionHandler(.allow) }
    let bare = { (one: URL) in one.absoluteString.prefix { $0 != "#" } }
    if url.fragment != nil, bare(url) == bare(at), [.linkActivated, .other].contains(action.navigationType) { return decisionHandler(.allow) }
    let given = action.sourceFrame.isMainFrame && action.navigationType == .other && url.host == at.host && url.port == at.port && url.path.hasPrefix("/embed/") && url.pathComponents.count == 4
    decisionHandler(given ? .allow : .cancel)
  }
  func webView(_: WKWebView, didFinish _: WKNavigation!) {
    let done = loaded
    loaded = nil
    done?()
  }

  var held: NSEvent.ModifierFlags = [] // 按着 ⇧
  func mouse(_ type: NSEvent.EventType, _ x: Double, _ y: Double) {
    let at = NSPoint(x: x, y: view.bounds.height - y)
    let event = NSEvent.mouseEvent(with: type, location: at, modifierFlags: held, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                   context: nil, eventNumber: 0, clickCount: type == .mouseMoved ? 0 : 1, pressure: type == .leftMouseUp || type == .mouseMoved ? 0 : 1)!
    switch type {
    case .leftMouseDown: view.mouseDown(with: event)
    case .leftMouseUp: view.mouseUp(with: event)
    case .leftMouseDragged: view.mouseDragged(with: event)
    default: // 窗口在屏幕外面，照平常的路 WebKit 不理，走它自己测试用的那条
      let move = Selector(("_simulateMouseMove:"))
      if view.responds(to: move) { view.perform(move, with: event) } else { view.mouseMoved(with: event) }
    }
  }
  func after(_ ms: Int, _ run: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms), execute: run) }

  func act(_ it: [String: Any], done: @escaping () -> Void) {
    let (x, y) = (it["x"] as? Double ?? 0, it["y"] as? Double ?? 0)
    held = it["shift"] as? Bool == true ? .shift : []
    switch it["type"] as? String {
    case "click":
      mouse(.mouseMoved, x, y)
      mouse(.leftMouseDown, x, y)
      after(15) { self.mouse(.leftMouseUp, x, y); self.after(15, done) }
    case "down":
      mouse(.leftMouseDown, x, y)
      after(15, done)
    case "up":
      mouse(.leftMouseUp, x, y)
      after(15, done)
    case "move": // `how: "down"`：按着挪
      mouse(it["how"] as? String == "down" ? .leftMouseDragged : .mouseMoved, x, y)
      after(15, done)
    case "drag":
      let (toX, toY) = (it["toX"] as! Double, it["toY"] as! Double)
      mouse(.leftMouseDown, x, y)
      for i in 1...4 { after(i * 15) { self.mouse(.leftMouseDragged, x + (toX - x) * Double(i) / 4, y + (toY - y) * Double(i) / 4) } }
      after(80) { self.mouse(.leftMouseUp, toX, toY); self.after(15, done) }
    case "wheel":
      let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32(-(it["by"] as! Double)), wheel2: 0, wheel3: 0)!
      event.location = CGPoint(x: x, y: NSScreen.screens[0].frame.height - (view.bounds.height - y)) // 没有窗口的事件，位置就当窗口里的算
      view.scrollWheel(with: NSEvent(cgEvent: event)!)
      after(30, done)
    case "text":
      (view as Any as? NSTextInputClient)?.insertText(it["text"] as! String, replacementRange: NSRange(location: NSNotFound, length: 0))
      after(30, done)
    case "key":
      let (name, code): (String, UInt16) = ["ArrowUp": ("\u{f700}", 126), "ArrowDown": ("\u{f701}", 125), "ArrowLeft": ("\u{f702}", 123), "ArrowRight": ("\u{f703}", 124), "PageDown": ("\u{f72d}", 121), "\\": ("\\", 42), "Backspace": ("\u{7f}", 51), "z": ("z", 6), "Enter": ("\r", 36)][it["key"] as? String ?? ""] ?? ("\u{1b}", 53) // 别的都当 Escape
      for type in [NSEvent.EventType.keyDown, .keyUp] {
        let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: it["meta"] as? Bool == true ? .command : [53, 42, 6].contains(code) ? [] : [.function, .numericPad], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                     context: nil, characters: name, charactersIgnoringModifiers: name, isARepeat: false, keyCode: code)!
        if type == .keyDown { view.keyDown(with: event) } else { view.keyUp(with: event) }
      }
      after(30, done)
    case "window": // 整个窗口收起来、放回来：网页真的知道自己看不见了
      if it["how"] as? String == "away" { window.orderOut(nil) } else { window.orderBack(nil) }
      after(50, done)
    case "media": // 系统把声音停住、放开（iOS 来电、切走时那样）
      view.setAllMediaPlaybackSuspended(it["how"] as? String == "stop") { done() }
    default: done()
    }
  }
}

/// 不在最前面也当自己是正用着的窗口，不然网页视图不认悬停和键盘。
final class Panel: NSWindow {
  override var canBecomeKey: Bool { true }
  override var isKeyWindow: Bool { true }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let rig = Rig()
app.delegate = rig
app.run()
