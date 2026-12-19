import type { LiveAgentConfig } from "@specweave-studio/shared/liveAgent/protocol";

import { useTx } from "../../i18n";
import {
  hasSpeechKey,
  OPENAI_KEYS_URL,
  OPENAI_PLAN_LIMITS_URL,
  speechKeyReasons,
} from "./jarvisSpeech";

const LINK = "text-primary underline underline-offset-2";

/** Shown with OpenAI speech chosen: what the choice is, why it needs a key, and where to get one. */
export function SpeechKeyWhy({ config }: { config: LiveAgentConfig }) {
  const tx = useTx();
  return (
    <div data-speech-key-why className="grid gap-1 text-xs leading-normal text-muted-foreground">
      {speechKeyReasons(config, tx).map((line) => (
        <p key={line}>{line}</p>
      ))}
      <p className="flex flex-wrap gap-x-3 gap-y-1">
        {!hasSpeechKey(config) && (
          <a href={OPENAI_KEYS_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
            {tx("Create an OpenAI API key")}
          </a>
        )}
        <a href={OPENAI_PLAN_LIMITS_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
          {tx("What a ChatGPT plan covers in other apps")}
        </a>
      </p>
    </div>
  );
}
