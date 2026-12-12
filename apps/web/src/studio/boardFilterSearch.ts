import { BOARD_WORK_KINDS } from "@specweave-studio/shared/specweaveIncrement";

export const WORK_KINDS = ["all", ...BOARD_WORK_KINDS] as const;
export const STATUSES = ["all", "pending", "active", "in-review", "needs-you", "done"] as const;
export interface BoardFilterSearch {
  readonly kind?: (typeof WORK_KINDS)[number] | undefined;
  readonly status?: (typeof STATUSES)[number] | undefined;
}
export function boardFilterSearch(raw: { kind?: unknown; status?: unknown }): BoardFilterSearch {
  const kind = WORK_KINDS.find((value) => value === raw.kind);
  const status = STATUSES.find((value) => value === raw.status);
  return { ...(kind && { kind }), ...(status && { status }) };
}
