/**
 * Another machine's screen, in this window (1490). View only, unless the
 * machine offers control and this device asked for it and was allowed (1519):
 * then the pointer, wheel and keys over the picture reach that machine.
 *
 * `ScreenViewerView` takes plain props. `ViewScreenButton.tsx` adds the
 * session and the overlay.
 */
import type {
  ScreenShareAction,
  ScreenShareFrameHeader,
  ScreenSharePicture,
} from "@specweave-studio/contracts";
import {
  ActivityIcon,
  ChevronDownIcon,
  MonitorIcon,
  MonitorOffIcon,
  MousePointerClickIcon,
  ShieldAlertIcon,
} from "lucide-react";
import { type FormEvent, type RefObject, useState } from "react";

import { useTx } from "../../i18n";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { ScreenViewerActions } from "./ScreenViewerActions";
import { ScreenViewerLockPanel } from "./ScreenViewerLockPanel";
import {
  screenViewerLockHint,
  screenViewerLockInputReady,
  screenViewerOffersLeaveUnlocked,
  screenViewerRelockWords,
} from "./screenViewerLock.logic";
import { ScreenViewerTypeText } from "./ScreenViewerTypeText";
import type { ScreenViewerKeysMode, TypeTextLink } from "./screenViewerText.logic";
import {
  screenViewerShortcutChipCase,
  screenViewerShortcutChipToggles,
  screenViewerShortcutChipWords,
} from "./screenViewerShortcuts.logic";
import {
  screenShareCodeDigits,
  screenViewerCanRequestControl,
  screenViewerTextReady,
  screenViewerControlBlockWords,
  screenViewerControlListName,
  screenViewerShowsControl,
  screenViewerCanRetry,
  screenViewerControlWords,
  screenViewerEndWords,
  screenViewerPhaseWords,
  screenViewerTimeLeft,
  type ScreenViewerModel,
} from "./screenViewer.logic";

/** Puts one frame on the canvas, with the machine's pointer where the frame says it is; false when nothing was drawn. */
export async function paintScreenFrame(
  canvas: HTMLCanvasElement | null,
  header: ScreenShareFrameHeader,
  jpeg: Uint8Array,
): Promise<boolean> {
  if (canvas === null) return false;
  const bitmap = await createImageBitmap(
    new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }),
  );
  if (canvas.width !== header.width) canvas.width = header.width;
  if (canvas.height !== header.height) canvas.height = header.height;
  const context = canvas.getContext("2d");
  if (context === null) {
    bitmap.close();
    return false;
  }
  context.drawImage(bitmap, 0, 0, header.width, header.height);
  bitmap.close();
  paintScreenPointer(canvas, header.pointer);
  return true;
}

/** The pointer is a picture of where it is, not a pointer: it clicks nothing. */
export function paintScreenPointer(
  canvas: HTMLCanvasElement,
  pointer: ScreenShareFrameHeader["pointer"],
): void {
  const context = canvas.getContext("2d");
  if (context === null || pointer === undefined) return;
  const radius = Math.max(6, Math.round(canvas.width / 240));
  context.beginPath();
  context.arc(pointer.x, pointer.y, radius, 0, Math.PI * 2);
  context.fillStyle = "rgba(20, 20, 20, 0.85)";
  context.fill();
  context.lineWidth = Math.max(2, radius / 3);
  context.strokeStyle = "#ffffff";
  context.stroke();
}

export function clearScreenFrame(canvas: HTMLCanvasElement | null): void {
  canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
}

function CodeForm({
  triesHere,
  wrong,
  sent,
  onTypedCode,
}: {
  triesHere: number;
  wrong: boolean;
  sent: boolean;
  onTypedCode: (code: string) => void;
}) {
  const tx = useTx();
  const [code, setCode] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (code.length !== 6 || sent) return;
    onTypedCode(code);
    setCode("");
  };
  return (
    <form className="mt-4 space-y-2" onSubmit={submit} data-screen-code-form="">
      <label className="block text-sm font-medium" htmlFor="screen-share-code">
        {tx("Code on that machine's screen")}
      </label>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Input
          id="screen-share-code"
          className="w-36"
          font="mono"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          placeholder="000000"
          aria-invalid={wrong ? true : undefined}
          aria-describedby={wrong ? "screen-share-code-error" : undefined}
          disabled={sent}
          value={code}
          onChange={(event) => setCode(screenShareCodeDigits(event.target.value))}
        />
        <Button type="submit" disabled={code.length !== 6 || sent}>
          {tx("Continue")}
        </Button>
      </div>
      {wrong ? (
        <p
          id="screen-share-code-error"
          role="alert"
          className="text-sm text-destructive-foreground"
        >
          {tx(
            triesHere === 1
              ? "That is not the code. 1 try left."
              : "That is not the code. {tries} tries left.",
            { tries: triesHere },
          )}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {tx("The code is shown only on that machine. Nothing is shown here until it matches.")}
        </p>
      )}
    </form>
  );
}

export interface ScreenViewerViewProps {
  /** The viewed machine's name. */
  machine: string;
  model: ScreenViewerModel;
  /** Epoch milliseconds, for the time left. */
  now: number;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  /** The area the picture is fitted into; its size is sent to the machine (1519). */
  areaRef?: RefObject<HTMLDivElement | null>;
  /** While controlling: keys go to the machine because the picture area has focus. */
  keyboardHere?: boolean;
  macShortcuts?:
    | {
        captured: boolean;
        needsAccess: boolean;
        send: boolean;
        toggle: () => void;
        /** 1519: keys go as characters, so the capture is off and the switch says why. */
        asCharacters?: boolean;
      }
    | undefined;
  /** While controlling: a key the machine cannot take was just pressed. */
  unsentKey?: boolean;
  /** Control was given, and this window's menu shortcuts are not yet aside: no input goes yet. */
  controlStarting?: boolean;
  /** Control is on, but this window's menu shortcuts could not be set aside: they act here. */
  shortcutsHere?: boolean;
  picture?: ScreenSharePicture;
  onPicture?: (picture: ScreenSharePicture) => void;
  /** Frames per second, size and delay, when the person asked to see them; null otherwise. */
  statsLine?: string | null;
  onToggleStats?: () => void;
  /** 1519: ask the machine for control, and go back to viewing. Absent where control is not offered. */
  onRequestControl?: () => void;
  onStopControl?: () => void;
  /** 1519 `actions`: a Keys bar button, menu item or app was clicked. */
  onAction?: (action: ScreenShareAction) => void;
  /** 1519 `text`: how keys go, and the choice. */
  keysMode?: ScreenViewerKeysMode;
  onKeysMode?: (mode: ScreenViewerKeysMode) => void;
  /** What this device's layout types on the sampled keys; null when it cannot be read. */
  ownLayout?: ReadonlyArray<string> | null;
  /** 1519 `text`: the session "Type text…" sends through; absent where it is not offered. */
  typeText?: TypeTextLink;
  typeTextOpen?: boolean;
  /** "Type text…" opened or closed: the window's own shortcuts come back while it is open. */
  onTypeTextOpen?: (open: boolean) => void;
  onTypedCode: (code: string) => void;
  onChooseDisplay: (displayId: string) => void;
  /** Ends the view; the surface stays to say so. */
  onEnd: (leaveUnlocked?: boolean) => void;
  onUnlock?: (record: Uint8Array) => void;
  onClose: () => void;
  onRetry: () => void;
  /** Forgets the key saved for this machine, then views again. */
  onForgetKey: () => void;
}

export function ScreenViewerView({
  machine,
  model,
  now,
  canvasRef,
  areaRef,
  keyboardHere = false,
  macShortcuts,
  unsentKey = false,
  controlStarting = false,
  shortcutsHere = false,
  picture,
  onPicture,
  statsLine,
  onToggleStats,
  onRequestControl,
  onStopControl,
  onAction,
  keysMode,
  onKeysMode,
  ownLayout,
  typeText,
  typeTextOpen = false,
  onTypeTextOpen,
  onTypedCode,
  onChooseDisplay,
  onEnd,
  onUnlock,
  onClose,
  onRetry,
  onForgetKey,
}: ScreenViewerViewProps) {
  const tx = useTx();
  // A view without a submit handler can still show the ordinary locked notice.
  const phase =
    model.phase.kind === "live" && model.phase.lockScreen && !onUnlock
      ? { ...model.phase, locked: true, lockScreen: null }
      : model.phase;
  const live = phase.kind === "live";
  const atLock = live && phase.lockScreen !== null;
  const showPicture =
    live && !phase.locked && model.hasPicture && (!atLock || phase.lockScreen.picture);
  const locked = live && (phase.locked || atLock);
  const words = screenViewerPhaseWords(phase);
  const lockHint = screenViewerLockHint(model);
  const relockWarning = screenViewerRelockWords(model);
  const end = phase.kind === "ended" ? phase.end : null;
  const endWords = end === null ? null : screenViewerEndWords(end);
  const warning =
    end?.kind === "machine_key_changed" ||
    end?.kind === "wrong_machine" ||
    end?.kind === "code_mismatch";
  const control = model.control;
  const controlling = live && control.mode === "controlling";
  // What the machine says comes first; otherwise where the keys go now.
  const blockWords = screenViewerControlBlockWords(model);
  const permission = screenViewerControlListName(model);
  const controlWords =
    !live || (atLock && (control.mode !== "viewing" || (!blockWords && !control.reason)))
      ? null
      : (blockWords ??
        screenViewerControlWords(control) ??
        (!controlling
          ? null
          : controlStarting
            ? "Starting control of {machine}…"
            : unsentKey && keyboardHere
              ? "That key cannot be sent to {machine}."
              : keyboardHere && shortcutsHere
                ? "Keys go to {machine}, but Cmd+Q and Cmd+W still act on this window. Control+Option+Escape gives the keys back."
                : keyboardHere
                  ? "Keys go to {machine}. Control+Option+Escape gives them back to this window."
                  : "Click the screen to type on {machine}."));

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-screen-viewer={phase.kind}>
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-1.5 sm:px-4">
        <MonitorIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 truncate text-sm font-semibold">
          {tx("Screen of {machine}", { machine })}
        </h2>
        {live ? (
          <Badge
            variant={locked || controlling ? "warning" : "success"}
            size="sm"
            data-screen-status={controlling ? "controlling" : "viewing"}
          >
            {locked
              ? tx("Locked")
              : controlling && controlStarting
                ? tx("Starting control…")
                : controlling
                  ? tx("Live, you are controlling")
                  : tx("Live, view only")}
          </Badge>
        ) : null}
        {live ? (
          <span className="text-xs text-muted-foreground tabular-nums" data-screen-time-left="">
            {tx("Ends in {time}", { time: screenViewerTimeLeft(phase.endsAt, now) })}
          </span>
        ) : null}
        <span className="flex-1" />
        {live &&
        onRequestControl !== undefined &&
        screenViewerShowsControl(model) &&
        !(atLock && control.mode === "viewing") ? (
          controlling || control.mode === "asking" || control.mode === "requesting" ? (
            <Button
              size="compact"
              variant="secondary"
              onClick={onStopControl}
              data-screen-stop-control=""
            >
              {controlling ? tx("Stop control") : tx("Cancel request")}
            </Button>
          ) : (
            <Button
              size="compact"
              variant="outline"
              disabled={!screenViewerCanRequestControl(model)}
              onClick={onRequestControl}
              title={blockWords === null ? undefined : tx(blockWords, { machine, permission })}
              data-screen-request-control=""
              data-screen-control-blocked={live ? (phase.controlBlocked ?? undefined) : undefined}
            >
              <MousePointerClickIcon />
              {tx("Request control")}
            </Button>
          )
        ) : null}
        {live && onPicture !== undefined && phase.features.includes("viewport") ? (
          <Button
            size="compact"
            variant={picture === "low" ? "secondary" : "outline"}
            aria-pressed={picture === "low"}
            onClick={() => onPicture(picture === "low" ? "auto" : "low")}
            data-screen-low-bandwidth=""
          >
            {tx("Low bandwidth")}
          </Button>
        ) : null}
        {live && onToggleStats !== undefined ? (
          <Button
            size="compact"
            variant={statsLine == null ? "ghost" : "secondary"}
            aria-pressed={statsLine != null}
            aria-label={tx("Picture details")}
            onClick={onToggleStats}
            data-screen-stats-toggle=""
          >
            <ActivityIcon />
          </Button>
        ) : null}
        {live && phase.displays.length > 1 ? (
          <div
            role="radiogroup"
            aria-label={tx("Display")}
            className="flex flex-wrap items-center gap-1"
            data-screen-displays=""
          >
            {phase.displays.map((display) => (
              <Button
                key={display.id}
                role="radio"
                aria-checked={display.id === phase.displayId}
                size="compact"
                variant={display.id === phase.displayId ? "secondary" : "outline"}
                onClick={() => onChooseDisplay(display.id)}
              >
                {display.label}
              </Button>
            ))}
          </div>
        ) : null}
        {screenViewerOffersLeaveUnlocked(model) ? (
          <Menu>
            <MenuTrigger render={<Button size="compact" variant="destructive-outline" />}>
              {tx("End")} <ChevronDownIcon className="size-3" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => onEnd()}>
                {tx("End (locks {machine} again)", { machine })}
              </MenuItem>
              <MenuItem onClick={() => onEnd(true)}>{tx("End and leave unlocked")}</MenuItem>
            </MenuPopup>
          </Menu>
        ) : end === null ? (
          <Button size="compact" variant="destructive-outline" onClick={() => onEnd()}>
            {live ? tx("End") : tx("Cancel")}
          </Button>
        ) : (
          <Button size="compact" variant="outline" onClick={onClose}>
            {tx("Close")}
          </Button>
        )}
      </header>

      {relockWarning ? (
        <p className="border-b border-border px-4 py-2 text-sm text-error-foreground" role="alert">
          {tx(relockWarning, { machine })}
        </p>
      ) : null}
      {controlling && !locked && macShortcuts ? (
        <button
          type="button"
          className="self-start rounded border px-2 py-1 text-xs"
          aria-pressed={macShortcuts.send}
          disabled={macShortcuts.asCharacters === true}
          data-screen-mac-shortcuts={screenViewerShortcutChipCase({
            asCharacters: macShortcuts.asCharacters === true,
            captured: macShortcuts.captured,
            keyboardHere,
            send: macShortcuts.send,
            needsAccess: macShortcuts.needsAccess,
          })}
          aria-description={tx("Toggle Mac shortcut capture")}
          onClick={() => {
            if (
              screenViewerShortcutChipToggles({
                asCharacters: macShortcuts.asCharacters === true,
                captured: macShortcuts.captured,
                keyboardHere,
                send: macShortcuts.send,
                needsAccess: macShortcuts.needsAccess,
              })
            )
              macShortcuts.toggle();
            areaRef?.current?.focus();
          }}
        >
          {tx(
            screenViewerShortcutChipWords({
              asCharacters: macShortcuts.asCharacters === true,
              captured: macShortcuts.captured,
              keyboardHere,
              send: macShortcuts.send,
              needsAccess: macShortcuts.needsAccess,
            }),
            { machine },
          )}
        </button>
      ) : null}
      {controlling &&
      !locked &&
      macShortcuts?.needsAccess &&
      window.desktopBridge?.requestComputerUsePermission ? (
        <button
          type="button"
          className="self-start px-2 py-1 text-xs underline"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() =>
            void window.desktopBridge
              ?.requestComputerUsePermission?.("accessibility")
              .catch(() => {})
          }
        >
          {tx("Allow Persi in Accessibility to send Mac shortcuts")}
        </button>
      ) : null}
      {controlling && !locked && onAction !== undefined ? (
        <ScreenViewerActions
          machine={machine}
          model={model}
          onAction={(action) => {
            onAction(action);
            // 1975: the picture keeps the keyboard, so the Mac shortcut capture stays armed.
            areaRef?.current?.focus({ preventScroll: true });
          }}
          {...(areaRef === undefined ? {} : { pictureRef: areaRef })}
          {...(keysMode === undefined ? {} : { keysMode })}
          {...(onKeysMode === undefined ? {} : { onKeysMode })}
          {...(ownLayout === undefined ? {} : { ownLayout })}
          {...(typeText && onTypeTextOpen ? { onTypeText: () => onTypeTextOpen(true) } : {})}
        />
      ) : null}
      {typeText && onTypeTextOpen && !locked ? (
        <ScreenViewerTypeText
          machine={machine}
          open={typeTextOpen}
          onOpenChange={onTypeTextOpen}
          ready={screenViewerTextReady(model) && control.blocked !== "locked"}
          link={typeText}
        />
      ) : null}
      {controlWords !== null ? (
        <p
          className="shrink-0 border-b border-border px-3 py-1 text-xs text-muted-foreground sm:px-4"
          role="status"
          aria-live="polite"
          data-screen-control-note=""
        >
          {tx(controlWords, { machine, permission, holder: control.holder ?? "" })}
        </p>
      ) : null}
      {statsLine != null ? (
        <p
          className="shrink-0 border-b border-border px-3 py-1 font-mono text-xs text-muted-foreground tabular-nums sm:px-4"
          data-screen-stats=""
        >
          {statsLine === "" ? tx("Waiting for the next picture…") : statsLine}
        </p>
      ) : null}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {atLock && onUnlock ? (
          <ScreenViewerLockPanel
            key={screenViewerLockInputReady(model) ? "form" : "status"}
            machine={machine}
            model={model}
            now={now}
            onUnlock={onUnlock}
            onRequestControl={onRequestControl}
            onSendKeys={() => areaRef?.current?.focus({ preventScroll: true })}
            keyboardHere={keyboardHere}
          />
        ) : null}
        <div
          ref={areaRef}
          tabIndex={controlling && (!atLock || screenViewerLockInputReady(model)) ? 0 : undefined}
          aria-label={controlling ? tx("Controlling {machine}", { machine }) : undefined}
          data-screen-controlling={controlling ? "" : undefined}
          className={
            controlling && keyboardHere
              ? "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted outline-none ring-2 ring-warning ring-inset"
              : "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted"
          }
        >
          <canvas
            ref={canvasRef}
            className={
              showPicture
                ? "block max-h-full max-w-full object-contain"
                : "pointer-events-none hidden"
            }
            aria-label={tx("Screen of {machine}", { machine })}
            data-screen-picture=""
          />
          {showPicture || atLock ? null : (
            <div
              className="mx-4 w-full max-w-md rounded-xl border border-border bg-popover p-5 text-center text-popover-foreground shadow-lg"
              role="status"
              aria-live="polite"
              data-screen-message=""
            >
              {endWords && end ? (
                <>
                  {warning ? (
                    <ShieldAlertIcon
                      className="mx-auto mb-2 size-5 text-warning-foreground"
                      aria-hidden
                    />
                  ) : null}
                  <h3 className="text-sm font-semibold">{tx(endWords.title, { machine })}</h3>
                  <p className="mt-1.5 text-sm text-muted-foreground">
                    {tx(endWords.detail, { machine })}
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {end.kind === "machine_key_changed" ? (
                      <Button variant="outline" onClick={onForgetKey}>
                        {tx("Forget saved key and view again")}
                      </Button>
                    ) : null}
                    {screenViewerCanRetry(end) ? (
                      <Button onClick={onRetry}>{tx("View again")}</Button>
                    ) : null}
                    <Button variant="outline" onClick={onClose}>
                      {tx("Close")}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  {live && phase.locked ? (
                    <MonitorOffIcon
                      className="mx-auto mb-2 size-5 text-muted-foreground"
                      aria-hidden
                    />
                  ) : phase.kind === "needs_code" && !phase.sent ? null : (
                    <Spinner className="mx-auto mb-2 size-4" />
                  )}
                  <p className="text-sm">
                    {tx(words === "" ? "Waiting for the first picture from {machine}…" : words, {
                      machine,
                    })}
                  </p>
                  {lockHint ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {tx(lockHint, { machine })}
                    </p>
                  ) : null}
                  {phase.kind === "needs_code" ? (
                    <CodeForm
                      triesHere={phase.triesHere}
                      wrong={phase.wrong}
                      sent={phase.sent}
                      onTypedCode={onTypedCode}
                    />
                  ) : null}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
