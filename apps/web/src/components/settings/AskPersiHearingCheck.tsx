import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import type { PracticePhase } from "@specweave-studio/shared/liveAgent/protocol";

import { useTx } from "../../i18n";

/** Where the welcome window's voice check stands: a signal from the helper, or our own. */
export type HearingPhase = PracticePhase | "preparing" | "stopping" | null;

/**
 * How one voice check ended. `words`: speech was recognized. `noWords`: sound, but no words came
 * of it. `silence`: no sound. The rest say why recognition could not run. Null while it runs or
 * before it starts.
 */
export type HearingOutcome =
  | "words"
  | "noWords"
  | "silence"
  | "noPermission"
  | "noRecognizer"
  | "noMicrophone"
  | "unavailable"
  | null;

export function hearingOutcome(phase: HearingPhase): HearingOutcome {
  switch (phase) {
    case "heard":
    case "day":
    case "sunset":
    case "night":
      return "words";
    case "missed":
      return "noWords";
    case "silence":
    case "noPermission":
    case "noRecognizer":
    case "noMicrophone":
    case "unavailable":
      return phase;
    default:
      return null;
  }
}

type Tx = ReturnType<typeof useTx>;

/**
 * The title and the line under it for the welcome page and the sample-reply page. The check runs
 * before the feature is on: the resting text says what turning it on adds, so it is clear why the
 * check comes first. A result says the microphone is off only once the helper has released it,
 * which it does before it reports any outcome.
 */
export function hearingCheckCopy(
  at: {
    readonly phase: HearingPhase;
    readonly page: "welcome" | "sample";
    readonly playing: boolean;
    /** The permission rows are showing: Microphone or Speech Recognition is not allowed yet. */
    readonly needsAccess: boolean;
    /** The talk shortcut as words, or empty when it is not known. */
    readonly keys: string;
    /** The feature is already on; the shortcut works now. */
    readonly enabled: boolean;
    readonly phrase: string;
    /**
     * Speech to text is the local model on this Mac, not Apple's recognizer: no Dictation or
     * Speech Recognition is involved.
     */
    readonly localSpeech?: boolean;
    /**
     * OpenAI hears with Apple speech only as its backup, and Microphone is already allowed: only
     * this local mic check needs Speech Recognition.
     */
    readonly speechBackupOnly?: boolean;
  },
  tx: Tx,
): { readonly title: string; readonly hint: string } {
  const name = LIVE_AGENT_NAME;
  const { phase, keys, phrase } = at;
  const outcome = hearingOutcome(phase);
  const listening = phase === "listening" || phase === "recognizing";
  const title =
    phase === "preparing"
      ? tx("Getting ready…")
      : phase === "stopping"
        ? tx("Cancelling voice check…")
        : listening
          ? tx("Listening…")
          : outcome === "words"
            ? tx("{name} can hear you", { name })
            : outcome === "noWords"
              ? tx("{name} heard sound, but no words", { name })
              : outcome === "silence"
                ? tx("No sound came through")
                : outcome === "noPermission"
                  ? at.speechBackupOnly
                    ? tx("This mic check needs Speech Recognition")
                    : tx("Voice is not allowed yet")
                  : outcome === "noRecognizer"
                    ? tx("Speech recognition isn’t ready on this Mac")
                    : outcome === "noMicrophone"
                      ? tx("No microphone found")
                      : outcome === "unavailable"
                        ? tx("Speech is unavailable")
                        : at.page === "sample"
                          ? tx("Hear a sample reply")
                          : tx("Welcome to {name}", { name });
  if (phase === "preparing")
    return {
      title,
      hint: tx("Starting the microphone on this Mac. Select Cancel voice check to cancel."),
    };
  if (phase === "stopping") return { title, hint: tx("Waiting for the microphone to turn off.") };
  if (listening)
    return {
      title,
      hint: tx(
        "Say “{phrase}” or anything else. Your words appear here as you speak. Pause to finish, or select Cancel voice check.",
        { phrase },
      ),
    };
  if (outcome === "noWords")
    return {
      title,
      hint: tx(
        "The microphone picked up sound, but no words could be made out. It is off again. Speak a little louder or closer, then try again.",
      ),
    };
  if (outcome === "silence")
    return {
      title,
      hint: tx(
        "Nothing was heard for 8 seconds, and the microphone is off again. Check that the right one is chosen and not muted in System Settings > Sound > Input, then try again.",
      ),
    };
  if (outcome === "noPermission")
    return {
      title,
      hint: at.speechBackupOnly
        ? tx(
            "The check listens with Apple speech on this Mac. {name} works without it on OpenAI speech, and uses it only as a backup.",
            { name },
          )
        : at.localSpeech
          ? tx("Allow Microphone in System Settings > Privacy & Security, then try again.")
          : tx(
              "Allow Microphone and Speech Recognition in System Settings > Privacy & Security, then try again.",
            ),
    };
  if (outcome === "noRecognizer" && at.localSpeech)
    return {
      title,
      hint: tx(
        "The local speech model is not ready. Download it, or switch Speech to text to “On this Mac”, then try again.",
      ),
    };
  if (outcome === "noRecognizer")
    return {
      title,
      hint: tx(
        "This voice check recognizes speech on this Mac, with no internet, key or plan. That is not available right now. Turn on Dictation in System Settings > Keyboard, wait for its download, then try again.",
      ),
    };
  if (outcome === "noMicrophone")
    return {
      title,
      hint: tx(
        "No microphone is sending sound. Connect one or choose it in System Settings > Sound > Input, then try again.",
      ),
    };
  if (outcome === "unavailable")
    return {
      title,
      hint: at.localSpeech
        ? tx("Check your microphone and the local speech model, then try again.")
        : tx("Check your microphone and on-device dictation, then try again."),
    };
  if (at.playing)
    return { title, hint: tx("Your microphone is off. Select End playback to finish early.") };
  if (at.page === "sample")
    return {
      title,
      hint:
        outcome === "words"
          ? tx("Your microphone is off. You can try another voice or go back.")
          : tx("Choose a voice, then ask “Can you hear me?” This only plays a sample."),
    };
  if (at.needsAccess)
    return { title, hint: tx("Allow voice on this Mac to try it, or continue without it.") };
  if (outcome === "words")
    return {
      title,
      hint: at.enabled
        ? keys
          ? tx(
              "Your words stayed on this Mac and nothing was run. The microphone is off again. After setup, press {keys} in any app to talk or type.",
              { keys },
            )
          : tx("Your words stayed on this Mac and nothing was run. The microphone is off again.")
        : keys
          ? tx(
              "Your words stayed on this Mac and nothing was run. The microphone is off again. Later, press {keys} in any app to talk or type.",
              { keys },
            )
          : tx(
              "Your words stayed on this Mac and nothing was run. The microphone is off again. Turn on {name} to talk or type in any app.",
              { name },
            ),
    };
  // At rest, before the check: 1-2 lines naming the shortcut, purpose, and mic opt-in.
  return {
    title,
    hint: at.enabled
      ? keys
        ? tx("Press {keys} to click and type in any app. The mic stays off until you press it.", {
            keys,
          })
        : tx("Start {name} to click and type in any app. The mic stays off until you start it.", {
            name,
          })
      : keys
        ? tx("Adds {keys} to click and type in any app. The mic stays off until you press it.", {
            keys,
          })
        : tx("Turn it on to click and type in any app. The mic stays off until you start it."),
  };
}

/**
 * The words the check recognized, in their own labelled place: never mixed up with the
 * suggested phrase in the hero. Shown while they arrive and with a result that has words.
 */
export function HearingCheckWords({
  phase,
  said,
}: {
  readonly phase: HearingPhase;
  readonly said: string;
}) {
  const tx = useTx();
  const arriving = phase === "listening" || phase === "recognizing";
  if (!said || !(arriving || hearingOutcome(phase) === "words")) return null;
  return (
    <div
      data-slot="hearing-words"
      data-final={arriving ? undefined : ""}
      className="my-1 w-full max-w-md rounded-lg border bg-muted/30 px-3.5 py-2.5 text-left"
    >
      <p className="text-compact font-medium text-muted-foreground">{tx("You said")}</p>
      <p className="text-base wrap-break-word text-foreground">
        {arriving ? tx("“{words}…", { words: said }) : tx("“{words}”", { words: said })}
      </p>
    </div>
  );
}
