import {
  RELAY_ADMIN_ACCOUNT_SORTS,
  RELAY_ADMIN_PLANS,
  type RelayAdminAccountSort,
} from "@specweave-studio/contracts/relayAdmin";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  CheckIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, type RefObject, useId, useLayoutEffect, useRef, useState } from "react";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { cn } from "~/lib/utils";
import {
  ADMIN_FILTER_FIELDS,
  type AdminAccountsView,
  type AdminFilterField,
  FIELD_PHRASES,
  parseAdminAccountsView,
  PLAN_PHRASES,
  QUICK_FILTERS,
  quickFiltersOn,
  readDates,
  readRange,
  SORT_PHRASES,
  typedBound,
  viewChips,
  viewFilters,
  viewWith,
  viewWithoutFilters,
  withQuickFilters,
  writeDates,
  writeRange,
} from "./ConnectAdminFilters.logic";

const MUTED = "text-xs leading-normal text-muted-foreground";
const DAY_PRESETS = [1, 7, 30, 90] as const;

/** A `YYYY-MM-DD` date in the reader's language. */
export function formatViewDate(date: string, locale: string | undefined): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const value = new Date(year, month - 1, day);
  return Number.isNaN(value.getTime())
    ? date
    : new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(value);
}

function RangeEditor({
  value,
  prefix,
  onApply,
}: {
  readonly value: string | undefined;
  readonly prefix?: string;
  readonly onApply: (value: string | undefined) => void;
}) {
  const tx = useTx();
  const current = readRange(value);
  const [min, setMin] = useState(current?.min == null ? "" : String(current.min));
  const [max, setMax] = useState(current?.max == null ? "" : String(current.max));
  const low = typedBound(min);
  const high = typedBound(max);
  const bounds =
    low === "invalid" || high === "invalid" || (low === null && high === null)
      ? null
      : low !== null && high !== null && low > high
        ? null
        : { min: low, max: high };
  const valid = bounds !== null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (bounds !== null) onApply(writeRange(bounds));
  };
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <label className="grid gap-1">
        <span className={MUTED}>{tx("At least")}</span>
        <Input
          className="w-24"
          size="sm"
          inputMode="numeric"
          placeholder={prefix ? `${prefix}1` : "2"}
          value={min}
          onChange={(event) => setMin(event.target.value)}
        />
      </label>
      <label className="grid gap-1">
        <span className={MUTED}>{tx("At most")}</span>
        <Input
          className="w-24"
          size="sm"
          inputMode="numeric"
          value={max}
          onChange={(event) => setMax(event.target.value)}
        />
      </label>
      <Button size="sm" type="submit" disabled={!valid}>
        {tx("Apply")}
      </Button>
    </form>
  );
}

function DatesEditor({
  value,
  onApply,
}: {
  readonly value: string | undefined;
  readonly onApply: (value: string | undefined) => void;
}) {
  const tx = useTx();
  const current = readDates(value);
  const [from, setFrom] = useState(current?.kind === "between" ? (current.from ?? "") : "");
  const [to, setTo] = useState(current?.kind === "between" ? (current.to ?? "") : "");
  const valid = (from !== "" || to !== "") && (from === "" || to === "" || from <= to);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (valid) onApply(writeDates({ kind: "between", from: from || null, to: to || null }));
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {DAY_PRESETS.map((days) => (
          <Button
            key={days}
            size="xs"
            variant={current?.kind === "days" && current.days === days ? "default" : "outline"}
            aria-pressed={current?.kind === "days" && current.days === days}
            onClick={() => onApply(writeDates({ kind: "days", days }))}
          >
            {days === 1 ? tx("last 24 hours") : tx("last {count} days", { count: days })}
          </Button>
        ))}
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
        <label className="grid gap-1">
          <span className={MUTED}>{tx("From")}</span>
          <Input
            size="sm"
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label className="grid gap-1">
          <span className={MUTED}>{tx("To")}</span>
          <Input size="sm" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <Button size="sm" type="submit" disabled={!valid}>
          {tx("Apply")}
        </Button>
      </form>
    </div>
  );
}

function FieldEditor({
  field,
  view,
  onApply,
}: {
  readonly field: AdminFilterField;
  readonly view: AdminAccountsView;
  readonly onApply: (value: string | undefined) => void;
}) {
  const tx = useTx();
  switch (field) {
    case "machines":
    case "phones":
    case "limit":
      return <RangeEditor value={view[field]} onApply={onApply} />;
    case "joined":
    case "seen":
      return <DatesEditor value={view[field]} onApply={onApply} />;
    case "plan":
      return (
        <div className="flex flex-wrap gap-1.5">
          {RELAY_ADMIN_PLANS.map((plan) => (
            <Button
              key={plan}
              size="xs"
              variant={view.plan === plan ? "default" : "outline"}
              aria-pressed={view.plan === plan}
              onClick={() => onApply(plan)}
            >
              {tx(PLAN_PHRASES[plan])}
            </Button>
          ))}
        </div>
      );
    case "founder":
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="xs"
              variant={view.founder === "yes" ? "default" : "outline"}
              aria-pressed={view.founder === "yes"}
              onClick={() => onApply("yes")}
            >
              {tx("Founders only")}
            </Button>
            <Button
              size="xs"
              variant={view.founder === "no" ? "default" : "outline"}
              aria-pressed={view.founder === "no"}
              onClick={() => onApply("no")}
            >
              {tx("Not founders")}
            </Button>
          </div>
          <p className={MUTED}>{tx("Founder number")}</p>
          <RangeEditor
            value={view.founder === "yes" || view.founder === "no" ? undefined : view.founder}
            prefix="#"
            onApply={onApply}
          />
        </div>
      );
  }
}

/** Where focus goes after a change that removes the focused control. */
type FocusTarget = `chip:${AdminFilterField}` | `quick:${AdminFilterField}` | "add" | "first-quick";

/** The view as the filters see it: the route's search also holds Settings scope keys. */
const viewKeyOf = (view: AdminAccountsView) => JSON.stringify(parseAdminAccountsView({ ...view }));

/** The control to focus in what the popover shows: an input, the chosen choice, or a field. */
function firstControlOf(
  root: HTMLElement | null,
  editing: AdminFilterField | "menu" | null,
  lastField: AdminFilterField | null,
): HTMLElement | null {
  if (root === null || editing === null) return null;
  return editing === "menu"
    ? (root.querySelector<HTMLElement>(`[data-field="${lastField ?? ""}"]`) ??
        root.querySelector<HTMLElement>("[data-field]"))
    : (root.querySelector<HTMLElement>("input") ??
        root.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        root.querySelector<HTMLElement>("button[aria-pressed]"));
}

/** "Add filter", or editing one chip: a field list first, then that field's editor with Back. */
function FilterPopover({
  view,
  editing,
  anchor,
  returnFocus,
  onEditingChange,
  onApply,
}: {
  readonly view: AdminAccountsView;
  readonly editing: AdminFilterField | "menu" | null;
  /** The chip being edited, so its editor opens under it; null opens under "Add filter". */
  readonly anchor: Element | null;
  /** Where focus goes when the popover closes without a change. */
  readonly returnFocus: () => HTMLElement | boolean | null;
  readonly onEditingChange: (editing: AdminFilterField | "menu" | null) => void;
  readonly onApply: (field: AdminFilterField, value: string | undefined) => void;
}) {
  const tx = useTx();
  const body = useRef<HTMLDivElement | null>(null);
  const [lastField, setLastField] = useState<AdminFilterField | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const byTrigger = useRef(false);
  // Each open starts on the first field.
  if (editing === null && lastField !== null) setLastField(null);
  // The first control of what the popover now shows: an input, the chosen
  // choice, or the field the owner came Back from.
  const firstControl = () => firstControlOf(body.current, editing, lastField);

  // Opening focuses through `initialFocus`; moving between the list and an editor focuses here.
  useLayoutEffect(() => {
    firstControlOf(body.current, editing, lastField)?.focus();
  }, [editing, lastField]);
  return (
    <Popover
      open={editing !== null}
      onOpenChange={(open, details) => {
        byTrigger.current = !open && details.reason === "trigger-press";
        if (!open && details.reason === "escape-key") {
          // Base UI skips its own return when the popover reopened inside its close
          // animation (a click from one chip straight to another), so focus here.
          const target = returnFocus();
          const element = target === true ? trigger.current : target;
          if (element instanceof HTMLElement) element.focus();
        }
        onEditingChange(open ? (editing ?? "menu") : null);
      }}
    >
      <PopoverTrigger
        ref={trigger}
        render={<Button size="xs" variant="outline" type="button" data-focus="add" />}
      >
        <PlusIcon aria-hidden />
        {tx("Add filter")}
      </PopoverTrigger>
      <PopoverPopup
        side="bottom"
        align="start"
        width="md"
        anchor={anchor ?? undefined}
        initialFocus={() => firstControl() ?? true}
        // Closing with "Add filter" keeps focus on it, even from a chip's editor.
        finalFocus={() => (byTrigger.current ? true : returnFocus())}
      >
        <div ref={body}>
          {editing === "menu" ? (
            <div className="grid gap-1">
              <PopoverTitle className="sr-only">{tx("Add filter")}</PopoverTitle>
              {ADMIN_FILTER_FIELDS.map((field) => (
                <Button
                  key={field}
                  className="justify-start"
                  size="sm"
                  variant="outline"
                  data-field={field}
                  onClick={() => {
                    setLastField(field);
                    onEditingChange(field);
                  }}
                >
                  {tx(FIELD_PHRASES[field])}
                </Button>
              ))}
            </div>
          ) : editing !== null ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setLastField(editing);
                    onEditingChange("menu");
                  }}
                >
                  <ArrowLeftIcon aria-hidden />
                  {tx("Back")}
                </Button>
                <PopoverTitle>{tx(FIELD_PHRASES[editing])}</PopoverTitle>
              </div>
              <FieldEditor
                key={editing}
                field={editing}
                view={view}
                onApply={(value) => onApply(editing, value)}
              />
            </div>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/**
 * The Accounts section's filters: one click for the common questions (each a
 * pressed toggle while on), a chip for every other filter that opens its
 * editor or is removed with its ×, "Add filter" for the rest, Clear filters,
 * the sort, and how many accounts match on the relay (not only the pages loaded).
 */
export function ConnectAdminFilters({
  view,
  total,
  loading = false,
  locale,
  onViewChange,
  clearRef,
}: {
  readonly view: AdminAccountsView;
  /** Matches over every page; null while unknown. */
  readonly total: number | null;
  /** The list is being read again: the last count stays, marked busy. */
  readonly loading?: boolean;
  readonly locale: string | undefined;
  readonly onViewChange: (view: AdminAccountsView) => void;
  /** Set to this row's Clear filters, for the empty list's own button. */
  readonly clearRef?: RefObject<(() => void) | null>;
}) {
  const tx = useTx();
  const labelId = useId();
  const container = useRef<HTMLDivElement | null>(null);
  const chipLabel = useRef<HTMLElement | null>(null);
  const applied = useRef(false);
  const [editing, setEditing] = useState<AdminFilterField | "menu" | null>(null);
  const [anchorField, setAnchorField] = useState<AdminFilterField | null>(null);
  // The chip element itself: Base UI repositions only when the anchor value changes.
  const [anchor, setAnchor] = useState<Element | null>(null);
  const pending = useRef<{
    readonly key: string;
    readonly targets: ReadonlyArray<FocusTarget>;
  } | null>(null);
  // The count keeps its last number while the list reads again, so it never
  // disappears and the sort beside it never moves.
  const [lastTotal, setLastTotal] = useState(total);
  if (total !== null && total !== lastTotal) setLastTotal(total);
  else if (total === null && !loading && lastTotal !== null) setLastTotal(null);
  // A failed read shows no count rather than the last view's.
  const shownTotal = total ?? (loading ? lastTotal : null);

  const viewKey = viewKeyOf(view);
  /** A change that keeps focus where it is. */
  const changeHere = (next: AdminAccountsView) => {
    pending.current = null;
    onViewChange(next);
  };
  const change = (next: AdminAccountsView, targets: ReadonlyArray<FocusTarget>) => {
    pending.current = { key: viewKeyOf(next), targets };
    onViewChange(next);
  };
  // Once the view the change asked for is on screen, focus the first target that exists.
  useLayoutEffect(() => {
    const wanted = pending.current;
    if (wanted === null || wanted.key !== viewKey) return;
    pending.current = null;
    const root = container.current;
    if (root === null) return;
    for (const target of wanted.targets) {
      const element =
        target === "first-quick"
          ? root.querySelector<HTMLElement>("[data-quick]")
          : root.querySelector<HTMLElement>(`[data-focus="${target}"]`);
      if (element !== null) {
        element.focus();
        return;
      }
    }
  });

  const quickOn = quickFiltersOn(view);
  const chips = viewChips(tx, view, (date) => formatViewDate(date, locale)).filter(
    (chip) => !(quickOn as ReadonlyArray<string>).includes(chip.field),
  );
  const clearFilters = () => change(viewWithoutFilters(view), ["first-quick"]);
  useLayoutEffect(() => {
    if (!clearRef) return;
    clearRef.current = clearFilters;
    return () => {
      clearRef.current = null;
    };
  });
  const sort = view.by ?? "first_seen";
  const order = view.dir ?? "desc";
  const OrderIcon = order === "desc" ? ArrowDownIcon : ArrowUpIcon;

  const openEditor = (
    field: AdminFilterField | "menu" | null,
    chip: AdminFilterField | null,
    chipElement: Element | null,
  ) => {
    // A new open starts fresh, even inside the close animation of the last one.
    if (field !== null) applied.current = false;
    setAnchorField(chip);
    setAnchor(chipElement);
    setEditing(field);
  };

  return (
    <div
      ref={container}
      className="grid gap-2 px-3 pb-3 sm:px-4"
      data-testid="connect-admin-filters"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span id={labelId} className={cn(MUTED, "me-1 font-medium max-sm:sr-only")}>
          {tx("Filters")}
        </span>
        <ToggleGroup
          aria-labelledby={labelId}
          multiple
          loopFocus
          variant="default"
          size="compact"
          className="flex-wrap"
          value={quickOn}
          onValueChange={(next) => changeHere(withQuickFilters(view, next as Array<string>))}
        >
          {QUICK_FILTERS.map((quick) => {
            const on = (quickOn as ReadonlyArray<string>).includes(quick.field);
            const Icon = on ? CheckIcon : PlusIcon;
            return (
              <Toggle
                key={quick.field}
                value={quick.field}
                variant="outline"
                size="compact"
                data-quick={quick.field}
                data-focus={`quick:${quick.field}`}
                title={viewChips(tx, { [quick.field]: quick.value }, (date) => date)[0]?.label}
              >
                <Icon aria-hidden />
                {tx(quick.phrase)}
              </Toggle>
            );
          })}
        </ToggleGroup>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <FilterPopover
          view={view}
          editing={editing}
          anchor={anchor}
          // Applying focuses through `pending`; Escape returns focus to the chip or Add filter.
          returnFocus={() => {
            // The popover finishes closing after an Apply has already moved focus.
            if (applied.current) {
              applied.current = false;
              return false;
            }
            return anchorField !== null ? chipLabel.current : true;
          }}
          // "Add filter" opens under itself; closing keeps the chip so focus can return to it.
          onEditingChange={(next) =>
            next === "menu" && editing === null
              ? openEditor(next, null, null)
              : openEditor(next, anchorField, anchor)
          }
          onApply={(field, value) => {
            const next = viewWith(view, field, value);
            const quick = QUICK_FILTERS.find((entry) => entry.field === field);
            applied.current = true;
            setEditing(null);
            change(next, [
              quick !== undefined && next[field] === quick.value
                ? `quick:${field}`
                : `chip:${field}`,
              "add",
            ]);
          }}
        />
        {chips.map((chip, index) => (
          <span
            key={chip.field}
            data-chip={chip.field}
            className="inline-flex h-7 items-center gap-0.5 rounded-md border border-input bg-background ps-2 pe-0.5 text-sm text-foreground sm:h-6 sm:text-xs dark:bg-input/32"
          >
            <button
              type="button"
              data-focus={`chip:${chip.field}`}
              aria-haspopup="dialog"
              aria-expanded={editing !== null && anchorField === chip.field}
              className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              onClick={(event) => {
                chipLabel.current = event.currentTarget;
                openEditor(chip.field, chip.field, event.currentTarget.closest("[data-chip]"));
              }}
            >
              {chip.label}
            </button>
            <button
              type="button"
              className="rounded-sm p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={tx("Remove filter {name}", { name: chip.label })}
              onClick={() => {
                const after = chips[index + 1]?.field;
                const before = chips[index - 1]?.field;
                change(viewWith(view, chip.field, undefined), [
                  ...(after ? [`chip:${after}` as const] : []),
                  ...(before ? [`chip:${before}` as const] : []),
                  "add",
                ]);
              }}
            >
              <XIcon className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        {viewFilters(view) ? (
          <Button size="xs" variant="outline" onClick={clearFilters}>
            {tx("Clear filters")}
          </Button>
        ) : null}
        <span className="ms-auto flex flex-wrap items-center justify-end gap-1.5">
          <span
            className={cn(MUTED, "tabular-nums", loading && "opacity-60")}
            role="status"
            aria-live="polite"
            aria-busy={loading}
          >
            {shownTotal === null ? "" : tx("Matching accounts: {count}", { count: shownTotal })}
          </span>
          <Select
            value={sort}
            onValueChange={(value) => {
              if (value === null) return;
              changeHere(viewWith(view, "by", value as RelayAdminAccountSort));
            }}
          >
            <SelectTrigger aria-label={tx("Sort accounts by")} className="w-40" size="sm">
              <SelectValue>{tx("Sort: {field}", { field: tx(SORT_PHRASES[sort]) })}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {RELAY_ADMIN_ACCOUNT_SORTS.map((key) => (
                <SelectItem key={key} value={key}>
                  {tx(SORT_PHRASES[key])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Button
            size="icon-xs"
            variant="outline"
            aria-label={order === "desc" ? tx("Descending") : tx("Ascending")}
            title={order === "desc" ? tx("Descending") : tx("Ascending")}
            onClick={() =>
              changeHere(
                viewWith(viewWith(view, "by", sort), "dir", order === "desc" ? "asc" : "desc"),
              )
            }
          >
            <OrderIcon aria-hidden />
          </Button>
        </span>
      </div>
    </div>
  );
}
