/**
 * 1519 `actions`: the Keys bar while this device controls a machine that reads actions.
 * Dock, Mission Control, Apps, Spotlight and Desktop as buttons; the other system keys in a
 * menu; then the machine's open apps as icons, the front one marked. Each sends one named
 * action; what it does is the machine's own key or app, never a setting change.
 */
import type { ScreenShareAction } from "@specweave-studio/contracts";
import { ChevronDownIcon, KeyboardIcon } from "lucide-react";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import {
  SCREEN_VIEWER_KEY_BUTTONS,
  SCREEN_VIEWER_KEY_MENU,
  screenViewerActionNote,
  type ScreenViewerModel,
} from "./screenViewer.logic";

export function ScreenViewerActions({
  machine,
  model,
  onAction,
}: {
  machine: string;
  model: ScreenViewerModel;
  onAction: (action: ScreenShareAction) => void;
}) {
  const tx = useTx();
  const actions = model.actions;
  if (actions === undefined) return null;
  const note = screenViewerActionNote(model);
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-3 py-1 sm:px-4"
      data-screen-actions=""
    >
      {SCREEN_VIEWER_KEY_BUTTONS.map((button) => (
        <Button
          key={button.name}
          size="compact"
          variant="outline"
          onClick={() => onAction({ name: button.name })}
          data-screen-action={button.name}
        >
          {tx(button.label)}
        </Button>
      ))}
      <Menu>
        <MenuTrigger
          render={<Button size="compact" variant="ghost" />}
          aria-label={tx("Keys")}
          data-screen-keys-menu=""
        >
          <KeyboardIcon />
          {tx("Keys")}
          <ChevronDownIcon className="size-3 opacity-50" />
        </MenuTrigger>
        <MenuPopup align="start">
          {SCREEN_VIEWER_KEY_MENU.map((item) => (
            <MenuItem
              key={item.name}
              onClick={() => onAction({ name: item.name })}
              data-screen-action={item.name}
            >
              {tx(item.label)}
            </MenuItem>
          ))}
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
  );
}
