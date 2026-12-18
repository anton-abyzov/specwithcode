import {
  LIVE_AGENT_ANTHROPIC_KEYS_URL,
  anthropicPrices,
  isAnthropicApiKey,
  parseRouteCheckRequest,
  type LiveAgentConnectionCode,
} from "@specweave-studio/shared/liveAgent/modelRoutes";
import type {
  LiveAgentConfig,
  LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";
import { CheckIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { liveAgentErrorText, type HandsBridge } from "./liveAgentBridge";
import { friendlyModel } from "./liveAgentDeciderText";

const problems: Record<Exclude<LiveAgentConnectionCode, "listed" | "ok">, string> = {
  key_missing: "Enter your Anthropic API key to list models.",
  key_rejected: "Anthropic refused this key. Check its access or enter another Anthropic API key.",
  model_missing:
    "No supported Claude model with image access and known prices was found. Check model access in Anthropic Console or try another key.",
  billing: "Check your credits and spending limit in Anthropic Console before trying again.",
  rate_limited: "Anthropic’s rate limit was reached. Wait and try again.",
  overloaded: "Anthropic is busy. Try again later.",
  timeout: "Anthropic took too long to answer. Try again.",
  unreachable: "Couldn’t reach Anthropic. Check your connection and try again.",
  not_compatible: "Couldn’t read Anthropic’s model list. Update Persi and try again.",
};

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function rates(model: string, tx: ReturnType<typeof useTx>) {
  const base = anthropicPrices(model);
  if (!base) return tx("Price unavailable. Choose a supported model.");
  const long = anthropicPrices(model, 100_001);
  const rate = tx("{input} input · {output} output", {
    input: usd.format(base.inputPerM),
    output: usd.format(base.outputPerM),
  });
  return long && (long.inputPerM !== base.inputPerM || long.outputPerM !== base.outputPerM)
    ? rate +
        " " +
        tx("Above 100,000 input tokens, {input} input · {output} output.", {
          input: usd.format(long.inputPerM),
          output: usd.format(long.outputPerM),
        })
    : rate;
}

/** Remount for each config version. Only a selection from this key's list can be saved. */
export function ClaudePlanner({
  config,
  bridge,
  busy,
  selected,
  onSelect,
}: {
  config: LiveAgentConfig;
  bridge: HandsBridge;
  busy: boolean;
  selected: string | undefined;
  onSelect: (patch: LiveAgentConfigPatch | null) => void;
}) {
  const tx = useTx();
  const keyId = useId();
  const [key, setKey] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const saved = config.provider === "anthropic" ? config : null;
  const typed = key.trim();
  const request = parseRouteCheckRequest({
    provider: "anthropic",
    check: "connection",
    baseUrl: "",
    model: "",
    expectedVersion: config.version,
    ...(typed ? { apiKey: typed } : {}),
  });
  const canList =
    !!bridge.routeCheck &&
    !!request &&
    (isAnthropicApiKey(typed) || (!!saved?.hasKey && key === ""));

  function clear() {
    onSelect(null);
    setModels([]);
    setError("");
  }

  async function list() {
    if (!canList || !request || !bridge.routeCheck || busy || checking) return;
    clear();
    setChecking(true);
    try {
      const reply = await bridge.routeCheck(request);
      if (!reply.ok)
        return setError(
          reply.error === "busy"
            ? tx(
                "Wait for other checks to finish. If settings changed, reopen setup and list models again.",
              )
            : reply.error === "key_rejected"
              ? tx(problems.key_rejected)
              : liveAgentErrorText(reply.error, tx),
        );
      if (reply.value.check !== "connection") return setError(tx(problems.not_compatible));
      const { code, models } = reply.value;
      if (code !== "listed" && code !== "ok") return setError(tx(problems[code]));
      const eligible = models
        .filter(({ id, prices, vision }) => {
          const known = anthropicPrices(id);
          return (
            vision === true &&
            known &&
            prices &&
            known.inputPerM === prices.inputPerM &&
            known.outputPerM === prices.outputPerM
          );
        })
        .map(({ id }) => id);
      if (!eligible.length) return setError(tx(problems.model_missing));
      setModels(eligible);
    } catch {
      setError(liveAgentErrorText("unavailable", tx));
    } finally {
      setChecking(false);
    }
  }

  const problem = !bridge.routeCheck
    ? tx("Update Persi on this Mac to list Claude models.")
    : error ||
      (key && (!isAnthropicApiKey(typed) || !request)
        ? tx("Use an Anthropic API key from Console. A Claude Code sign-in won’t work here.")
        : "");
  return (
    <div data-route="anthropic" className="grid min-w-0 gap-2 text-sm">
      <p className="text-muted-foreground">
        {tx(
          "Anthropic receives screen images, your request and earlier steps. It bills your API account separately from any Claude subscription.",
        )}
      </p>
      <div className="flex flex-wrap items-baseline gap-3">
        <label className="font-medium" htmlFor={keyId}>
          {tx("Anthropic API key")}
        </label>
        <a
          className="text-primary underline underline-offset-2"
          href={LIVE_AGENT_ANTHROPIC_KEYS_URL}
          target="_blank"
          rel="noreferrer"
        >
          {tx("Get a key")}
        </a>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={keyId}
          type="password"
          className="min-w-32 flex-1"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={busy || checking}
          value={key}
          placeholder={
            saved?.hasKey
              ? tx("Saved · paste a key to replace it")
              : tx("Paste your Anthropic API key")
          }
          onChange={(event) => {
            clear();
            setKey(event.target.value);
          }}
        />
        <Button
          variant="outline"
          size="sm"
          disabled={!canList || busy || checking}
          onClick={() => void list()}
        >
          {checking ? tx("Checking…") : tx("List Claude models")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {tx(
          "Listing sends no screen image or prompt. Prices are in US dollars per million tokens.",
        )}
      </p>
      {saved?.model && (
        <p className="text-xs">
          {tx("Saved model · {model}", { model: friendlyModel(saved.model) })} ·{" "}
          {rates(saved.model, tx)}
        </p>
      )}
      {problem ? (
        <p role="alert" className="text-sm text-error-foreground">
          {problem}
        </p>
      ) : (
        <p role="status" className="text-xs text-muted-foreground">
          {checking
            ? tx("Checking access with Anthropic…")
            : selected
              ? tx("Selected · {model}", { model: friendlyModel(selected) })
              : models.length
                ? tx("Choose a Claude model to continue.")
                : canList
                  ? tx("List Claude models to check access.")
                  : tx(problems.key_missing)}
        </p>
      )}
      {!!models.length && (
        <div
          role="group"
          aria-label={tx("Claude models")}
          className="grid min-w-0 gap-1.5 sm:grid-cols-2"
        >
          {saved?.model && !models.includes(saved.model) && (
            <p role="status">
              {tx("Your saved model isn’t available for this key. Choose another model.")}
            </p>
          )}
          {models.map((model) => (
            <Button
              key={model}
              variant={selected === model ? "secondary" : "outline"}
              className="h-auto min-w-0 justify-start text-left whitespace-normal sm:h-auto"
              aria-pressed={selected === model}
              disabled={busy}
              onClick={() =>
                onSelect({
                  provider: "anthropic",
                  baseUrl: "",
                  expectedVersion: config.version,
                  model,
                  prices: anthropicPrices(model),
                  ...(typed ? { apiKey: typed } : {}),
                })
              }
            >
              <span className="grid gap-0.5 py-1.5">
                <span className="inline-flex items-center gap-1.5">
                  {selected === model && <CheckIcon aria-hidden />}
                  {friendlyModel(model)}
                </span>
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  {rates(model, tx)}
                </span>
              </span>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
