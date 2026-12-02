import {
  clampPreviewMiniPlayerPosition,
  resolvePreviewMiniPlayerFrame,
  type PreviewMiniPlayerFrame,
  type PreviewMiniPlayerObstacles,
} from "../preview/previewMiniPlayerLayout";
import type {
  PreviewMiniPlayerPosition,
  PreviewMiniPlayerSize,
  PreviewMiniPlayerState,
} from "~/previewMiniPlayerStore";

export interface ChatCanvasPreview {
  readonly key: string;
  readonly width: number | null;
  readonly position: PreviewMiniPlayerPosition | null;
  readonly source: PreviewMiniPlayerSize;
  /** Height of the player's title bar; the frame is this plus the content. */
  readonly chrome?: number;
  readonly lastInteraction?: PreviewMiniPlayerState["lastInteraction"];
  /**
   * Set while a drag runs: the chat lane as it was when the drag began. Chat
   * holds still under a moving player and settles once, on release.
   */
  readonly heldChat?: ChatCanvasLane;
}

export interface ChatCanvasLane {
  readonly left: number;
  readonly width: number;
  readonly insetStart: number;
  readonly insetEnd: number;
}

const GAP = 12;
// Minimum space between chat and the workspace card. Chat stays centered while
// the card fits beside it with this much room.
export const DETAILS_CARD_CLEARANCE = 32;

/** Pure geometry shared by the conversation, composer, workspace card, and floating preview. */
export function resolveChatCanvasLayout({
  container,
  preview,
  padding = 20,
  maxChatWidth = 768,
  minChatWidth = 640,
  composerHeight = 0,
  detailsCard = null,
}: {
  container: PreviewMiniPlayerSize;
  preview: ChatCanvasPreview | null;
  padding?: number;
  maxChatWidth?: number;
  minChatWidth?: number;
  composerHeight?: number;
  detailsCard?: PreviewMiniPlayerObstacles["detailsCard"];
}): {
  chat: ChatCanvasLane;
  frame: PreviewMiniPlayerFrame | null;
  overlapsChat: boolean;
  overlapsDetailsCard: boolean;
} {
  const centeredWidth = Math.max(0, Math.min(maxChatWidth, container.width - padding * 2));
  // A workspace card that does not fit beside the centered chat first moves
  // chat left, only as far as it needs. Chat narrows only after it reaches the
  // left padding.
  const laneRight = detailsCard
    ? detailsCard.left - DETAILS_CARD_CLEARANCE
    : container.width - padding;
  const normalWidth = Math.max(0, Math.min(centeredWidth, laneRight - padding));
  const normalLeft = Math.max(
    padding,
    Math.min((container.width - normalWidth) / 2, laneRight - normalWidth),
  );
  let chat: ChatCanvasLane = {
    left: normalLeft,
    width: normalWidth,
    insetStart: 0,
    insetEnd: Math.max(0, container.width - normalLeft * 2 - normalWidth),
  };
  let frame: PreviewMiniPlayerFrame | null = null;
  let overlapsChat = false;
  const heldChat = preview?.heldChat;
  if (preview && heldChat && container.width > 0 && container.height > 0) {
    // The player sits exactly where it will rest on release, so nothing jumps
    // when the pointer lifts; only chat waits for the drag to end.
    const { heldChat: _held, ...settledPreview } = preview;
    frame = resolveChatCanvasLayout({
      container,
      preview: settledPreview,
      padding,
      maxChatWidth,
      minChatWidth,
      composerHeight,
      detailsCard,
    }).frame;
    chat = heldChat;
    overlapsChat = Boolean(
      frame && frame.x < heldChat.left + heldChat.width && frame.x + frame.width > heldChat.left,
    );
  } else if (preview && container.width > 0 && container.height > 0) {
    frame = resolvePreviewMiniPlayerFrame({ ...preview, container });
    // A drag may put the player anywhere. Chat moves aside while a readable
    // lane fits to the player's left; past that the player floats over the
    // messages. Stopping drags at the lane pinned the player to the right
    // edge of any canvas too narrow to hold both.
    const minimumPreviewX = GAP;
    // New players start beside the composer, with the workspace card above them.
    if (preview.position === null) frame = { ...frame, y: container.height - frame.height - GAP };
    if (preview.lastInteraction === "resize" && composerHeight > 0) {
      // Lift the preview while chat uses its remaining shrink room, reaching
      // the composer's top before the preview enters the readable chat lane.
      const laneWidth = Math.min(normalWidth, minChatWidth);
      const transitionWidth = Math.max(GAP, normalWidth - laneWidth);
      const lift = Math.min(
        1,
        Math.max(0, (padding + normalWidth + GAP - frame.x) / transitionWidth),
      );
      if (lift > 0) {
        frame = resolvePreviewMiniPlayerFrame({
          width: frame.width,
          position: frame,
          source: preview.source,
          chrome: preview.chrome ?? 0,
          container: {
            ...container,
            height: Math.max(GAP * 2 + 1, container.height - composerHeight * lift),
          },
        });
      }
    }
    const preferredFrame = {
      ...frame,
      ...clampPreviewMiniPlayerPosition(frame, container, frame, undefined, minimumPreviewX),
    };
    // A resize keeps its anchored edge and consumes card height first. A drag
    // clears the full card whenever it can, so moving alone never folds it.
    const cardObstacle = preview.lastInteraction === "resize" ? null : detailsCard;
    frame = {
      ...frame,
      ...clampPreviewMiniPlayerPosition(
        frame,
        container,
        frame,
        { detailsCard: cardObstacle, composer: null },
        minimumPreviewX,
      ),
    };
    const chatBeside = (player: PreviewMiniPlayerFrame) => {
      const normalRight = normalLeft + normalWidth;
      if (player.x >= normalRight + GAP) return chat;
      // Parked in the left margin, the player leaves chat where it is.
      if (player.x + player.width <= normalLeft - GAP) return chat;
      const width = Math.min(maxChatWidth, player.x - GAP - padding);
      if (width < minChatWidth) return null;
      const left = Math.min(normalLeft, player.x - GAP - width);
      return {
        left,
        width,
        insetStart: 0,
        insetEnd: Math.max(0, container.width - left * 2 - width),
      };
    };
    let nextChat = chatBeside(frame);
    // Clearing the full card must also leave a readable chat. If only the
    // preferred position does, keep the resized player and let the card fold.
    if (!nextChat && detailsCard) {
      nextChat = chatBeside(preferredFrame);
      if (nextChat) frame = preferredFrame;
    }
    if (nextChat) chat = nextChat;
    else overlapsChat = true;
    if (overlapsChat && preview.lastInteraction === "resize") {
      const width = Math.min(normalWidth, minChatWidth);
      chat = {
        left: padding,
        width,
        insetStart: 0,
        insetEnd: Math.max(0, container.width - padding * 2 - width),
      };
    } else if (overlapsChat) {
      const obstacles = {
        detailsCard: cardObstacle,
        composer: { left: chat.left, right: chat.left + chat.width, height: composerHeight },
      };
      frame = resolvePreviewMiniPlayerFrame({ ...preview, container, obstacles });
      frame = {
        ...frame,
        ...clampPreviewMiniPlayerPosition(
          preview.position ?? { x: frame.x, y: container.height - frame.height - GAP },
          container,
          frame,
          obstacles,
          minimumPreviewX,
        ),
      };
      // If the full card and composer leave no slot, keep typing usable while
      // the card folds to the remaining height above this fallback frame.
      if (
        frame.x < obstacles.composer.right &&
        frame.x + frame.width > obstacles.composer.left &&
        frame.y + frame.height > container.height - composerHeight
      ) {
        frame = {
          ...frame,
          ...clampPreviewMiniPlayerPosition(
            frame,
            container,
            frame,
            { composer: obstacles.composer, detailsCard: null },
            minimumPreviewX,
          ),
        };
      }
    }
  }
  const overlapsDetailsCard = Boolean(
    frame &&
    detailsCard &&
    frame.x < detailsCard.right &&
    frame.x + frame.width > detailsCard.left &&
    frame.y < detailsCard.bottom,
  );
  return { chat, frame, overlapsChat, overlapsDetailsCard };
}
