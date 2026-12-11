import type { OpenModelListEntry } from "@specweave-studio/contracts";
import { useState } from "react";

import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { Button, InlineButton } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Spinner } from "../ui/spinner";
import {
  addCustomOpenModel,
  formatOpenModelContext,
  formatOpenModelPrice,
  makeDefaultOpenModel,
  toggleOpenModel,
  visibleOpenModels,
} from "./openModelSelector.logic";

/**
 * A searchable, multi-select list of a vendor's models for the Add open model
 * dialog. The first checked model is the instance's default. Presentational:
 * the dialog owns the list, the request and the selection.
 */
export function OpenModelSelector({
  models,
  selected,
  onChange,
  loading,
  message,
  onRetry,
  label,
}: {
  readonly models: ReadonlyArray<OpenModelListEntry>;
  /** Checked ids, default first. */
  readonly selected: ReadonlyArray<string>;
  readonly onChange: (selected: ReadonlyArray<string>) => void;
  readonly loading: boolean;
  /** Why the live list is not shown (the bundled list is), with Retry. */
  readonly message: string | null;
  readonly onRetry: () => void;
  readonly label: string;
}) {
  const tx = useTx();
  const [search, setSearch] = useState("");
  const [customId, setCustomId] = useState("");
  const rows = visibleOpenModels(models, selected, search);
  const defaultId = selected[0];
  const addCustom = () => {
    const next = addCustomOpenModel(selected, customId);
    if (next !== selected) onChange(next);
    setCustomId("");
  };

  return (
    <div className="grid gap-2">
      <Input
        type="search"
        size="sm"
        aria-label={tx("Search models")}
        placeholder={tx("Search models")}
        autoComplete="off"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      />
      <div
        role="group"
        aria-label={label}
        aria-busy={loading}
        className="max-h-52 overflow-y-auto rounded-lg bg-card ring-1 ring-black/5 dark:bg-white/3 dark:ring-white/5"
      >
        {rows.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            {loading
              ? tx("Loading models…")
              : search.trim()
                ? tx("No models match your search.")
                : tx("No models listed. Add one by its ID below.")}
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {rows.map((model) => {
              const checked = selected.includes(model.id);
              const isDefault = model.id === defaultId;
              const context = formatOpenModelContext(model.contextLength);
              const price = formatOpenModelPrice(model);
              const inputId = `open-model-option-${model.id}`;
              return (
                <li
                  key={model.id}
                  data-open-model-option={model.id}
                  className={cn(
                    "flex items-center gap-3 px-3 py-1.5 hover:bg-muted/60 dark:hover:bg-white/4",
                    checked && "bg-primary/4 dark:bg-primary/8",
                  )}
                >
                  <label htmlFor={inputId} className="flex min-w-0 flex-1 items-center gap-3">
                    <Checkbox
                      id={inputId}
                      checked={checked}
                      onCheckedChange={() => onChange(toggleOpenModel(selected, model.id))}
                    />
                    <span className="grid min-w-0 flex-1 cursor-pointer">
                      <span className="truncate text-sm font-medium text-foreground">
                        {model.name ?? model.id}
                      </span>
                      <span className="flex min-w-0 font-mono text-2xs text-muted-foreground">
                        <MiddleTruncate value={model.id} />
                      </span>
                    </span>
                  </label>
                  <span className="flex shrink-0 items-center gap-2 text-2xs text-muted-foreground tabular-nums">
                    {context ? <span>{context}</span> : null}
                    {price ? <span className="hidden sm:inline">{price}</span> : null}
                    {isDefault ? (
                      <span className="rounded-sm bg-primary/10 px-1.5 py-0.5 font-medium text-primary dark:bg-primary/20">
                        {tx("Default")}
                      </span>
                    ) : checked ? (
                      <InlineButton
                        tone="muted"
                        onClick={() => onChange(makeDefaultOpenModel(selected, model.id))}
                      >
                        {tx("Make default")}
                      </InlineButton>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground">
        {loading ? (
          <>
            <Spinner size="xs" tone="muted" />
            <span>{tx("Loading models…")}</span>
          </>
        ) : message ? (
          <>
            <span className="min-w-0 flex-1">{message}</span>
            <InlineButton tone="muted" onClick={onRetry}>
              {tx("Retry")}
            </InlineButton>
          </>
        ) : (
          <span>
            {selected.length > 1
              ? tx("{count} models checked. The default runs new threads.", {
                  count: selected.length,
                })
              : tx("Check the models to add. The first one is the default.")}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Input
          size="sm"
          aria-label={tx("Custom model ID")}
          placeholder={tx("Custom model ID, such as vendor/model")}
          autoComplete="off"
          value={customId}
          onChange={(event) => setCustomId(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            addCustom();
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={customId.trim().length === 0}
          onClick={addCustom}
        >
          {tx("Add")}
        </Button>
      </div>
    </div>
  );
}
