import {
  APPEARANCE_SETTINGS_PATH,
  formatFontChangeConfirmation,
  formatFontHowToReply,
  formatWindowContextReply,
  formatZoomHowToReply,
  type JarvisAssistantIntent,
  type JarvisFontDirection,
  type JarvisFontTransition,
} from "@specweave-studio/shared/liveAgent/jarvisAssistant";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_PLAN_TIER_TEXT,
  planFastestModel,
  planTierRuns,
  planModelLeftOut,
  type LiveAgentPlanChoice,
  type LiveAgentPlanTier,
} from "@specweave-studio/shared/liveAgent/planStatus";
import type { LiveAgentGrant } from "@specweave-studio/shared/liveAgent/protocol";
import { planStatusOf } from "./turnFailureText.ts";

type Intent =
  | "identity"
  | "settings"
  | "inspect"
  | "speech"
  | "unsupported"
  | "fastest"
  | LiveAgentPlanTier;

// Whole final utterances only. Keep questions, quoted commands and compound requests out of writes.
export function jarvisIntent(text: string): Intent | null {
  if (/[\r\n]/.test(text)) return null;
  const words = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^(?:hey )?(?:persi )?jarvis[, ]+/, "")
    .replace(/^please /, "")
    .replace(/[.!]+$/, "")
    .replace(/,? please$/, "");
  if (/^(?:who are you|what(?: is|'s|’s) your name|are you (?:persi )?jarvis)\??$/.test(words))
    return "identity";
  if (
    /^(?:open|show)(?: me)? (?:your|(?:persi )?jarvis(?:'s|’s)?) (?:settings|preferences)(?: in persi)?$/.test(
      words,
    )
  )
    return "settings";
  if (
    /^(?:(?:talk|speak) (?:faster|slower)|(?:set|change) (?:your )?(?:speech|voice) (?:rate|speed) to [a-z0-9.]+)$/.test(
      words,
    )
  )
    return "speech";
  if (
    /^(?:use|switch to|set (?:your |the )?model to) (?:the )?fastest(?: available)? model$/.test(
      words,
    )
  )
    return "fastest";
  // A bare speed cue applies to the current task only. A saved speed needs an explicit selection.
  const tier =
    /^(?:(?:set|change) (?:your |the )?(?:model |plan )speed to|use|switch to) (standard|faster|ultrafast)$/.exec(
      words,
    );
  if (tier) return tier[1] as LiveAgentPlanTier;
  if (
    /^(?:(?:what|which) (?:model|speed) are you (?:using|on)|what(?: is|'s|’s) your (?:model|speed|model speed|plan speed)|(?:show|tell) me your (?:model|speed)|(?:can|could|would) you use (?:the )?fastest model)\??$/.test(
      words,
    )
  )
    return "inspect";
  if (
    /^(?:use (?:the )?(?:fastest model|gpt-[\w.-]+)|(?:switch|change|set) (?:your (?:model|speed)|(?:your |the )?(?:plan|model) speed) to [\w.-]+)\??$/.test(
      words,
    )
  )
    return "unsupported";
  return null;
}

export interface PreferenceAccess {
  planStatus?(recheck: boolean): Promise<unknown>;
  planChoose?(choice: LiveAgentPlanChoice): Promise<unknown>;
}

export async function answerJarvis(
  intent: Intent,
  grant: LiveAgentGrant,
  access: PreferenceAccess,
  allowed: () => Promise<boolean>,
  open?: () => Promise<void>,
): Promise<{ text: string; changedModel?: boolean; failed?: boolean }> {
  const fail = (text: string) => ({ text, failed: true });
  if (intent === "identity") return { text: `I'm ${LIVE_AGENT_NAME}.` };
  if (intent === "speech")
    return fail("I can't change my speaking rate. Model speed only changes how quickly I plan.");
  if (intent === "unsupported")
    return fail("I don't recognize that setting. Check Settings > Persi Jarvis.");
  if (intent === "settings") {
    if (!open || !(await allowed())) return fail("I couldn't open Settings > Persi Jarvis.");
    await open();
    return { text: "Opening Settings > Persi Jarvis." };
  }
  if (grant.provider !== "codex-plan") {
    const text = `I'm using ${grant.model}. Plan speed and fastest model selection aren't available on this route.`;
    return intent === "inspect" ? { text } : fail(text);
  }
  if (intent !== "inspect" && !(await allowed()))
    return fail("I can't change preferences in this mode.");
  const current = planStatusOf(await access.planStatus?.(intent !== "inspect"));
  if (!current || current.state !== "ready" || current.model !== grant.model)
    return fail("I couldn't verify the available models. Check Settings > Persi Jarvis.");
  const models = current.models.filter((m) => !planModelLeftOut(m.id));
  const fastest = planFastestModel(models.map((m) => m.id));
  const model = intent === "fastest" ? fastest : current.model;
  const target = models.find((m) => m.id === model);
  if (!target) return fail("I couldn't verify the requested model. I left your settings alone.");
  const tier = intent === "fastest" || intent === "inspect" ? current.tier : intent;
  if (intent !== "fastest" && intent !== "inspect" && planTierRuns(tier, target) !== tier)
    return fail(
      `${target.label} doesn't offer ${LIVE_AGENT_PLAN_TIER_TEXT[tier].label}. I left your settings alone.`,
    );
  const changedModel = target.id !== current.model;
  let saved = current;
  if (changedModel || tier !== current.tier) {
    if (!access.planChoose || !(await allowed())) return fail("I couldn't change that setting.");
    // This is the same PUT as the settings panel. Its result is the server's fresh
    // plan status, including any step-down. Never change a tier to choose a model.
    const result = planStatusOf(
      await access.planChoose(changedModel ? { model: target.id } : { tier }),
    );
    if (!result || result.state !== "ready" || result.model !== target.id || result.tier !== tier)
      return fail("I couldn't confirm that change. Check Settings > Persi Jarvis.");
    saved = result;
  }
  const actual = saved.models.find((m) => m.id === saved.model);
  if (!actual) return fail("I couldn't verify the effective speed. Check Settings > Persi Jarvis.");
  const speed = LIVE_AGENT_PLAN_TIER_TEXT[planTierRuns(saved.tier, actual)].label;
  return {
    text: `${actual.label} at ${speed}.${changedModel ? " Agree again in Settings > Persi Jarvis before restarting." : ""}`,
    changedModel,
  };
}

export interface PersiAppWindowContext {
  readonly windowTitle?: string | null;
  readonly focused?: boolean;
  readonly fontSizeInterface?: number | null;
}

export interface PersiAppControl {
  readonly projectRequest?: (
    text: string,
    signal: AbortSignal,
    authorize: (project: string) => Promise<boolean>,
    id: string,
  ) => Promise<string>;
  readonly appVersion?: string;
  readonly readWindowContext?: () => Promise<PersiAppWindowContext>;
  readonly setFontSizeInterface?: (
    intent:
      | { readonly kind: "font_change"; readonly action: JarvisFontDirection }
      | { readonly kind: "font_set"; readonly size: number },
  ) => Promise<{
    readonly transition: JarvisFontTransition;
    readonly effectiveSize?: number | null;
  }>;
  readonly zoomWindow?: (
    direction: "in" | "out" | "reset",
  ) => Promise<{ readonly zoomLevel: number; readonly zoomPercent: number } | null>;
  readonly openAppearanceSettings?: () => Promise<void>;
}

function providerDisplayLabel(provider: LiveAgentGrant["provider"]): string {
  switch (provider) {
    case "codex-plan":
      return "ChatGPT plan";
    case "openai":
      return "OpenAI";
    case "anthropic":
      return "Anthropic";
    case "openai-compatible":
      return "compatible server";
  }
}

export async function answerJarvisAssistant(input: {
  readonly intent: JarvisAssistantIntent;
  readonly grant: LiveAgentGrant;
  readonly appControl?: PersiAppControl;
  readonly openSettings?: () => Promise<void>;
  readonly canNavigate: () => Promise<boolean>;
  readonly canMutate: () => Promise<boolean>;
  readonly barePersiContext: boolean;
  readonly readFrontApp?: () => Promise<string | null>;
}): Promise<{
  readonly text: string;
  readonly failed?: boolean;
  readonly rememberedFontTopic?: boolean;
}> {
  const { intent, grant, appControl, openSettings, canNavigate, canMutate } = input;
  const fail = (text: string) => ({ text, failed: true });

  if (intent.kind === "window_info") {
    const ctx = await appControl?.readWindowContext?.().catch(() => null);
    const persiText = formatWindowContextReply({
      appVersion: appControl?.appVersion ?? null,
      viewLabel: ctx?.windowTitle ?? null,
      fontSizeInterface: ctx?.fontSizeInterface ?? null,
      jarvisModel: grant.model,
      jarvisProviderLabel: providerDisplayLabel(grant.provider),
      canRunProjectWork:
        !!appControl?.projectRequest && grant.share?.kind === "screen" && grant.mode === "act",
    });
    if (ctx?.focused === false && input.readFrontApp) {
      const front = (await input.readFrontApp().catch(() => null))?.trim();
      if (front && !/persi|specweave/i.test(front)) {
        return { text: `The active window is ${front}. ${persiText}` };
      }
    }
    return { text: persiText };
  }

  if (intent.kind === "font_how_to") {
    const ctx = await appControl?.readWindowContext?.().catch(() => null);
    return {
      text: formatFontHowToReply({
        fontSizeInterface: ctx?.fontSizeInterface ?? null,
        isMac: true,
        direction: intent.direction,
      }),
      rememberedFontTopic: true,
    };
  }

  if (intent.kind === "open_appearance") {
    if (!appControl?.openAppearanceSettings || !(await canNavigate())) {
      return fail(`I couldn't open ${APPEARANCE_SETTINGS_PATH} in this mode.`);
    }
    await appControl.openAppearanceSettings();
    return { text: `Opening ${APPEARANCE_SETTINGS_PATH}.`, rememberedFontTopic: true };
  }

  if (intent.kind === "open_jarvis_settings") {
    if (!openSettings || !(await canNavigate())) {
      return fail(`I couldn't open Settings > ${LIVE_AGENT_NAME}.`);
    }
    await openSettings();
    return { text: `Opening Settings > ${LIVE_AGENT_NAME}.` };
  }

  if (intent.kind === "zoom_change") {
    if (!(await canMutate())) {
      return fail("I can't zoom Persi in this mode.");
    }
    if (!appControl?.zoomWindow) {
      return { text: formatZoomHowToReply(true) };
    }
    const result = await appControl.zoomWindow(intent.direction);
    if (!result) {
      return fail(`I couldn't find a Persi window to zoom. ${formatZoomHowToReply(true)}`);
    }
    const verb =
      intent.direction === "reset"
        ? "Reset Persi's window zoom"
        : intent.direction === "in"
          ? "Zoomed Persi in"
          : "Zoomed Persi out";
    return { text: `${verb} to ${result.zoomPercent}%.` };
  }

  // font_change or font_set
  if (intent.kind === "font_change" && intent.bare) {
    const ctx = await appControl?.readWindowContext?.().catch(() => null);
    const inPersiContext = input.barePersiContext || ctx?.focused === true;
    if (!inPersiContext) {
      return fail(
        "Say \"make Persi's font bigger\" to change Persi's interface font size, or name the app you want resized.",
      );
    }
  }

  if (!(await canMutate())) {
    return fail("I can't change Persi settings in this mode.");
  }
  if (!appControl?.setFontSizeInterface) {
    return fail(
      `I can't change Persi's font size directly here. Open ${APPEARANCE_SETTINGS_PATH}.`,
    );
  }
  const applied = await appControl.setFontSizeInterface(intent);
  const confirmation = formatFontChangeConfirmation({
    transition: applied.transition,
    ...(applied.effectiveSize === undefined ? {} : { effectiveSize: applied.effectiveSize }),
    isMac: true,
  });
  return {
    text: confirmation.text,
    failed: confirmation.failed,
    rememberedFontTopic: true,
  };
}
