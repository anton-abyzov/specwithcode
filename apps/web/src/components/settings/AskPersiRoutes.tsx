import {
  LIVE_AGENT_OLLAMA_BASE_URL,
  LIVE_AGENT_OPENROUTER_BASE_URL,
  LIVE_AGENT_OPENROUTER_KEYS_URL,
  isOllamaCloudModel,
  liveAgentRoute,
  parseRouteCheckRequest,
  visionCheckFor,
  type LiveAgentConnectionCode,
  type LiveAgentConnectionResult,
  type LiveAgentRouteCheckKind,
  type LiveAgentVisionCode,
} from "@specweave-studio/shared/liveAgent/modelRoutes";
import {
  isAllowedBaseUrl,
  parseConfigPatch,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { useId, useState } from "react";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "../ui/autocomplete";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { liveAgentErrorText, type HandsBridge } from "./liveAgentBridge";

export const SERVER_ROUTES = ["openrouter", "ollama", "custom"] as const;
type Route = (typeof SERVER_ROUTES)[number];

export function isServerRoute(choice: string): choice is Route {
  return SERVER_ROUTES.some((id) => choice === id);
}

const addresses = {
  openrouter: LIVE_AGENT_OPENROUTER_BASE_URL,
  ollama: LIVE_AGENT_OLLAMA_BASE_URL,
  custom: "",
};

type Draft = {
  id: Route;
  baseUrl: string;
  model: string;
  key: string;
  input: string;
  output: string;
  connection: LiveAgentConnectionResult | null;
  vision: LiveAgentVisionCode | "previous_failure" | null;
  checking: LiveAgentRouteCheckKind | null;
  error: string;
};

function draftFor(id: Route, config?: LiveAgentConfig): Draft {
  const saved = config && liveAgentRoute(config).id === id ? config : null;
  const verdict = saved && visionCheckFor(saved);
  return {
    id,
    baseUrl: saved?.baseUrl || addresses[id],
    model: saved?.model ?? "",
    key: "",
    input: saved?.prices ? String(saved.prices.inputPerM) : "",
    output: saved?.prices ? String(saved.prices.outputPerM) : "",
    connection: null,
    vision: verdict ? (verdict.ok ? "ok" : "previous_failure") : null,
    checking: null,
    error: "",
  };
}

const errors: Record<
  Exclude<LiveAgentConnectionCode | LiveAgentVisionCode, "ok" | "listed" | "model_missing">,
  string
> = {
  key_missing: "This server needs a key. Paste it and check again.",
  key_rejected: "The server refused this key. Paste another key and check again.",
  unreachable: "Couldn’t reach the server. Check the address and try again.",
  not_compatible: "The server didn’t return a model list. Check the OpenAI-compatible address.",
  timeout: "The server took too long. Check again.",
  wrong_answer: "The model missed the number in the picture. Try another model.",
  rejected: "The server refused the picture. Choose a model that accepts pictures.",
  bad_output: "Couldn’t read the model’s answer. Check again or try another model.",
  rate_limited: "The provider’s limit was reached. Try again later.",
  billing: "Check your provider’s credits and spending limit, then try again.",
  overloaded: "The provider is busy. Try again later.",
};

function routeState(draft: Draft, config: LiveAgentConfig | undefined) {
  const { id, connection, vision } = draft;
  const baseUrl = draft.baseUrl.trim();
  const model = draft.model.trim();
  const key = draft.key.trim();
  const route = liveAgentRoute({ provider: "openai-compatible", baseUrl });
  const savedAddress = config?.provider === "openai-compatible" && config.baseUrl === baseUrl;
  const savedKey = savedAddress && config.hasKey;
  const saved = savedAddress && model !== "" && model === config.model && !key;
  const listed = connection?.models.find((entry) => entry.id === model);
  const connected =
    !!model &&
    (connection?.code === "ok" ||
      ((connection?.code === "listed" || connection?.code === "model_missing") && !!listed));
  const cloud = id === "ollama" && isOllamaCloudModel(model);
  const validAddress = isAllowedBaseUrl(baseUrl) && route.id === id;
  const request = parseRouteCheckRequest({
    check: "connection",
    baseUrl,
    model,
    ...(key ? { apiKey: key } : {}),
  });
  const canConnect = validAddress && !!request && (route.local || savedKey || !!key) && !cloud;
  const prices =
    id === "ollama"
      ? { inputPerM: 0, outputPerM: 0 }
      : id === "openrouter"
        ? saved && !connection
          ? config.prices
          : listed?.prices
        : draft.input.trim() && draft.output.trim()
          ? { inputPerM: Number(draft.input), outputPerM: Number(draft.output) }
          : null;
  const priced =
    prices &&
    parseConfigPatch({ prices }) &&
    (route.local || (prices.inputPerM > 0 && prices.outputPerM > 0));
  const canCheck =
    canConnect && connected && listed?.vision !== false && (id !== "openrouter" || !!priced);
  // Back from Access must not require another network call or re-save an unchanged model.
  const keep = !!(
    saved &&
    canConnect &&
    !connection &&
    !draft.checking &&
    !draft.error &&
    vision === "ok" &&
    visionCheckFor(config)?.ok &&
    priced &&
    prices.inputPerM === config.prices?.inputPerM &&
    prices.outputPerM === config.prices.outputPerM
  );
  const patch: LiveAgentConfigPatch | null =
    canCheck && priced && vision === "ok" && !draft.checking && !draft.error
      ? {
          provider: "openai-compatible",
          baseUrl,
          model,
          prices,
          requireVision: true,
          ...(key ? { apiKey: key } : {}),
        }
      : null;
  return {
    route,
    request,
    saved,
    savedKey,
    listed,
    connected,
    cloud,
    validAddress,
    prices,
    priced,
    canConnect,
    canCheck,
    keep,
    patch,
  };
}

/** Keep the three drafts separate. No field or key crosses over to another route. */
export function useServerRoutes(choice: string, config: LiveAgentConfig | undefined) {
  const [drafts, setDrafts] = useState<Partial<Record<Route, Draft>>>({});
  const get = (id: Route) => drafts[id] ?? draftFor(id, config);
  const current = isServerRoute(choice) ? get(choice) : null;
  const state = current && routeState(current, config);
  return {
    current,
    get,
    reset: () => setDrafts({}),
    keep: state?.keep,
    patch: state?.patch,
    update: (draft: Draft) => setDrafts((all) => ({ ...all, [draft.id]: draft })),
  };
}

export function RouteBadge({ draft, config }: { draft: Draft; config: LiveAgentConfig }) {
  const tx = useTx();
  const { saved, connected, cloud, listed, priced } = routeState(draft, config);
  const { vision, checking, connection } = draft;
  const failed =
    draft.error ||
    cloud ||
    listed?.vision === false ||
    (draft.id === "openrouter" && connected && !priced) ||
    (vision && vision !== "ok") ||
    (connection && !connected && (connection.code !== "listed" || !!draft.model));
  const Icon = checking
    ? LoaderCircleIcon
    : failed
      ? AlertCircleIcon
      : vision === "ok"
        ? CheckCircle2Icon
        : CircleDashedIcon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs font-normal text-muted-foreground",
        !checking &&
          (failed ? "text-error-foreground" : vision === "ok" && "text-success-foreground"),
      )}
    >
      <Icon className={cn("size-3.5", checking && "motion-safe:animate-spin")} aria-hidden />
      {checking
        ? tx("Checking…")
        : failed
          ? tx("Needs you")
          : saved && !connection
            ? tx("Saved")
            : vision === "ok"
              ? tx("Reads pictures")
              : connected
                ? tx("Connected")
                : tx("Not checked")}
    </span>
  );
}

export function RoutePanel({
  draft,
  config,
  bridge,
  busy,
  update,
  run,
  refresh,
}: {
  draft: Draft;
  config: LiveAgentConfig;
  bridge: HandsBridge;
  busy: boolean;
  update: (draft: Draft) => void;
  run: (task: () => Promise<void>) => Promise<void>;
  refresh: () => Promise<unknown>;
}) {
  const tx = useTx();
  const modelId = useId();
  const [picking, setPicking] = useState(false);
  const { id, baseUrl, model, key, connection, checking, vision } = draft;
  const {
    route,
    request,
    saved,
    savedKey,
    listed,
    connected,
    cloud,
    validAddress,
    prices,
    priced,
    canConnect,
    canCheck,
    keep,
    patch,
  } = routeState(draft, config);
  const local = id === "ollama";
  const router = id === "openrouter";
  const models = connection?.models ?? [];
  const matches = models.filter((item) =>
    item.id.toLowerCase().includes(model.trim().toLowerCase()),
  );
  // A miss still offers alternatives, even if nothing matches the name that was typed.
  const suggestions = matches.length && !listed ? matches : models;

  function edit(field: "baseUrl" | "key" | "model" | "input" | "output", value: string) {
    if (busy || draft[field] === value) return;
    // A model list belongs to one address and key. A picture check also belongs to one model.
    update({
      ...draft,
      error: "",
      ...(field === "baseUrl" && { key: "" }),
      ...((field === "baseUrl" || field === "key") && { connection: null, vision: null }),
      ...((field === "baseUrl" || field === "model") && { input: "", output: "" }),
      ...(field === "model" && {
        vision: null,
        connection:
          connection && connection.models.length
            ? { ...connection, code: "listed" as const }
            : null,
      }),
      [field]: value,
    });
  }

  async function check(kind: LiveAgentRouteCheckKind) {
    if (!request || !bridge.routeCheck || !(kind === "connection" ? canConnect : canCheck)) return;
    const pending = {
      ...draft,
      error: "",
      checking: kind,
      ...(kind === "connection" ? { connection: null } : { vision: null }),
    };
    setPicking(false);
    update(pending);
    const next = { ...pending, checking: null };
    try {
      const result = await bridge.routeCheck({ ...request, check: kind });
      if (!result.ok || result.value.check !== kind) {
        update({
          ...next,
          error: liveAgentErrorText(result.ok ? "unavailable" : result.error, tx),
        });
        return;
      }
      if (result.value.check === "connection") {
        update({ ...next, connection: result.value });
      } else {
        update({ ...next, vision: result.value.code });
        // A failed check on the saved model closes its start gate even if the person goes Back.
        if (
          config.provider === "openai-compatible" &&
          config.baseUrl === request.baseUrl &&
          config.model === request.model
        )
          await refresh();
      }
    } catch {
      update({ ...next, error: liveAgentErrorText("unavailable", tx) });
    }
  }

  const problem = () => {
    if (!bridge.routeCheck) return tx("Update Persi on this Mac to check this model.");
    if (draft.error) return draft.error;
    if (baseUrl && !validAddress) {
      if (!isAllowedBaseUrl(baseUrl.trim()))
        return local
          ? tx("Enter the full Ollama address on this Mac.")
          : tx("Enter an HTTPS address or use HTTP on this Mac only.");
      return tx("Choose {name} above for this address.", {
        name: route.id === "custom" ? tx("Custom server") : route.name,
      });
    }
    if (cloud) return tx("This model runs in the cloud. Choose a downloaded model.");
    if (baseUrl && !request) return tx("Check the model name and remove any spaces from the key.");
    if (
      connection &&
      !connected &&
      connection.code !== "listed" &&
      connection.code !== "model_missing" &&
      connection.code !== "ok"
    ) {
      if (local && connection.code === "unreachable")
        return tx("Ollama didn’t answer. Start Ollama on this Mac and check again.");
      return tx(errors[connection.code]);
    }
    if (connection && !connected && !models.length)
      return local
        ? tx("Ollama listed no local models. Download one that reads pictures and check again.")
        : tx("The server listed no models. Check your access.");
    if (connection && !connected && model) return tx("Model not found. Choose one from the list.");
    if (listed?.vision === false)
      return tx("This model only accepts text. Choose one that takes pictures.");
    if (router && connected && !priced)
      return tx(
        "Choose a model with both prices above zero so Persi can apply your spending limit.",
      );
    if (
      vision === "previous_failure" ||
      (saved && !vision && !connection && visionCheckFor(config)?.ok === false)
    )
      return tx("This model failed its last picture check. Check again or try another model.");
    if (vision && vision !== "ok") return tx(errors[vision]);
    if (id === "custom" && !priced && (vision === "ok" || (draft.input && draft.output)))
      return route.local
        ? tx("Enter both prices from 0 to 1000.")
        : tx("Enter both prices above zero and up to 1000.");
    return "";
  };
  const error = checking ? "" : problem();
  const Icon = error
    ? AlertCircleIcon
    : checking
      ? LoaderCircleIcon
      : connected
        ? CheckCircle2Icon
        : CircleDashedIcon;
  const hint = !canConnect
    ? !baseUrl
      ? tx("Enter the address, then check the connection.")
      : tx("Paste a key to check the connection.")
    : !connection
      ? keep
        ? tx("Model saved. It read the number in the last test picture.")
        : saved && (vision === "ok" || visionCheckFor(config)?.ok)
          ? tx("This model read the last test picture. Check the connection again.")
          : saved
            ? tx("Model saved. No picture check recorded. Check the connection.")
            : tx("Check the connection to list models.")
      : !connected
        ? tx("Connected. Choose a model from the list.")
        : vision === "ok"
          ? tx("Model found. It read the number in the test picture.")
          : router
            ? tx("Key accepted. Model found. Check that it can read pictures.")
            : tx("Model found. Check that it can read pictures.");
  return (
    <div className="grid min-w-0 gap-3 text-sm" data-route={id}>
      <div className="text-muted-foreground wrap-anywhere">
        <p>
          {router
            ? tx("OpenRouter and the model provider receive your screen pictures and words.")
            : local
              ? tx("With a downloaded model, your screen pictures and words stay on this Mac.")
              : route.local
                ? tx(
                    "Pictures and words go to a server on this Mac. Check whether it forwards them.",
                  )
                : tx("Screen pictures and words go to {host}.", {
                    host: route.name || tx("your OpenAI-compatible server"),
                  })}
        </p>
        <p>
          {router
            ? tx("OpenRouter bills per use.")
            : local
              ? tx("Local models are free to use.")
              : route.local
                ? tx(
                    "Enter 0 for both prices if the server is free. It may bill for forwarded requests.",
                  )
                : tx("The provider bills per use.")}
        </p>
      </div>
      <div className="grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-2">
        {!router && (
          <label className="grid min-w-0 gap-1 font-medium">
            {tx("Server address")}
            <Input
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              placeholder={local ? LIVE_AGENT_OLLAMA_BASE_URL : "https://api.example.com/v1"}
              value={baseUrl}
              onChange={(e) => edit("baseUrl", e.target.value)}
            />
          </label>
        )}
        {!local && (
          <div className="grid min-w-0 gap-1">
            <div className="flex flex-wrap items-baseline gap-3">
              <label className="font-medium" htmlFor={modelId + "-key"}>
                {router
                  ? tx("OpenRouter API key")
                  : route.local
                    ? tx("API key (optional)")
                    : tx("API key")}
              </label>
              {router && (
                <a
                  href={LIVE_AGENT_OPENROUTER_KEYS_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary underline underline-offset-2"
                >
                  {tx("Get a key")}
                </a>
              )}
            </div>
            <Input
              id={modelId + "-key"}
              type="password"
              disabled={busy}
              autoComplete="off"
              value={key}
              placeholder={savedKey ? tx("Saved") : tx("Paste a key")}
              onChange={(e) => edit("key", e.target.value)}
            />
          </div>
        )}
        <div className={cn("grid min-w-0 gap-1", id === "custom" && "sm:col-span-2")}>
          <label className="font-medium" htmlFor={modelId}>
            {tx("Model name")}
          </label>
          <Autocomplete
            items={suggestions}
            mode="none"
            itemToStringValue={(model) => model.id}
            openOnInputClick
            open={picking && !busy && models.length > 0}
            onOpenChange={(open) => setPicking(open && !busy && models.length > 0)}
            value={model}
            onValueChange={(value) => edit("model", value)}
            disabled={busy}
          >
            <AutocompleteInput
              id={modelId}
              spellCheck={false}
              showTrigger={models.length > 0}
              placeholder={
                models.length ? tx("Choose a model") : tx("Type a name or check connection")
              }
            />
            {models.length > 0 && (
              <AutocompletePopup>
                <AutocompleteList>
                  {(item: (typeof models)[number]) => (
                    <AutocompleteItem key={item.id} value={item} disabled={item.vision === false}>
                      <span className="wrap-anywhere">{item.id}</span>
                      {item.vision === false && (
                        <span className="ms-auto shrink-0 text-xs">{tx("Text only")}</span>
                      )}
                    </AutocompleteItem>
                  )}
                </AutocompleteList>
              </AutocompletePopup>
            )}
          </Autocomplete>
        </div>
        {id === "custom" && (
          <>
            <label className="grid gap-1 font-medium">
              {tx("Price to read")}
              <Input
                autoComplete="off"
                inputMode="decimal"
                disabled={busy}
                value={draft.input}
                onChange={(e) => edit("input", e.target.value)}
              />
            </label>
            <label className="grid gap-1 font-medium">
              {tx("Price to write")}
              <Input
                autoComplete="off"
                inputMode="decimal"
                disabled={busy}
                value={draft.output}
                onChange={(e) => edit("output", e.target.value)}
              />
            </label>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              {tx("Prices in US dollars per million tokens.")}
            </p>
          </>
        )}
        {router && prices && (
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {tx("OpenRouter lists ${input} to read and ${output} to write per million tokens.", {
              input: String(prices.inputPerM),
              output: String(prices.outputPerM),
            })}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !bridge.routeCheck || !canConnect}
          onClick={() => void run(() => check("connection"))}
        >
          {checking === "connection" ? tx("Checking…") : tx("Check connection")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !bridge.routeCheck || !canCheck}
          onClick={() => void run(() => check("vision"))}
        >
          {checking === "vision" ? tx("Checking…") : tx("Check pictures")}
        </Button>
        <span className="text-xs text-muted-foreground">
          {local || route.local
            ? tx("Uses a test picture, never your screen.")
            : tx("Paid check. Uses a test picture, never your screen.")}
        </span>
      </div>
      <p
        role={error ? "alert" : "status"}
        className={cn(
          "flex items-start gap-2",
          error
            ? "text-error-foreground"
            : patch
              ? "text-success-foreground"
              : "text-muted-foreground",
        )}
      >
        <Icon
          className={cn("mt-0.5 size-4 shrink-0", checking && "motion-safe:animate-spin")}
          aria-hidden
        />
        {error || (checking ? tx("Checking…") : hint)}
      </p>
    </div>
  );
}
