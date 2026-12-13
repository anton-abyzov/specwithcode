import { useTx } from "../../i18n";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  DEFAULT_UNIFIED_SETTINGS,
  type EnvironmentId,
  type OpenModelListResult,
  type ProviderInstanceId,
} from "@specweave-studio/contracts";
import {
  OPEN_MODEL_PRESETS,
  type OpenModelPreset,
  type OpenModelPresetId,
  openModelPresetById,
} from "@specweave-studio/shared/openModelPresets";
import * as Equal from "effect/Equal";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { isProviderBrand, ProviderLogo } from "../ProviderLogo";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { toastManager } from "../ui/toast";
import { openModelInstance } from "./openModelInstance";
import { OpenModelSelector } from "./OpenModelSelector";
import {
  bundledOpenModelList,
  canAddOpenModel,
  defaultOpenModelSelection,
} from "./openModelSelector.logic";

/** Wait after the last keystroke before asking the vendor for its list. */
const LIST_DEBOUNCE_MS = 600;
/** Shorter keys are still being typed; no vendor issues keys this short. */
const MIN_KEY_LENGTH = 8;

/**
 * Adds an open model as a Claude Code instance: a vendor's own
 * Anthropic-compatible endpoint with the person's key, or a runtime on this
 * machine. The key is sent once and kept in the server's secret store.
 */
export function AddOpenModelDialog({
  open,
  onOpenChange,
  environmentId,
  onCreated,
  initialPresetId,
  onBack,
}: {
  readonly initialPresetId?: OpenModelPresetId;
  readonly onBack?: () => void;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly onCreated?: (instanceId: ProviderInstanceId) => void;
}) {
  const tx = useTx();
  const settings = useEnvironmentSettings(environmentId);
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const [presetId, setPresetId] = useState<OpenModelPresetId | null>(null);
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [selected, setSelected] = useState<ReadonlyArray<string>>([]);
  const [list, setList] = useState<OpenModelListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const listOpenModels = useAtomCommand(serverEnvironment.listOpenModels, {
    reportFailure: false,
  });
  // Refs, so a late reply reads what is current rather than what was when it was sent.
  const requestSeq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touched = useRef(false);
  const pasted = useRef(false);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const existingIds = useMemo(() => {
    const ids = new Set(["codex", "claudeAgent", ...Object.keys(settings.providerInstances ?? {})]);
    const defaults = DEFAULT_UNIFIED_SETTINGS.providers as Record<string, unknown>;
    for (const [kind, config] of Object.entries(settings.providers ?? {})) {
      if (!Equal.equals(config, defaults[kind])) ids.add(kind);
    }
    return ids;
  }, [settings.providerInstances, settings.providers]);
  const preset = openModelPresetById(presetId);
  const local = preset?.kind === "local";
  const keyInvalid = !local && list?.keyStatus === "invalid";
  const canSave =
    canManage &&
    preset !== undefined &&
    canAddOpenModel({ preset, key, keyStatus: list?.keyStatus ?? null, selected }) &&
    !saving;

  /** Drops any pending or in-flight list request; its reply is ignored. */
  const cancelLoad = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    requestSeq.current += 1;
    setLoading(false);
  };

  const load = async (target: OpenModelPreset, typedKey: string, typedBaseUrl: string) => {
    cancelLoad();
    const seq = requestSeq.current;
    setLoading(true);
    const result = await listOpenModels({
      environmentId,
      input: {
        presetId: target.id,
        ...(target.kind === "key" && typedKey.trim() ? { key: typedKey.trim() } : {}),
        ...(target.kind === "local" && typedBaseUrl.trim() ? { baseUrl: typedBaseUrl.trim() } : {}),
      },
    });
    if (seq !== requestSeq.current) return;
    setLoading(false);
    const next =
      result._tag === "Success"
        ? result.value
        : bundledOpenModelList(
            target,
            tx("Could not load the model list. Showing the models Persi knows."),
          );
    setList(next);
    if (!touched.current) setSelected(defaultOpenModelSelection(target, next.models));
  };

  const scheduleLoad = (target: OpenModelPreset, typedKey: string, typedBaseUrl: string) => {
    cancelLoad();
    const delay = pasted.current ? 0 : LIST_DEBOUNCE_MS;
    pasted.current = false;
    timer.current = setTimeout(() => void load(target, typedKey, typedBaseUrl), delay);
  };

  const reset = (next: OpenModelPreset | undefined) => {
    cancelLoad();
    touched.current = false;
    pasted.current = false;
    setPresetId(next?.id ?? null);
    setKey("");
    setBaseUrl("");
    const seeded = next ? bundledOpenModelList(next) : null;
    setList(seeded);
    setSelected(next && seeded ? defaultOpenModelSelection(next, seeded.models) : []);
  };

  const choose = (id: OpenModelPresetId) => {
    if (id === presetId) return;
    const next = openModelPresetById(id);
    reset(next);
    // OpenRouter lists its models without a key; a local runtime answers at once.
    if (next && (next.kind === "local" || next.id === "openrouter")) void load(next, "", "");
  };

  // Directory entries mount a fresh dialog. Use the same discovery path as a tile click.
  useEffect(() => {
    if (open && initialPresetId) choose(initialPresetId);
  }, [open, initialPresetId]);

  const changeKey = (value: string) => {
    if (!preset) return;
    setKey(value);
    // A refused key is forgotten once the person edits it.
    if (list?.keyStatus === "invalid") setList(bundledOpenModelList(preset));
    if (value.trim().length >= MIN_KEY_LENGTH) scheduleLoad(preset, value, "");
    else cancelLoad();
  };

  const changeBaseUrl = (value: string) => {
    if (!preset) return;
    setBaseUrl(value);
    scheduleLoad(preset, "", value);
  };

  const changeSelection = (next: ReadonlyArray<string>) => {
    touched.current = true;
    setSelected(next);
  };

  const close = () => {
    reset(undefined);
    onOpenChange(false);
  };

  const save = async () => {
    if (!canSave || !preset || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) {
      return;
    }
    const { instanceId, instance } = openModelInstance({
      preset,
      ...(local ? { baseUrl } : { key }),
      models: selected,
      existingIds,
    });
    setSaving(true);
    const result = await persist({ operation: "create", instanceId, instance });
    setSaving(false);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: "Could not add the open model",
        description: error instanceof Error ? error.message : "The settings update failed.",
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: `${instance.displayName} added`,
      description: local
        ? "It shows under Providers once the app finds the runtime."
        : "It shows under Providers. The vendor checks the key on its first turn.",
    });
    onCreated?.(instanceId);
    close();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            {initialPresetId
              ? openModelPresetById(initialPresetId)?.label
              : tx("Add an open model")}
          </DialogTitle>
          <DialogDescription>
            {initialPresetId
              ? openModelPresetById(initialPresetId)?.kind === "local"
                ? tx("Choose models for Claude Code from your local runtime.")
                : tx("Use your own API key with Claude Code. The provider bills you for usage.")
              : tx(
                  "Runs Claude Code on an open model: a vendor's endpoint with your own key, or a runtime on this machine.",
                )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            {!initialPresetId && (
              <div className="grid gap-2">
                <div
                  role="group"
                  aria-label={tx("Open model")}
                  className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                >
                  {OPEN_MODEL_PRESETS.map((option) => {
                    const selected = option.id === presetId;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-open-model-preset={option.id}
                        aria-pressed={selected}
                        onClick={() => choose(option.id)}
                        className={cn(
                          "flex items-center gap-2 rounded-lg bg-card px-3 py-2.5 text-left text-sm font-medium text-foreground outline-none ring-1 ring-black/5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring dark:bg-white/3 dark:ring-white/5 dark:hover:bg-white/5",
                          selected &&
                            "bg-primary/8 ring-2 ring-primary hover:bg-primary/8 dark:bg-primary/15 dark:ring-primary dark:hover:bg-primary/15",
                        )}
                      >
                        {isProviderBrand(option.brand) ? (
                          <ProviderLogo brand={option.brand} />
                        ) : null}
                        <span className="min-w-0 flex-1 truncate">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {tx(
                    "Your key goes from this machine straight to the vendor. Persi never sells, pools or resells model access.",
                  )}
                </p>
              </div>
            )}

            {preset && !local ? (
              <div className="grid gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <Label htmlFor="open-model-key">{tx("API key")}</Label>
                  {preset.keyConsoleUrl ? (
                    <a
                      href={preset.keyConsoleUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-primary underline-offset-4 hover:underline"
                    >
                      {tx("Get a key")}
                    </a>
                  ) : null}
                </div>
                <Input
                  id="open-model-key"
                  type="password"
                  autoComplete="off"
                  value={key}
                  aria-invalid={keyInvalid || undefined}
                  aria-describedby={keyInvalid ? "open-model-key-error" : undefined}
                  onPaste={() => {
                    pasted.current = true;
                  }}
                  onChange={(event) => changeKey(event.target.value)}
                  autoFocus
                />
                {keyInvalid ? (
                  <p
                    id="open-model-key-error"
                    role="alert"
                    className="text-xs text-destructive-foreground"
                  >
                    {tx("The vendor refused this key. Check it, or get a new one.")}
                  </p>
                ) : null}
              </div>
            ) : null}

            {preset && local ? (
              <details className="group grid gap-3 text-sm">
                <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                  {tx("Address (optional)")}
                </summary>
                <div className="mt-3 grid gap-1.5">
                  <Label htmlFor="open-model-address">{tx("Address")}</Label>
                  <Input
                    id="open-model-address"
                    autoComplete="off"
                    placeholder={preset.baseUrl}
                    value={baseUrl}
                    onChange={(event) => changeBaseUrl(event.target.value)}
                  />
                </div>
              </details>
            ) : null}

            {preset ? (
              <div className="grid gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <Label render={<span />}>{tx("Models")}</Label>
                  {local ? (
                    <span className="text-xs text-muted-foreground">
                      {tx("Leave all unchecked to use every model the runtime lists.")}
                    </span>
                  ) : null}
                </div>
                <OpenModelSelector
                  key={preset.id}
                  label={tx("Models")}
                  models={list?.models ?? []}
                  selected={selected}
                  onChange={changeSelection}
                  loading={loading}
                  message={keyInvalid ? null : (list?.message ?? null)}
                  onRetry={() => void load(preset, key, baseUrl)}
                />
              </div>
            ) : null}

            {!canManage ? (
              <p role="status" className="text-xs text-muted-foreground">
                {tx("This device cannot change providers on that machine.")}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" disabled={saving} onClick={onBack ?? close}>
            {onBack ? tx("Back") : tx("Cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={!canSave}>
            {saving ? tx("Adding…") : tx("Add model")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
