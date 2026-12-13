import * as Schema from "effect/Schema";

// Control messages only. File bytes use the trace-redacted chunk tool.
export const BulkParameters = Schema.Struct({ request: Schema.String });
export const BulkResult = Schema.Struct({ answer: Schema.String });
