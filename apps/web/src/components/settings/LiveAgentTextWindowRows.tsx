import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_TEXT_FONTS,
  LIVE_AGENT_TEXT_SIZE,
  parseConfigPatch,
  textWindowOf,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useState } from "react";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";

type Design = (typeof LIVE_AGENT_TEXT_FONTS)[number];
const INSTALLED = "installed";
type FontChoice = Design | typeof INSTALLED;

const FONT_LABELS: Record<FontChoice, string> = {
  system: "System",
  serif: "Serif",
  rounded: "Rounded",
  monospaced: "Monospaced",
  installed: "Installed font…",
};

const isDesign = (value: string): value is Design =>
  (LIVE_AGENT_TEXT_FONTS as readonly string[]).includes(value);

/**
 * The separate text window: shown or not, its font and size, and a reset that also puts the
 * window back where it started. Display only, so a running session goes on.
 */
export function LiveAgentTextWindowRows(props: {
  readonly config: LiveAgentConfig;
  readonly busy: boolean;
  readonly save: (patch: LiveAgentConfigPatch) => Promise<boolean>;
}) {
  const tx = useTx();
  const text = textWindowOf(props.config);
  const [picking, setPicking] = useState(false);
  const choice: FontChoice = picking || !isDesign(text.font) ? INSTALLED : text.font;
  const title = tx("Text window");
  return (
    <>
      <SettingsRow
        id="live-agent-text-window"
        title={title}
        description={tx(
          "Off by default. A separate window with {name}'s replies and your request, in your own font and size. Drag it anywhere and resize it from its corner. Hide it with its close button or from the Persi mark's menu.",
          { name: LIVE_AGENT_NAME },
        )}
        control={
          <Switch
            checked={text.visible}
            disabled={props.busy}
            aria-label={title}
            onCheckedChange={(textWindow) => void props.save({ textWindow })}
          />
        }
      />
      <SettingsRow
        id="live-agent-text-font"
        title={tx("Text window font")}
        description={tx("A system style, or the name of any font installed on this Mac.")}
        control={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Select
              value={choice}
              disabled={props.busy}
              onValueChange={(value) => {
                if (value === INSTALLED) {
                  setPicking(true);
                  return;
                }
                if (typeof value !== "string" || !isDesign(value)) return;
                setPicking(false);
                if (value !== text.font) void props.save({ textFont: value });
              }}
            >
              <SelectTrigger size="sm" className="w-44" aria-label={tx("Text window font")}>
                <SelectValue>{tx(FONT_LABELS[choice])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {[...LIVE_AGENT_TEXT_FONTS, INSTALLED].map((value) => (
                  <SelectItem key={value} value={value}>
                    {tx(FONT_LABELS[value as FontChoice])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {choice === INSTALLED ? (
              <FieldDraft
                key={text.font}
                label={tx("Font name")}
                saved={isDesign(text.font) ? "" : text.font}
                placeholder="Georgia"
                disabled={props.busy}
                valid={(value) => value !== "" && parseConfigPatch({ textFont: value }) !== null}
                onSave={(value) => props.save({ textFont: value })}
              />
            ) : null}
          </div>
        }
      />
      <SettingsRow
        id="live-agent-text-size"
        title={tx("Text window size")}
        description={tx(
          "Points, from {min} to {max}. Use a large size to read from across a room.",
          {
            min: String(LIVE_AGENT_TEXT_SIZE.min),
            max: String(LIVE_AGENT_TEXT_SIZE.max),
          },
        )}
        control={
          <FieldDraft
            key={String(text.size)}
            label={tx("Text window size")}
            saved={String(text.size)}
            narrow
            inputMode="numeric"
            disabled={props.busy}
            valid={(value) =>
              /^\d+$/.test(value) && parseConfigPatch({ textSize: Number(value) }) !== null
            }
            onSave={(value) => props.save({ textSize: Number(value) })}
          />
        }
      />
      <SettingsRow
        id="live-agent-text-reset"
        title={tx("Reset text window")}
        description={tx(
          "Puts the window back, centred low on the main display, with the system font at the default size.",
        )}
        control={
          <Button
            size="sm"
            variant="outline"
            disabled={props.busy}
            onClick={() => {
              setPicking(false);
              void props.save({
                textFont: "system",
                textSize: LIVE_AGENT_TEXT_SIZE.default,
                textReset: text.reset + 1,
              });
            }}
          >
            {tx("Reset")}
          </Button>
        }
      />
    </>
  );
}

/** Saves on blur or Return; a value the server refused goes back to the saved one. */
function FieldDraft(props: {
  readonly label: string;
  readonly saved: string;
  readonly placeholder?: string;
  /** A number field; otherwise wide enough for a font name. */
  readonly narrow?: boolean;
  readonly inputMode?: "numeric";
  readonly disabled: boolean;
  readonly valid: (value: string) => boolean;
  readonly onSave: (value: string) => Promise<boolean>;
}) {
  const tx = useTx();
  const [draft, setDraft] = useState(props.saved);
  const value = draft.trim();
  const invalid = value !== props.saved && value !== "" && !props.valid(value);
  const commit = () => {
    if (value === props.saved || value === "" || invalid) return;
    void props.onSave(value).then((saved) => {
      if (!saved) setDraft((current) => (current === draft ? props.saved : current));
    });
  };
  return (
    <Input
      aria-label={props.label}
      aria-invalid={invalid || undefined}
      title={invalid ? tx("That value is not valid.") : undefined}
      size="sm"
      className={props.narrow === true ? "w-20" : "w-44"}
      autoComplete="off"
      spellCheck={false}
      inputMode={props.inputMode}
      placeholder={props.placeholder}
      value={draft}
      disabled={props.disabled}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}
