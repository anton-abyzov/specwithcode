/**
 * Listing an open-model vendor's models from the target machine with the key
 * the person typed (increment 1775). The key travels in the request only: the
 * server never logs it, never puts it in error text and never returns it.
 *
 * @module openModels
 */
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString, TrimmedString } from "./baseSchemas.ts";

export const OpenModelListInput = Schema.Struct({
  presetId: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  /**
   * The person's key for a keyed vendor; ignored by local runtimes. No length
   * check, so a decode failure can never echo the key back in its message.
   */
  key: Schema.optionalKey(Schema.String),
  /** Another address for a local runtime; keyed vendors always use their own host. */
  baseUrl: Schema.optionalKey(TrimmedString.check(Schema.isMaxLength(2_048))),
});
export type OpenModelListInput = typeof OpenModelListInput.Type;

export const OpenModelListEntry = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  name: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  contextLength: Schema.optionalKey(Schema.Number),
  /** USD per million input tokens, when the vendor publishes it. */
  inputPricePerMillion: Schema.optionalKey(Schema.Number),
  /** USD per million output tokens, when the vendor publishes it. */
  outputPricePerMillion: Schema.optionalKey(Schema.Number),
});
export type OpenModelListEntry = typeof OpenModelListEntry.Type;

const OpenModelListSource = Schema.Literals(["live", "bundled"]);

const OpenModelKeyStatus = Schema.Literals(["valid", "invalid", "unverified"]);
export type OpenModelKeyStatus = typeof OpenModelKeyStatus.Type;

export const OpenModelListResult = Schema.Struct({
  source: OpenModelListSource,
  keyStatus: OpenModelKeyStatus,
  message: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1_024))),
  models: Schema.Array(OpenModelListEntry),
});
export type OpenModelListResult = typeof OpenModelListResult.Type;
