import {
  RELAY_ADMIN_ACCOUNT_SORTS,
  RELAY_ADMIN_PLANS,
  type RelayAdminAccountSort,
} from "@specweave-studio/contracts/relayAdmin";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  ADMIN_FILTER_FIELDS,
  type AdminAccountsView,
  type AdminFilterField,
  FIELD_PHRASES,
  PLAN_PHRASES,
  readDates,
  readRange,
  SORT_PHRASES,
  typedBound,
  viewChips,
  viewFilters,
  viewWith,
  viewWithoutFilters,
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
              onClick={() => onApply("yes")}
            >
              {tx("Founders only")}
            </Button>
            <Button
              size="xs"
              variant={view.founder === "no" ? "default" : "outline"}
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

/** "Add filter", or editing one chip: a field list first, then that field's editor. */
function FilterPopover({
  view,
  editing,
  onEditingChange,
  onViewChange,
}: {
  readonly view: AdminAccountsView;
  readonly editing: AdminFilterField | "menu" | null;
  readonly onEditingChange: (editing: AdminFilterField | "menu" | null) => void;
  readonly onViewChange: (view: AdminAccountsView) => void;
}) {
  const tx = useTx();
  return (
    <Popover
      open={editing !== null}
      onOpenChange={(open) => onEditingChange(open ? (editing ?? "menu") : null)}
    >
      <PopoverTrigger render={<Button size="xs" variant="outline" type="button" />}>
        <PlusIcon aria-hidden />
        {tx("Add filter")}
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="start" width="md">
        {editing === "menu" ? (
          <div className="grid gap-1" role="list">
            {ADMIN_FILTER_FIELDS.map((field) => (
              <Button
                key={field}
                className="justify-start"
                size="sm"
                variant="outline"
                role="listitem"
                onClick={() => onEditingChange(field)}
              >
                {tx(FIELD_PHRASES[field])}
              </Button>
            ))}
          </div>
        ) : editing !== null ? (
          <div className="space-y-3">
            <p className="text-sm font-medium text-foreground">{tx(FIELD_PHRASES[editing])}</p>
            <FieldEditor
              key={editing}
              field={editing}
              view={view}
              onApply={(value) => {
                onViewChange(viewWith(view, editing, value));
                onEditingChange(null);
              }}
            />
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

/**
 * The Accounts section's one Filters row: each filter a chip that opens its
 * editor or is removed with its ×, "Add filter", the sort, and how many
 * accounts match on the relay (not only the pages loaded).
 */
export function ConnectAdminFilters({
  view,
  total,
  locale,
  onViewChange,
}: {
  readonly view: AdminAccountsView;
  /** Matches over every page; null while unknown. */
  readonly total: number | null;
  readonly locale: string | undefined;
  readonly onViewChange: (view: AdminAccountsView) => void;
}) {
  const tx = useTx();
  const [editing, setEditing] = useState<AdminFilterField | "menu" | null>(null);
  const chips = viewChips(tx, view, (date) => formatViewDate(date, locale));
  const sort = view.by ?? "first_seen";
  const order = view.dir ?? "desc";
  const OrderIcon = order === "desc" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <div
      className="flex flex-wrap items-center gap-1.5 px-3 pb-3 sm:px-4"
      data-testid="connect-admin-filters"
    >
      <span className={`${MUTED} me-1 font-medium`}>{tx("Filters")}</span>
      {chips.map((chip) => (
        <span
          key={chip.field}
          className="inline-flex h-7 items-center gap-0.5 rounded-md border border-input bg-background ps-2 pe-0.5 text-sm text-foreground sm:h-6 sm:text-xs dark:bg-input/32"
        >
          <button
            type="button"
            className="outline-none hover:underline focus-visible:underline"
            onClick={() => setEditing(chip.field)}
          >
            {chip.label}
          </button>
          <button
            type="button"
            className="rounded-sm p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={tx("Remove filter {name}", { name: chip.label })}
            onClick={() => onViewChange(viewWith(view, chip.field, undefined))}
          >
            <XIcon className="size-3" aria-hidden />
          </button>
        </span>
      ))}
      <FilterPopover
        view={view}
        editing={editing}
        onEditingChange={setEditing}
        onViewChange={onViewChange}
      />
      {viewFilters(view) ? (
        <Button size="xs" variant="outline" onClick={() => onViewChange(viewWithoutFilters(view))}>
          {tx("Clear filters")}
        </Button>
      ) : null}
      <span className="ms-auto flex items-center gap-1.5">
        {total !== null ? (
          <span className={`${MUTED} tabular-nums`} role="status">
            {tx("Matching accounts: {count}", { count: total })}
          </span>
        ) : null}
        <Select
          value={sort}
          onValueChange={(value) => {
            if (value === null) return;
            onViewChange(viewWith(view, "by", value as RelayAdminAccountSort));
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
            onViewChange(
              viewWith(viewWith(view, "by", sort), "dir", order === "desc" ? "asc" : "desc"),
            )
          }
        >
          <OrderIcon aria-hidden />
        </Button>
      </span>
    </div>
  );
}
