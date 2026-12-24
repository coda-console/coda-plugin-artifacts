// 在 macOS 的 WKWebView 里再走一遍要紧的几项。组字走系统的 NSTextInputClient（和输入法进网页的是同一个接口），不是脚本模拟。
//   swift docs/spike/markdown-editor/wk.swift <目录>/harness.html
// 窗口放在屏幕外，不抢焦点。没有真输入法和真键盘参与。
import AppKit
import WebKit

let file = URL(fileURLWithPath: CommandLine.arguments[1])
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

final class Loaded: NSObject, WKNavigationDelegate {
  var then: (() -> Void)?
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { then?() }
}

final class Offscreen: NSWindow {
  override var isKeyWindow: Bool { true }
  override var canBecomeKey: Bool { true }
}

let window = Offscreen(contentRect: NSRect(x: -4000, y: -4000, width: 800, height: 700), styleMask: [.borderless], backing: .buffered, defer: false)
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 700))
window.contentView = web
window.orderFrontRegardless()
window.makeFirstResponder(web)

var failed = 0
@MainActor func js(_ body: String) async throws -> Any? {
  try await web.callAsyncJavaScript(body, arguments: [:], in: nil, contentWorld: .page)
}
@MainActor func string(_ body: String) async throws -> String { String(describing: try await js("return JSON.stringify(\(body))") ?? "nil") }
func check(_ name: String, _ ok: Bool, _ seen: String = "") {
  if !ok { failed += 1 }
  print("\(ok ? "✓" : "✗") \(name)  \(seen)")
}

let anywhere = NSRange(location: NSNotFound, length: 0)

@MainActor func run() async throws {
  print("WebKit \(Bundle(for: WKWebView.self).infoDictionary?["CFBundleShortVersionString"] ?? "?")")
  guard let input = web as AnyObject as? NSTextInputClient else {
    check("WKWebView 接得了 NSTextInputClient", false)
    return
  }
  let doc = "'# 题\\n\\n第一段。\\n\\n第二段。\\n'"
  _ = try await js("h.start(\(doc)); h.select(\(doc).indexOf('第一段') + 3); await h.sleep(300)")
  input.insertText("打字", replacementRange: anywhere)
  _ = try await js("await h.sleep(100); h.agent('第二段', '第二段（远）')")
  var saved = try await js("return await h.saved()") as? Bool ?? false
  var text = try await string("h.server()")
  check("打字时远端改别处：两边都在", saved && text.contains("第一段打字") && text.contains("第二段（远）"), text)

  _ = try await js("h.undo()")
  text = try await string("h.text()")
  check("撤销只退自己打的", !text.contains("打字") && text.contains("（远）"), text)
  _ = try await js("h.redo(); await h.saved()")

  let before = try await js("return h.applied()") as? Int ?? -1
  input.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0), replacementRange: anywhere)
  _ = try await js("await h.sleep(150)")
  let composing = try await js("return h.composing()") as? Bool ?? false
  // 网页视图的 hasMarkedText 同步读不到（它是异步实现的），以页面里编辑器自己说的为准。
  check("组字开始了", composing, "composing=\(composing)")
  _ = try await js("h.agent('# 题', '# 标题'); h.agent('（远）', '（远二）'); await h.sleep(900)")
  let applied = try await js("return h.applied()") as? Int ?? -1
  var server = try await string("h.server()")
  let still = try await js("return h.composing()") as? Bool ?? false
  check("组字中不套远端，拼音没进文件", still && applied == before && !server.contains("ni") && server.contains("远二"), "组字中套了 \(applied - before) 次，服务端 \(server)")
  input.setMarkedText("nihao", selectedRange: NSRange(location: 5, length: 0), replacementRange: anywhere)
  input.insertText("你好", replacementRange: anywhere)
  saved = try await js("return await h.saved()") as? Bool ?? false
  server = try await string("h.server()")
  let events = try await string("h.composition()")
  check("上屏后两边都在", saved && server.contains("打字你好") && server.contains("# 标题") && server.contains("远二") && !server.contains("nihao"), "\(server) \(events)")

  _ = try await js("h.start('周五发布。\\n'); h.select(1); await h.sleep(200)")
  input.insertText("mo", replacementRange: anywhere)
  _ = try await js("await h.sleep(20); h.agent('周五', '下周二')")
  saved = try await js("return await h.saved()") as? Bool ?? false
  let conflicts = try await js("return h.state().conflicts.length") as? Int ?? -1
  let both = try await string("h.text()")
  check("同一句两边都改：两份都在并标出", saved && conflicts == 1 && both.contains("mo") && both.contains("下周二"), both)
  try await panel()
}

// 样子里的面板：Worker 起得来、盖着的那份变样、真的那份不动、采纳写进去并能撤销。
@MainActor func panel() async throws {
  let page = file.deletingLastPathComponent().appendingPathComponent("prototype.html")
  await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
    loaded.then = { done.resume() }
    web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
  }
  _ = try await js("""
    window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(500);
    // 屏幕外的页面不走动画帧，样子开头那次自动点开不会发生，这里自己点开。
    demo.showThread('p1');
    await wait(500);
    const root = document.querySelector('.tune-host').shadowRoot;
    window.press = async (label) => {
      [...root.querySelectorAll('button')].find((one) => one.textContent === label).click();
      for (let i = 0; i < 200 && demo.tune.state().pending; i += 1) await wait(50);
      await wait(100);
    };
    window.original = demo.view.state.doc.toString();
    await press('发到群里');
    """)
  let seen = try await string("[demo.tune.shownText()?.includes('离线模式下周四照常发。') ?? false, demo.view.state.doc.toString() === original, getComputedStyle(document.querySelector('.tune-host').shadowRoot.querySelector('.cds-tune')).backgroundColor]")
  check("面板看效果：盖着的那份变了，真的那份没动，面板样式生效", seen.hasPrefix("[true,true,") && !seen.contains("rgba(0, 0, 0, 0)"), seen)
  // 删掉内容的另一种画法：划掉的原文画得出来，看到的文字不变（下面照样采纳）。屏幕外不走动画帧，滚动跳不跳这里验不了。
  let struck = try await string("(() => { const text = demo.tune.shownText(); demo.showDeleted('struck'); return [document.querySelectorAll('.tune-view .tune-struck').length > 0, demo.tune.shownText() === text]; })()")
  check("划线画法：原文划掉留在原处，看到的文字不变", struck == "[true,true]", struck)
  _ = try await js("window.depth = demo.undoDepth(); await press('采纳')")
  let adopted = try await string("[demo.view.state.doc.toString().includes('离线模式下周四照常发。'), demo.undoDepth() - depth, demo.tune.shownText()]")
  check("采纳：写进正文，算一步", adopted == "[true,1,null]", adopted)
  // 批注框是另起的一段撤销历史，撤销发给编辑器。
  _ = try await js("demo.view.focus(); demo.view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', keyCode: 90, metaKey: true, bubbles: true, cancelable: true })); await wait(300)")
  let undone = try await string("demo.view.state.doc.toString() === original")
  check("撤销：一下退回采纳前", undone == "true", undone)
}

let loaded = Loaded()
loaded.then = {
  Task { @MainActor in
    do { try await run() } catch {
      failed += 1
      print("✗ 出错：\(error)")
    }
    print(failed == 0 ? "全部通过" : "\(failed) 项失败")
    exit(failed == 0 ? 0 : 1)
  }
}
web.navigationDelegate = loaded
web.loadFileURL(file, allowingReadAccessTo: file.deletingLastPathComponent())
DispatchQueue.main.asyncAfter(deadline: .now() + 90) {
  print("✗ 超时")
  exit(2)
}
app.run()
