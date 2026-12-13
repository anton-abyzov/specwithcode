import SwiftUI
#if canImport(UIKit)
import UIKit
import WebKit
#endif

/// A Mermaid diagram drawn from a closed ```` ```mermaid ```` fence.
///
/// The diagram source is untrusted text from a model. One shared, off-screen
/// web view holds the bundled Mermaid build (no network) and lays diagrams out
/// one at a time with the web app's settings: strict security, no HTML labels,
/// directives unable to change those. It hands back an SVG, which is shown in
/// small web views that run no JavaScript at all, behind a policy that loads
/// nothing. No page can message the app or navigate anywhere.
public nonisolated enum MermaidConfig {
  /// Keys a diagram's own `%%{init}%%` directive may not change (mirrors
  /// apps/web/src/components/chat/MermaidDiagram.tsx).
  static let secureKeys = [
    "secure", "securityLevel", "startOnLoad", "maxTextSize", "suppressErrorRendering",
    "maxEdges", "htmlLabels", "themeCSS", "themeVariables", "fontFamily",
  ]

  /// Mermaid theme variables from the Weave palette, so a diagram looks like the app.
  static func themeVariables(dark: Bool) -> [String: String] {
    dark ? [
      "background": "transparent",
      "primaryColor": "#2b2340", "primaryBorderColor": "#a88cf6", "primaryTextColor": "#f3eff9",
      "secondaryColor": "#201c29", "secondaryBorderColor": "#776d8a", "secondaryTextColor": "#f3eff9",
      "tertiaryColor": "#110e17", "tertiaryBorderColor": "#544a66", "tertiaryTextColor": "#f3eff9",
      "lineColor": "#a69fb2", "textColor": "#f3eff9", "mainBkg": "#2b2340", "nodeBorder": "#a88cf6",
      "clusterBkg": "#1b1726", "clusterBorder": "#544a66", "edgeLabelBackground": "#16131d",
      "actorBkg": "#2b2340", "actorBorder": "#a88cf6", "actorTextColor": "#f3eff9", "actorLineColor": "#776d8a",
      "signalColor": "#d9d2e6", "signalTextColor": "#f3eff9", "labelBoxBkgColor": "#2b2340",
      "labelBoxBorderColor": "#a88cf6", "labelTextColor": "#f3eff9", "loopTextColor": "#f3eff9",
      "noteBkgColor": "#33270f", "noteBorderColor": "#e8ab3e", "noteTextColor": "#f3eff9",
      "activationBkgColor": "#322c3e", "activationBorderColor": "#a88cf6",
      "pie1": "#a88cf6", "pie2": "#4fc3b4", "pie3": "#e8ab3e", "pie4": "#e57fa3",
      "pie5": "#6fa8e8", "pie6": "#8fca6b", "pie7": "#a69fb2", "pie8": "#c9b6ff",
      "pie9": "#7fd6ca", "pie10": "#f0c778", "pie11": "#efa5bf", "pie12": "#9cc3f0",
      "pieStrokeColor": "#201c29", "pieOuterStrokeColor": "#544a66",
      "pieStrokeWidth": "1.5px", "pieOuterStrokeWidth": "1px", "pieOpacity": "1",
      "pieTitleTextColor": "#f3eff9", "pieSectionTextColor": "#16131d", "pieLegendTextColor": "#f3eff9",
      "sectionBkgColor": "#1b1726", "altSectionBkgColor": "#201c29", "sectionBkgColor2": "#1b1726",
      "gridColor": "#544a66", "todayLineColor": "#e8ab3e", "titleColor": "#f3eff9",
      "taskBkgColor": "#2b2340", "taskBorderColor": "#a88cf6", "taskTextColor": "#f3eff9",
      "taskTextDarkColor": "#f3eff9", "taskTextOutsideColor": "#f3eff9", "taskTextLightColor": "#f3eff9",
      "activeTaskBkgColor": "#3a2f5c", "activeTaskBorderColor": "#a88cf6",
      "doneTaskBkgColor": "#322c3e", "doneTaskBorderColor": "#776d8a",
      "critBkgColor": "#4a2230", "critBorderColor": "#e57fa3",
    ] : [
      "background": "transparent",
      "primaryColor": "#ece6f8", "primaryBorderColor": "#6d4fb5", "primaryTextColor": "#241523",
      "secondaryColor": "#f8f7f9", "secondaryBorderColor": "#8c8399", "secondaryTextColor": "#241523",
      "tertiaryColor": "#ffffff", "tertiaryBorderColor": "#dedae5", "tertiaryTextColor": "#241523",
      "lineColor": "#675d69", "textColor": "#241523", "mainBkg": "#ece6f8", "nodeBorder": "#6d4fb5",
      "clusterBkg": "#f8f7f9", "clusterBorder": "#dedae5", "edgeLabelBackground": "#ffffff",
      "actorBkg": "#ece6f8", "actorBorder": "#6d4fb5", "actorTextColor": "#241523", "actorLineColor": "#8c8399",
      "signalColor": "#241523", "signalTextColor": "#241523", "labelBoxBkgColor": "#ece6f8",
      "labelBoxBorderColor": "#6d4fb5", "labelTextColor": "#241523", "loopTextColor": "#241523",
      "noteBkgColor": "#f7ecd9", "noteBorderColor": "#8f5400", "noteTextColor": "#241523",
      "activationBkgColor": "#efedf2", "activationBorderColor": "#6d4fb5",
      "pie1": "#6d4fb5", "pie2": "#2f8f83", "pie3": "#b97a12", "pie4": "#c2557a",
      "pie5": "#3f7fc4", "pie6": "#5b9a3c", "pie7": "#8c8399", "pie8": "#9a6bd0",
      "pie9": "#4aa89c", "pie10": "#d19a3a", "pie11": "#d67a98", "pie12": "#6a9bd3",
      "pieStrokeColor": "#f8f7f9", "pieOuterStrokeColor": "#dedae5",
      "pieStrokeWidth": "1.5px", "pieOuterStrokeWidth": "1px", "pieOpacity": "1",
      "pieTitleTextColor": "#241523", "pieSectionTextColor": "#ffffff", "pieLegendTextColor": "#241523",
      "sectionBkgColor": "#f3f1f6", "altSectionBkgColor": "#ffffff", "sectionBkgColor2": "#f3f1f6",
      "gridColor": "#dedae5", "todayLineColor": "#8f5400", "titleColor": "#241523",
      "taskBkgColor": "#ece6f8", "taskBorderColor": "#6d4fb5", "taskTextColor": "#241523",
      "taskTextDarkColor": "#241523", "taskTextOutsideColor": "#241523", "taskTextLightColor": "#241523",
      "activeTaskBkgColor": "#ddd0f5", "activeTaskBorderColor": "#6d4fb5",
      "doneTaskBkgColor": "#efedf2", "doneTaskBorderColor": "#8c8399",
      "critBkgColor": "#f8dfe7", "critBorderColor": "#c2557a",
    ]
  }

  /// The width a diagram that fills its container (a gantt chart) is laid out
  /// at: about a phone and a half, so its text stays readable in a reply.
  static let layoutWidth = 640

  /// The corner radius of plain boxes, to match the app's cards.
  static let nodeRadius = 6

  /// The longest source the renderer accepts; longer stays code.
  static let maxSource = 50_000

  /// The script that lays one diagram out and returns `{svg, width, height}`.
  /// It strips scripts and event handlers from the result as a second guard
  /// behind Mermaid's own sanitizer; the viewers run no script either way.
  static let bootstrap = #"""
  window.__swcRender = async function (source, dark, vars, secure, layoutWidth, nodeRadius) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      maxTextSize: 50000,
      maxEdges: 500,
      secure: secure,
      htmlLabels: false,
      flowchart: { htmlLabels: false, useMaxWidth: false },
      sequence: { useMaxWidth: false },
      gantt: { useMaxWidth: false, axisFormat: "%b %e", fontSize: 13, sectionFontSize: 13, barHeight: 24, barGap: 6, leftPadding: 96 },
      class: { useMaxWidth: false },
      state: { useMaxWidth: false },
      er: { useMaxWidth: false },
      pie: { useMaxWidth: false },
      journey: { useMaxWidth: false },
      mindmap: { useMaxWidth: false },
      theme: "base",
      themeVariables: vars,
      fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
    });
    window.__swcCount = (window.__swcCount || 0) + 1;
    const id = "swc-mermaid-" + window.__swcCount;
    // A chart that takes its width from the page gets a phone-sized page.
    const host = document.createElement("div");
    host.style.width = layoutWidth + "px";
    document.body.appendChild(host);
    try {
      const result = await mermaid.render(id, source, host);
      const doc = new DOMParser().parseFromString(result.svg, "image/svg+xml");
      const svg = doc.documentElement;
      if (!svg || svg.nodeName.toLowerCase() !== "svg") throw new Error("Mermaid returned no picture.");
      // The web app's DOMPurify settings, by hand: no scripts, links, images,
      // HTML islands or animation; no handlers, sources or outside references;
      // CSS keeps only in-document url(#…) references.
      svg.querySelectorAll("script, a, image, img, foreignObject, animate, set, animateMotion, animateTransform, iframe, object, embed").forEach(function (node) { node.remove(); });
      const outside = /url\(\s*(?!['"]?#)[^)]*\)/gi;
      svg.querySelectorAll("style").forEach(function (node) { node.textContent = String(node.textContent).replace(outside, "none").replace(/@import[^;]*;?/gi, ""); });
      svg.querySelectorAll("*").forEach(function (node) {
        Array.from(node.attributes).forEach(function (attribute) {
          const name = attribute.name.toLowerCase();
          const value = String(attribute.value).trim().toLowerCase();
          if (name.indexOf("on") === 0 || name === "src") { node.removeAttribute(attribute.name); return; }
          if ((name === "href" || name === "xlink:href") && value.indexOf("#") !== 0) { node.removeAttribute(attribute.name); return; }
          if (name === "style" || value.indexOf("url(") !== -1) node.setAttribute(attribute.name, String(attribute.value).replace(outside, "none"));
        });
      });
      // Plain boxes get the app's corner radius; shapes with their own stay.
      svg.querySelectorAll("g.node rect.basic, g.node rect.label-container, g.cluster rect, g.classGroup rect, rect.actor").forEach(function (node) {
        if (!(parseFloat(node.getAttribute("rx")) >= nodeRadius)) { node.setAttribute("rx", String(nodeRadius)); node.setAttribute("ry", String(nodeRadius)); }
      });
      let width = 0, height = 0;
      const box = (svg.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
      if (box.length === 4 && isFinite(box[2]) && isFinite(box[3]) && box[2] > 0 && box[3] > 0) { width = box[2]; height = box[3]; }
      if (!width || !height) {
        width = parseFloat(svg.getAttribute("width")) || 600;
        height = parseFloat(svg.getAttribute("height")) || 400;
      }
      svg.removeAttribute("style");
      svg.setAttribute("width", String(width));
      svg.setAttribute("height", String(height));
      return { svg: new XMLSerializer().serializeToString(svg), width: width, height: height };
    } finally {
      host.remove();
      const left = document.getElementById("d" + id);
      if (left) left.remove();
      const own = document.getElementById(id);
      if (own) own.remove();
    }
  };
  """#

  /// A page that shows one SVG and nothing else: no scripts, no requests.
  static func page(svg: String, zoomable: Bool) -> String {
    let viewport = zoomable
      ? "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=8, user-scalable=yes"
      : "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"
    let layout = zoomable
      ? "html,body{height:100%;}body{display:flex;align-items:center;justify-content:center;}svg{width:100%;height:auto;max-height:100%;}"
      : "svg{width:100%;height:100%;}"
    return """
    <!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
    <meta name="viewport" content="\(viewport)">
    <style>html,body{margin:0;padding:0;background:transparent;-webkit-user-select:none;-webkit-touch-callout:none;}svg{display:block;}\(layout)</style>
    </head><body>\(svg)</body></html>
    """
  }
}

/// A finished diagram: the SVG and its natural size in points.
public nonisolated struct MermaidDiagram: Equatable, Sendable {
  public let svg: String
  public let size: CGSize
}

public nonisolated enum MermaidOutcome: Equatable, Sendable {
  case diagram(MermaidDiagram)
  case failure(String)
}

#if canImport(UIKit)
/// Lays diagrams out one at a time in a shared off-screen web view and keeps
/// the results, so a transcript that redraws rows never lays one out twice.
@MainActor
public final class MermaidRenderer: NSObject, WKNavigationDelegate {
  public static let shared = MermaidRenderer()

  private struct Key: Hashable {
    let source: String
    let dark: Bool
  }

  private static let world = WKContentWorld.world(name: "swc-mermaid")
  private static let cacheLimit = 80

  private var cache: [Key: MermaidOutcome] = [:]
  private var order: [Key] = []
  private var inflight: [Key: Task<MermaidOutcome, Never>] = [:]
  private var tail: Task<MermaidOutcome, Never>?
  private var webView: WKWebView?
  private var loaded: [CheckedContinuation<Bool, Never>] = []
  private var isLoaded = false
  private var loadFailed = false
  /// Keys whose last try failed for a reason other than the diagram itself
  /// (timeout, a crashed or unstartable page); their result is not kept.
  private var transient: Set<Key> = []
  /// Ends the layout the page is doing now; nil between layouts.
  private var finish: (@MainActor (Attempt) -> Void)?

  /// A finished result, without waiting.
  public func cached(_ source: String, dark: Bool) -> MermaidOutcome? {
    cache[Key(source: source, dark: dark)]
  }

  public func render(_ source: String, dark: Bool) async -> MermaidOutcome {
    let key = Key(source: source, dark: dark)
    if let hit = cache[key] { return hit }
    if let running = inflight[key] { return await running.value }
    let previous = tail
    let task = Task { @MainActor [weak self] () -> MermaidOutcome in
      _ = await previous?.value
      guard let self else { return .failure("The diagram couldn't be drawn.") }
      return await self.perform(key)
    }
    inflight[key] = task
    tail = task
    let outcome = await task.value
    inflight[key] = nil
    if transient.remove(key) == nil { store(outcome, for: key) }
    return outcome
  }

  private func store(_ outcome: MermaidOutcome, for key: Key) {
    if cache[key] == nil { order.append(key) }
    cache[key] = outcome
    while order.count > Self.cacheLimit { cache[order.removeFirst()] = nil }
  }

  /// How one try at a layout ended.
  private enum Attempt: Sendable {
    case done(MermaidOutcome)
    /// The page died under the diagram (WebKit ended its process).
    case lost
    case timedOut
  }

  /// A diagram whose page died gets one more try on a fresh page; a second
  /// loss or a timeout fails without being kept, so it draws when shown again.
  private func perform(_ key: Key) async -> MermaidOutcome {
    guard key.source.count <= MermaidConfig.maxSource else { return .failure("This diagram is too long to draw here.") }
    for round in 0..<2 {
      guard await ensureLoaded(), let webView else {
        // A page that failed to start once may start next time.
        loadFailed = false
        if round == 0 { continue }
        transient.insert(key)
        return .failure("The diagram renderer couldn't start.")
      }
      switch await evaluate(key, on: webView) {
      case let .done(outcome):
        return outcome
      case .timedOut:
        recycle()
        transient.insert(key)
        return .failure(Self.message(Timeout()))
      case .lost:
        recycle()
        if round == 1 {
          transient.insert(key)
          return .failure("The diagram renderer stopped.")
        }
      }
    }
    transient.insert(key)
    return .failure("The diagram renderer stopped.")
  }

  /// The longest one layout may take before the renderer gives up on it.
  static let renderTimeout: Duration = .seconds(12)

  private struct Timeout: LocalizedError {
    var errorDescription: String? { "The diagram took too long to draw." }
  }

  /// Settles once, from whichever comes first: the page's answer or the timeout.
  private final class Once {
    var done = false
    var deadline: Task<Void, Never>?
  }

  /// One layout, with the source passed as an argument (never spliced into
  /// script). It ends once: with the page's answer, with the page's death
  /// (from its error or from WebKit's notice, whichever comes first), or
  /// after `renderTimeout`.
  private func evaluate(_ key: Key, on webView: WKWebView) async -> Attempt {
    await withCheckedContinuation { (continuation: CheckedContinuation<Attempt, Never>) in
      let once = Once()
      let finish: @MainActor (Attempt) -> Void = { [weak self] attempt in
        guard !once.done else { return }
        once.done = true
        once.deadline?.cancel()
        self?.finish = nil
        continuation.resume(returning: attempt)
      }
      self.finish = finish
      webView.callAsyncJavaScript(
        "return await window.__swcRender(source, dark, vars, secure, layoutWidth, nodeRadius);",
        arguments: [
          "source": key.source,
          "dark": key.dark,
          "vars": MermaidConfig.themeVariables(dark: key.dark),
          "secure": MermaidConfig.secureKeys,
          "layoutWidth": MermaidConfig.layoutWidth,
          "nodeRadius": MermaidConfig.nodeRadius,
        ],
        in: nil,
        in: Self.world
      ) { result in
        finish(Self.attempt(result))
      }
      once.deadline = Task { @MainActor in
        guard (try? await Task.sleep(for: Self.renderTimeout)) != nil else { return }
        finish(.timedOut)
      }
    }
  }

  /// The page's answer as a diagram, Mermaid's error, or the page's death.
  private static func attempt(_ result: Result<Any, Error>) -> Attempt {
    if case let .failure(error) = result, isPageLoss(error) { return .lost }
    return .done(outcome(result))
  }

  /// Whether a failed layout says the page is gone rather than the diagram is
  /// wrong. Only a script exception (Mermaid's own error) or an unusable
  /// result speaks about the diagram; any other failure is the page's.
  static func isPageLoss(_ error: Error) -> Bool {
    let error = error as NSError
    guard error.domain == WKError.errorDomain else { return true }
    return error.code != WKError.javaScriptExceptionOccurred.rawValue
      && error.code != WKError.javaScriptResultTypeIsUnsupported.rawValue
  }

  /// The page's answer as a diagram, or Mermaid's error.
  private static func outcome(_ result: Result<Any, Error>) -> MermaidOutcome {
    switch result {
    case let .failure(error):
      return .failure(message(error))
    case let .success(value):
      guard let result = value as? [String: Any], let svg = result["svg"] as? String,
            let width = (result["width"] as? NSNumber)?.doubleValue, let height = (result["height"] as? NSNumber)?.doubleValue,
            width.isFinite, height.isFinite, width > 0, height > 0 else { return .failure("Mermaid returned no picture.") }
      let limit = 100_000.0
      return .diagram(MermaidDiagram(svg: svg, size: CGSize(width: min(width, limit), height: min(height, limit))))
    }
  }

  /// Drops the page; the next diagram loads a new one. Anyone still waiting
  /// for this page to load is told it failed, so the queue moves on.
  private func recycle() {
    webView?.stopLoading()
    webView?.navigationDelegate = nil
    webView = nil
    isLoaded = false
    loadFailed = false
    let waiting = loaded
    loaded = []
    waiting.forEach { $0.resume(returning: false) }
  }

  /// Mermaid's own error text, first line, without WebKit's wrapping.
  static func message(_ error: Error) -> String {
    let info = (error as NSError).userInfo
    let raw = (info["WKJavaScriptExceptionMessage"] as? String) ?? error.localizedDescription
    let first = raw.split(separator: "\n").first.map(String.init) ?? raw
    let trimmed = first.replacingOccurrences(of: "Error: ", with: "")
    return trimmed.count > 160 ? String(trimmed.prefix(159)) + "…" : trimmed
  }

  private func ensureLoaded() async -> Bool {
    if isLoaded { return true }
    if loadFailed { return false }
    if webView == nil { start() }
    guard let page = webView else { return false }
    // A page that never finishes loading gives way, so the queue moves on.
    Task { @MainActor [weak self] in
      try? await Task.sleep(for: Self.loadTimeout)
      guard let self, self.webView === page, !self.isLoaded else { return }
      self.recycle()
    }
    return await withCheckedContinuation { loaded.append($0) }
  }

  /// The longest the renderer's page may take to load.
  static let loadTimeout: Duration = .seconds(10)

  private func start() {
    guard let url = Bundle.module.url(forResource: "mermaid.min", withExtension: "js")
            ?? Bundle.module.url(forResource: "mermaid.min", withExtension: "js", subdirectory: "Mermaid"),
          let library = try? String(contentsOf: url, encoding: .utf8) else {
      loadFailed = true
      return
    }
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    // The page itself runs nothing; Mermaid lives in its own content world.
    let controller = WKUserContentController()
    controller.addUserScript(WKUserScript(source: library, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: Self.world))
    controller.addUserScript(WKUserScript(source: MermaidConfig.bootstrap, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: Self.world))
    configuration.userContentController = controller
    let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 1024, height: 768), configuration: configuration)
    view.navigationDelegate = self
    webView = view
    let page = """
    <!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
    </head><body></body></html>
    """
    view.loadHTMLString(page, baseURL: nil)
  }

  private func finishLoading(_ ok: Bool) {
    isLoaded = ok
    loadFailed = !ok
    if !ok { webView = nil }
    let waiting = loaded
    loaded = []
    waiting.forEach { $0.resume(returning: ok) }
  }

  public func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    // Only the blank page this renderer loads itself.
    !isLoaded && action.request.url?.absoluteString == "about:blank" ? .allow : .cancel
  }

  public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if !isLoaded { finishLoading(true) }
  }

  public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    if !isLoaded { finishLoading(false) }
  }

  public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if !isLoaded { finishLoading(false) }
  }

  public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    guard webView === self.webView else { return }
    // The diagram that was drawing tries again on a new page (`perform`).
    if let finish { finish(.lost) } else { recycle() }
  }
}

/// Shows one SVG in a web view that runs no JavaScript and loads nothing.
struct MermaidSVGView: UIViewRepresentable {
  let svg: String
  let zoomable: Bool

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.defaultWebpagePreferences.allowsContentJavaScript = false
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    configuration.dataDetectorTypes = []
    let view = WKWebView(frame: .zero, configuration: configuration)
    view.navigationDelegate = context.coordinator
    view.isOpaque = false
    view.backgroundColor = .clear
    view.scrollView.backgroundColor = .clear
    view.scrollView.contentInsetAdjustmentBehavior = .never
    view.allowsLinkPreview = false
    if zoomable {
      view.scrollView.bouncesZoom = true
    } else {
      view.isUserInteractionEnabled = false
      view.scrollView.isScrollEnabled = false
    }
    load(view, context: context)
    return view
  }

  func updateUIView(_ view: WKWebView, context: Context) {
    if context.coordinator.svg != svg { load(view, context: context) }
  }

  private func load(_ view: WKWebView, context: Context) {
    context.coordinator.svg = svg
    context.coordinator.allowNext = true
    view.loadHTMLString(MermaidConfig.page(svg: svg, zoomable: zoomable), baseURL: nil)
  }

  final class Coordinator: NSObject, WKNavigationDelegate {
    var svg = ""
    var allowNext = false

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
      // The page this view loads, once; nothing a diagram links to.
      guard allowNext, action.request.url?.absoluteString == "about:blank" else { return .cancel }
      allowNext = false
      return .allow
    }
  }
}
#endif

/// A diagram in a reply or a document: drawn to fit the width, tap for a
/// full-screen view that zooms, with the source one tap away. While it draws
/// it holds the space a cached result needs, so the transcript does not jump.
public struct MermaidDiagramView: View {
  let source: String

  @Environment(\.colorScheme) private var colorScheme
  @State private var outcome: MermaidOutcome?
  @State private var showsSource = false
  @State private var expanded = false
  @State private var copied = false
  @State private var width: CGFloat = 0

  /// The tallest a diagram stands in a reply; taller ones shrink to fit and zoom full screen.
  static let maxHeight: CGFloat = 520

  /// Fitted to the reply down to this scale; a diagram that would shrink
  /// further (a gantt chart, a long sequence) is too small to read fitted.
  static let fitFloor: CGFloat = 0.5

  /// The scale such a diagram is drawn at instead, scrolled sideways.
  static let minScale: CGFloat = 0.7

  /// The scale a diagram of `size` is drawn at in `available` points of width:
  /// never above its own size or `maxHeight`; fitted while that stays at or
  /// above `fitFloor`, else `minScale` with the rest reached by scrolling.
  static func scale(for size: CGSize, available: CGFloat) -> CGFloat {
    guard size.width > 0, size.height > 0 else { return 1 }
    let tallest = min(1, maxHeight / size.height)
    guard available > 0 else { return tallest }
    let fitted = available / size.width
    return fitted >= fitFloor ? min(tallest, fitted) : min(tallest, minScale)
  }

  public init(source: String) {
    self.source = source
  }

  private var dark: Bool { colorScheme == .dark }

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      // The width the reply offers, measured apart from the drawing: a
      // drawing wider than the reply must not widen its own measure.
      Color.clear
        .frame(maxWidth: .infinity)
        .frame(height: 0)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
      header
      content
    }
    .background(Color.weave.panel, in: RoundedRectangle(cornerRadius: WeaveRadius.md, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: WeaveRadius.md, style: .continuous).strokeBorder(Color.weave.line, lineWidth: WeaveSize.hairline))
    .task(id: "\(dark)\n\(source)") { await draw() }
    #if os(iOS)
    .fullScreenCover(isPresented: $expanded) {
      if case let .diagram(diagram) = current {
        MermaidFullScreen(diagram: diagram, source: source)
      }
    }
    #endif
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("markdown.mermaid")
  }

  /// The result for this scheme: a cached one is shown at once, with no flash.
  private var current: MermaidOutcome? {
    #if canImport(UIKit)
    if let hit = MermaidRenderer.shared.cached(source, dark: dark) { return hit }
    #endif
    return outcome
  }

  private var header: some View {
    HStack(spacing: 0) {
      Label("Diagram", systemImage: "point.3.connected.trianglepath.dotted")
        .labelStyle(.titleAndIcon)
        .font(.weave(.caption))
        .foregroundStyle(Color.weave.muted)
      Spacer()
      if case .diagram = current {
        iconButton(showsSource ? "chart.bar.doc.horizontal" : "chevron.left.forwardslash.chevron.right",
                   label: showsSource ? "Show diagram" : "Show source") {
          showsSource.toggle()
        }
        iconButton("arrow.up.left.and.arrow.down.right", label: "Open diagram full screen") { expanded = true }
      }
      iconButton(copied ? "checkmark" : "doc.on.doc", label: "Copy diagram source", tint: copied ? Color.weave.pass : nil) {
        WeaveClipboard.copyAnnounced(source)
        copied = true
      }
      .task(id: copied) {
        guard copied else { return }
        try? await Task.sleep(for: .seconds(2))
        copied = false
      }
    }
    .padding(.leading, WeaveSpacing.s3)
  }

  private func iconButton(_ symbol: String, label: String, tint: Color? = nil, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Image(systemName: symbol)
        .font(.system(size: 13))
        .foregroundStyle(tint ?? Color.weave.muted)
        .frame(width: WeaveSize.minTap, height: WeaveSize.minTap)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }

  @ViewBuilder private var content: some View {
    switch current {
    case let .diagram(diagram) where !showsSource:
      picture(diagram)
    case let .failure(message):
      VStack(alignment: .leading, spacing: WeaveSpacing.s2) {
        Label("Couldn't draw this diagram: \(message)", systemImage: "exclamationmark.triangle")
          .font(.weave(.caption))
          .foregroundStyle(Color.weave.warn)
          .fixedSize(horizontal: false, vertical: true)
        sourceText
      }
      .padding(.horizontal, WeaveSpacing.s3)
      .padding(.bottom, WeaveSpacing.s3)
    case .diagram:
      sourceText
        .padding(.horizontal, WeaveSpacing.s3)
        .padding(.bottom, WeaveSpacing.s3)
    case nil:
      ProgressView()
        .frame(maxWidth: .infinity, minHeight: 160)
        .accessibilityLabel("Drawing the diagram")
    }
  }

  private var sourceText: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      Text(source)
        .weaveFont(.code)
        .foregroundStyle(Color.weave.ink)
        .fixedSize(horizontal: true, vertical: true)
        .textSelection(.enabled)
    }
  }

  @ViewBuilder private func picture(_ diagram: MermaidDiagram) -> some View {
    #if canImport(UIKit)
    let available = max(width - WeaveSpacing.s3 * 2, 0)
    let scale = Self.scale(for: diagram.size, available: available)
    let size = CGSize(width: diagram.size.width * scale, height: diagram.size.height * scale)
    let wide = available > 0 && size.width > available + 0.5
    Group {
      if available <= 0 {
        // Until the reply's width is known: the space, no drawing to rebuild.
        Color.clear
          .frame(maxWidth: .infinity)
          .frame(height: size.height)
      } else if wide {
        // Too wide to read at this width: a readable size, scrolled sideways.
        ScrollView(.horizontal) {
          MermaidSVGView(svg: diagram.svg, zoomable: false)
            .frame(width: size.width, height: size.height)
            .padding(.horizontal, WeaveSpacing.s3)
        }
      } else {
        MermaidSVGView(svg: diagram.svg, zoomable: false)
          .frame(width: size.width, height: size.height)
          .frame(maxWidth: .infinity)
          .padding(.horizontal, WeaveSpacing.s3)
      }
    }
    .padding(.bottom, WeaveSpacing.s3)
    .contentShape(Rectangle())
    .onTapGesture { expanded = true }
    .accessibilityElement()
    .accessibilityLabel("Diagram")
    .accessibilityIdentifier(wide ? "markdown.mermaid.wide" : "markdown.mermaid.picture")
    .accessibilityHint("Opens the diagram full screen")
    .accessibilityAddTraits(.isButton)
    #else
    sourceText.padding(WeaveSpacing.s3)
    #endif
  }

  private func draw() async {
    #if canImport(UIKit)
    if let hit = MermaidRenderer.shared.cached(source, dark: dark) {
      outcome = hit
      return
    }
    outcome = nil
    let result = await MermaidRenderer.shared.render(source, dark: dark)
    guard !Task.isCancelled else { return }
    outcome = result
    #else
    outcome = .failure("Diagrams draw on iPhone and iPad.")
    #endif
  }
}

#if os(iOS)
/// The diagram on its own: pinch to zoom up to 8x, drag to pan, the source a tap away.
private struct MermaidFullScreen: View {
  let diagram: MermaidDiagram
  let source: String

  @Environment(\.dismiss) private var dismiss
  @State private var showsSource = false

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 0) {
        Text("Diagram")
          .font(.weave(.headline))
          .foregroundStyle(Color.weave.ink)
        Spacer()
        Button { showsSource.toggle() } label: {
          Image(systemName: showsSource ? "chart.bar.doc.horizontal" : "chevron.left.forwardslash.chevron.right")
            .frame(width: WeaveSize.minTap, height: WeaveSize.minTap)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(showsSource ? "Show diagram" : "Show source")
        Button { WeaveClipboard.copyAnnounced(source) } label: {
          Image(systemName: "doc.on.doc")
            .frame(width: WeaveSize.minTap, height: WeaveSize.minTap)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Copy diagram source")
        Button { dismiss() } label: {
          Image(systemName: "xmark")
            .font(.system(size: 17, weight: .semibold))
            .frame(width: WeaveSize.minTap, height: WeaveSize.minTap)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close")
        .accessibilityIdentifier("mermaid.close")
      }
      .foregroundStyle(Color.weave.ink)
      .padding(.leading, WeaveSpacing.s4)
      .padding(.trailing, WeaveSpacing.s2)
      .padding(.vertical, WeaveSpacing.s2)
      Divider()
      if showsSource {
        ScrollView([.vertical, .horizontal]) {
          Text(source)
            .weaveFont(.code)
            .foregroundStyle(Color.weave.ink)
            .textSelection(.enabled)
            .fixedSize()
            .padding(WeaveSpacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
      } else {
        MermaidSVGView(svg: diagram.svg, zoomable: true)
          .padding(WeaveSpacing.s2)
          .accessibilityLabel("Diagram, pinch to zoom")
          .accessibilityIdentifier("mermaid.fullscreen")
      }
    }
    .background(Color.weave.canvas.ignoresSafeArea())
  }
}
#endif
