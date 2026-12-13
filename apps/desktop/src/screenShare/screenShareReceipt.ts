// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- One small append-only log file next to the app's other logs, outside any Effect fiber.
/**
 * What a view measured (1519), kept on the viewing machine in
 * `logs/screen-share-sessions.ndjson`: one line per view, numbers and states
 * only. The file is capped; past the cap the old file becomes `.1`.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { ScreenShareViewReceipt } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";

export const SCREEN_SHARE_RECEIPTS_FILE = "screen-share-sessions.ndjson";
export const SCREEN_SHARE_RECEIPTS_MAX_BYTES = 512 * 1024;
const MAX_BYTES = SCREEN_SHARE_RECEIPTS_MAX_BYTES;

const decodeReceipt = Schema.decodeUnknownOption(ScreenShareViewReceipt);

/** The receipt as the app keeps it, or null for anything that is not one. */
export const receiptLine = (value: unknown, at: Date): string | null => {
  const receipt = decodeReceipt(value);
  if (receipt._tag === "None") return null;
  const line = JSON.stringify({ at: at.toISOString(), ...receipt.value });
  return line.length <= 4_096 ? line : null;
};

/** Whether a value is a receipt the app would keep: checked when a view notes one. */
export const isKeptReceipt = (value: unknown): boolean => receiptLine(value, new Date(0)) !== null;

/** Appends one line; a write that fails loses only the receipt. */
export const appendReceipt = (logDir: string, value: unknown, at = new Date()): boolean => {
  const line = receiptLine(value, at);
  if (line === null) return false;
  try {
    NodeFS.mkdirSync(logDir, { recursive: true });
    const file = NodePath.join(logDir, SCREEN_SHARE_RECEIPTS_FILE);
    const size = NodeFS.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    const bytes = `${line}\n`;
    if (size > 0 && size + Buffer.byteLength(bytes) > MAX_BYTES)
      NodeFS.renameSync(file, `${file}.1`);
    NodeFS.appendFileSync(file, bytes, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
};
