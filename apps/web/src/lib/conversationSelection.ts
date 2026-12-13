import { FIND_SCOPE_ATTRIBUTE } from "../components/find/conversationFind.logic";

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

  const selectAll = (event: KeyboardEvent) => {
    if (
      !active?.isConnected ||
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
    event.preventDefault();
    doc.getSelection()?.selectAllChildren(active);
  };

  const constrain = () => {
    const selection = doc.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const ancestor = range.commonAncestorContainer;
    if (conversation(ancestor)) return;
    // Most outside selections are within a single text node or editor. Never
    // scan the entire app on every pointer move in those surfaces.
    if (!(ancestor instanceof Element || ancestor instanceof Document)) return;

    // A drag has an anchor. Native Select All replaces both endpoints, so use
    // the pane last clicked or focused only if the new range actually spans it.
    const scope =
      conversation(selection.anchorNode) ??
      (active?.isConnected && range.intersectsNode(active) ? active : null);
    if (!scope) {
      // Never guess a destination for a window-wide selection after focus left.
      for (const pane of ancestor.querySelectorAll(selector)) {
        if (range.intersectsNode(pane)) {
          selection.removeAllRanges();
          break;
        }
      }
      return;
    }
    const backwards =
      selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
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

  doc.addEventListener("pointerdown", remember, true);
  doc.addEventListener("focusin", remember, true);
  doc.addEventListener("keydown", selectAll);
  doc.addEventListener("selectionchange", constrain);
  // Copy can precede the queued selectionchange. Run before markdown serialization.
  doc.addEventListener("copy", constrain, true);
  return () => {
    doc.removeEventListener("pointerdown", remember, true);
    doc.removeEventListener("focusin", remember, true);
    doc.removeEventListener("keydown", selectAll);
    doc.removeEventListener("selectionchange", constrain);
    doc.removeEventListener("copy", constrain, true);
  };
}
