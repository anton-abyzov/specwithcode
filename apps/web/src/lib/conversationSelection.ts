import { FIND_SCOPE_ATTRIBUTE } from "../components/find/conversationFind.logic";
import { isAppSheetOpen } from "../components/ui/appSheetState";

const selector = `[${FIND_SCOPE_ATTRIBUTE}]`;

function conversation(node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement;
  return element?.closest<HTMLElement>(selector) ?? null;
}

/**
 * Split panes share one document Selection. Keep native word/paragraph selection,
 * direction and rich copy, trimming only the part that escaped the conversation.
 * Electron's Edit and context menu roles can select the document without a keydown.
 */
export function installConversationSelection(doc: Document) {
  let active: HTMLElement | null = null;
  const remember = (event: Event) => {
    active = conversation(event.target as Node);
  };

  let dragging = false;
  const pointerDown = (event: PointerEvent) => {
    dragging = event.button === 0;
    if (!event.shiftKey) remember(event);
  };
  const cancelDrag = () => {
    dragging = false;
  };

  const currentPane = () => {
    if (
      !active?.isConnected ||
      active.checkVisibility?.({ visibilityProperty: true }) === false ||
      active.closest("[inert], [hidden]") ||
      isAppSheetOpen(doc)
    )
      active = null;
    return active;
  };

  const selectAll = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      !(event.metaKey || event.ctrlKey) ||
      event.altKey ||
      event.shiftKey ||
      event.key.toLowerCase() !== "a"
    )
      return;
    const target = doc.activeElement;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || target.closest("input, textarea, select, [role=textbox]"))
    )
      return;
    const pane = currentPane();
    if (!pane) return;
    event.preventDefault();
    doc.getSelection()?.selectAllChildren(pane);
  };

  const constrain = () => {
    const selection = doc.getSelection();
    if (!selection || !selection.rangeCount) return;
    if (selection.isCollapsed) {
      // With a trailing contenteditable, Chromium can expose Edit > Select All
      // as a caret in the first label. Only the composed range spans the page.
      const full = selection.getComposedRanges?.()[0];
      if (
        full?.startContainer === doc.documentElement &&
        full.startOffset === 0 &&
        full.endContainer === doc.documentElement &&
        full.endOffset === doc.documentElement.childNodes.length
      ) {
        const pane = currentPane();
        if (pane) selection.selectAllChildren(pane);
        else if (doc.querySelector(selector)) selection.removeAllRanges();
      }
      return;
    }
    const range = selection.getRangeAt(0);
    const ancestor = range.commonAncestorContainer;
    // During pointer selection the browser knows the actual anchor, including
    // Shift-click extensions and drags starting in a pane's outer padding.
    if (dragging) active = conversation(selection.anchorNode);
    if (conversation(ancestor)) return;
    // Most outside selections are within a single text node or editor. Never
    // scan the entire app on every pointer move in those surfaces.
    if (!(ancestor instanceof Element || ancestor instanceof Document)) return;

    // Chromium can canonicalize Select All to the first selectable character
    // in the window, even when the command came from a different pane.
    const scope = currentPane();
    const backwards =
      selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
    if (!scope || !range.intersectsNode(scope)) {
      const panes = Array.from(ancestor.querySelectorAll(selector));
      const boundary = (backwards ? panes.reverse() : panes).find((pane) =>
        range.intersectsNode(pane),
      );
      if (!boundary) return;
      if (!conversation(selection.anchorNode) && (dragging || conversation(selection.focusNode))) {
        // A triple-click on a heading often ends at offset zero in the next
        // paragraph. Keep the heading and the drag anchor outside the pane.
        const edge = doc.createRange();
        edge.selectNode(boundary);
        edge.collapse(!backwards);
        selection.extend(edge.startContainer, edge.startOffset);
      } else {
        selection.removeAllRanges();
      }
      return;
    }
    const clipped = range.cloneRange();
    if (!scope.contains(range.startContainer)) clipped.setStart(scope, 0);
    if (!scope.contains(range.endContainer)) clipped.setEnd(scope, scope.childNodes.length);
    if (backwards) {
      selection.setBaseAndExtent(
        clipped.endContainer,
        clipped.endOffset,
        clipped.startContainer,
        clipped.startOffset,
      );
    } else {
      selection.setBaseAndExtent(
        clipped.startContainer,
        clipped.startOffset,
        clipped.endContainer,
        clipped.endOffset,
      );
    }
  };

  const finishDrag = () => {
    // The last selectionchange may still be queued when the pointer is released.
    if (dragging) constrain();
    cancelDrag();
  };
  doc.addEventListener("pointerdown", pointerDown, true);
  doc.addEventListener("pointerup", finishDrag, true);
  doc.addEventListener("pointercancel", cancelDrag, true);
  doc.defaultView?.addEventListener("blur", cancelDrag);
  doc.addEventListener("focusin", remember, true);
  doc.addEventListener("keydown", selectAll);
  doc.addEventListener("selectionchange", constrain);
  // Copy can precede the queued selectionchange. Run before markdown serialization.
  doc.addEventListener("copy", constrain, true);
  return () => {
    doc.removeEventListener("pointerdown", pointerDown, true);
    doc.removeEventListener("pointerup", finishDrag, true);
    doc.removeEventListener("pointercancel", cancelDrag, true);
    doc.defaultView?.removeEventListener("blur", cancelDrag);
    doc.removeEventListener("focusin", remember, true);
    doc.removeEventListener("keydown", selectAll);
    doc.removeEventListener("selectionchange", constrain);
    doc.removeEventListener("copy", constrain, true);
  };
}
