/**
 * 1519 `actions`: the Keys bar while this device controls a machine that reads actions.
 * Dock, Mission Control, Apps, Spotlight and Desktop as buttons; the other system keys in a
 * menu; then the machine's open apps as icons, the front one marked. Each sends one named
 * action; what it does is the machine's own key or app, never a setting change.
 *
 * 1519 `text`: the Keys menu also chooses how keys go (as keys, or as the characters this
 * device's layout types) and opens "Type text…"; both need a Mac that reads `text`. While typing
 * as keys, a line under the bar says when the same keys type other characters on the Mac.
 */
import { SCREEN_SHARE_FEATURES, type ScreenShareAction } from "@specweave-studio/contracts";
import { ChevronDownIcon, KeyboardIcon } from "lucide-react";
import { useRef, type RefObject } from "react";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuHint,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import {
  screenViewerActionNote,
  screenViewerKeyItems,
  type ScreenViewerModel,
} from "./screenViewer.logic";
import {
  screenViewerKeysMenuFocus,
  type ScreenViewerKeysMenuClose,
} from "./screenViewerShortcuts.logic";
import {
  screenViewerLayoutHint,
  screenViewerLayoutHintText,
  type ScreenViewerKeysMode,
} from "./screenViewerText.logic";

export function ScreenViewerActions({
  machine,
  model,
  onAction,
  keysMode = "keys",
  onKeysMode,
  ownLayout = null,
  onTypeText,
  pictureRef,
}: {
  machine: string;
  model: ScreenViewerModel;
  onAction: (action: ScreenShareAction) => void;
  /** 1519 `text`: how keys go now, and the choice; absent where it cannot be chosen. */
  keysMode?: ScreenViewerKeysMode;
  onKeysMode?: (mode: ScreenViewerKeysMode) => void;
  /** What this device's layout types on the sampled keys; null when it cannot be read. */
  ownLayout?: ReadonlyArray<string> | null;
  /** Opens "Type text…"; absent where it is not offered. */
  onTypeText?: () => void;
  /** 1975: the picture, which gets the keyboard back when the Keys menu closes on an action. */
  pictureRef?: RefObject<HTMLElement | null>;
}) {
  const tx = useTx();
  // Where the keyboard goes when the Keys menu closes: a named action gives it to the picture,
  // "Type text…" leaves it with the box it opened, anything else is an ordinary close.
  const menuClose = useRef<ScreenViewerKeysMenuClose>("plain");
  const menuEscape = useRef(false);
  const actions = model.actions;
  if (actions === undefined) return null;
  const note = screenViewerActionNote(model);
  const phase = model.phase;
  // 1519 `text`: only while the helper running on the machine posts text (an older one: keys).
  const text =
    phase.kind === "live" &&
    phase.features.includes(SCREEN_SHARE_FEATURES.text) &&
    model.control.text === true;
  const mode = text ? keysMode : "keys";
  const items = screenViewerKeyItems(model);
  const hint = text
    ? screenViewerLayoutHint({
        source: model.control.inputSource,
        own: ownLayout,
        mode,
      })
    : null;
  return (
    <>
      <div
        className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-3 py-1 sm:px-4"
        data-screen-actions=""
      >
        {items.buttons.map((button) => (
          <Button
            key={button.name}
            size="compact"
            variant="outline"
            // The picture keeps focus through the click, so the Mac shortcut capture stays armed.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onAction({ name: button.name })}
            data-screen-action={button.name}
          >
            {tx(button.label)}
          </Button>
        ))}
        <Menu
          onOpenChange={(open, details) => {
            // A menu opened again before the last close finished starts as an ordinary one.
            if (open) menuClose.current = "plain";
            menuEscape.current = !open && details.reason === "escape-key";
          }}
          onOpenChangeComplete={(open) => {
            if (open) return;
            // Once the menu is gone: its closing leaves the keyboard on nothing, or on its button.
            const after = screenViewerKeysMenuFocus(menuClose.current, menuEscape.current);
            menuClose.current = "plain";
            if (after === "picture") pictureRef?.current?.focus({ preventScroll: true });
          }}
        >
          <MenuTrigger
            render={<Button size="compact" variant="ghost" />}
            aria-label={tx("Keys")}
            data-screen-keys-menu=""
          >
            <KeyboardIcon />
            {tx("Keys")}
            <ChevronDownIcon className="size-3 opacity-50" />
          </MenuTrigger>
          <MenuPopup
            align="start"
            // Its own button only after Escape; the picture is focused once the menu is gone.
            finalFocus={() =>
              screenViewerKeysMenuFocus(menuClose.current, menuEscape.current) === "trigger"
            }
          >
            {items.menu.map((item) => (
              <MenuItem
                key={item.name}
                onClick={() => {
                  menuClose.current = "action";
                  onAction({ name: item.name });
                }}
                data-screen-action={item.name}
              >
                {tx(item.label)}
              </MenuItem>
            ))}
            {onKeysMode !== undefined || onTypeText !== undefined ? (
              <>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>{tx("Keys go")}</MenuGroupLabel>
                  {onKeysMode !== undefined ? (
                    <MenuRadioGroup
                      value={mode}
                      onValueChange={(value) => onKeysMode(value as ScreenViewerKeysMode)}
                    >
                      <MenuRadioItem value="keys" closeOnClick data-screen-keys-mode="keys">
                        {tx("As keys, with {machine}'s layout", { machine })}
                      </MenuRadioItem>
                      <MenuRadioItem
                        value="characters"
                        closeOnClick
                        disabled={!text}
                        data-screen-keys-mode="characters"
                      >
                        {tx("As characters, with this device's layout")}
                      </MenuRadioItem>
                    </MenuRadioGroup>
                  ) : null}
                  {onTypeText !== undefined ? (
                    <MenuItem
                      disabled={!text}
                      onClick={() => {
                        menuClose.current = "type_text";
                        onTypeText();
                      }}
                      data-screen-type-text-item=""
                    >
                      {tx("Type text…")}
                    </MenuItem>
                  ) : null}
                  {!text ? (
                    <MenuHint data-screen-text-unavailable="">
                      {tx("Update Persi on {machine} to type characters and text.", {
                        machine,
                      })}
                    </MenuHint>
                  ) : null}
                </MenuGroup>
              </>
            ) : null}
          </MenuPopup>
        </Menu>
        {actions.apps.length > 0 ? <span className="mx-1 h-5 w-px bg-border" aria-hidden /> : null}
        <div
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
          role="toolbar"
          aria-label={tx("Apps open on {machine}", { machine })}
          data-screen-apps=""
        >
          {actions.apps.map((app) => {
            const icon = actions.icons[app.bundleId];
            return (
              <button
                key={app.bundleId}
                type="button"
                title={app.name}
                aria-label={app.name}
                aria-current={app.active ? "true" : undefined}
                className="relative flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onAction({ name: "activate", bundleId: app.bundleId })}
                data-screen-app={app.bundleId}
              >
                {icon === undefined ? (
                  <span className="text-xs font-medium">{app.name.slice(0, 2)}</span>
                ) : (
                  <img
                    src={`data:image/png;base64,${icon}`}
                    alt=""
                    className={app.hidden ? "size-6 opacity-50" : "size-6"}
                    draggable={false}
                  />
                )}
                {app.active ? (
                  <span
                    className="absolute bottom-0 left-1/2 size-1 -translate-x-1/2 rounded-full bg-foreground"
                    aria-hidden
                  />
                ) : null}
              </button>
            );
          })}
        </div>
        {note !== null ? (
          <span className="text-xs text-muted-foreground" role="status" data-screen-action-note="">
            {tx(note, { machine })}
          </span>
        ) : null}
      </div>
      {hint !== null ? (
        <p
          className="flex shrink-0 flex-wrap items-center gap-x-2 border-b border-border px-3 py-1 text-xs text-muted-foreground sm:px-4"
          role="status"
          data-screen-layout-hint={hint.kind}
        >
          <span>{screenViewerLayoutHintText(hint, machine, tx)}</span>
          {hint.kind === "differs" && onKeysMode !== undefined ? (
            <Button
              size="compact"
              variant="outline"
              onClick={() => onKeysMode("characters")}
              data-screen-switch-characters=""
            >
              {tx("Switch to characters")}
            </Button>
          ) : null}
        </p>
      ) : null}
    </>
  );
}
