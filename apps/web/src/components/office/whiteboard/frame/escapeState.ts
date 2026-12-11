import type { AppState } from "@excalidraw/excalidraw/types";

/** The parts of the editor's state Escape can cancel. */
export type WhiteboardEscapeState = Pick<
  AppState,
  | "selectedElementIds"
  | "selectedGroupIds"
  | "editingGroupId"
  | "editingFrame"
  | "editingTextElement"
  | "newElement"
  | "multiElement"
  | "selectedLinearElement"
  | "openDialog"
  | "openMenu"
  | "openPopup"
  | "openSidebar"
  | "contextMenu"
  | "showHyperlinkPopup"
  | "croppingElementId"
  | "activeTool"
>;

const ids = (record: Readonly<Record<string, boolean>>): string =>
  Object.keys(record)
    .filter((id) => record[id])
    .sort()
    .join(",");

/**
 * What Escape could cancel in the editor, as one string. The frame reads it
 * before and after an Escape: when the key changed nothing, Excalidraw had
 * nothing left to cancel, and the Escape is the viewer's. `openElements` counts
 * the editor's own pop-ups that keep their state outside the app state.
 */
export function whiteboardEscapeState(state: WhiteboardEscapeState, openElements = 0): string {
  return JSON.stringify([
    ids(state.selectedElementIds),
    ids(state.selectedGroupIds),
    state.editingGroupId,
    state.editingFrame,
    state.editingTextElement?.id ?? null,
    state.newElement?.id ?? null,
    state.multiElement?.id ?? null,
    state.selectedLinearElement?.elementId ?? null,
    state.selectedLinearElement?.isEditing ?? false,
    state.openDialog?.name ?? null,
    state.openMenu,
    state.openPopup,
    state.openSidebar?.name ?? null,
    state.contextMenu !== null,
    state.showHyperlinkPopup,
    state.croppingElementId,
    state.activeTool.type,
    openElements,
  ]);
}

/** A plain Escape a person pressed: not a shortcut, not ending an input method's composition. */
export function isPlainEscape(event: KeyboardEvent): boolean {
  return (
    event.key === "Escape" &&
    event.isTrusted &&
    !event.isComposing &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  );
}

/** A field the editor draws (a frame title, the library search, a colour's hex): Escape leaves it first. */
export function isEditableElement(element: Element | null): boolean {
  if (element === null) return false;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  if (element instanceof HTMLInputElement)
    return !["button", "checkbox", "radio", "range"].includes(element.type);
  return element instanceof HTMLElement && element.isContentEditable;
}

/** The editor's own pop-ups on screen: menus, dialogs and popovers it draws itself. */
export function openEditorElements(root: ParentNode): number {
  return Array.from(
    root.querySelectorAll(
      '.excalidraw .dropdown-menu, .excalidraw .Modal, .excalidraw [role="dialog"], .excalidraw [role="menu"]',
    ),
  ).filter((element) => element.getClientRects().length > 0).length;
}
