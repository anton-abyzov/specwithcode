import { definePlugin } from "@oxlint/plugins";

import namespaceNodeImports from "./rules/namespace-node-imports.ts";
import noGlobalProcessRuntime from "./rules/no-global-process-runtime.ts";
import noHermesUnsupportedApis from "./rules/no-hermes-unsupported-apis.ts";
import noInlineSchemaCompile from "./rules/no-inline-schema-compile.ts";
import noManualEffectRuntimeInTests from "./rules/no-manual-effect-runtime-in-tests.ts";
import noMobileUniwindThemeEscapeHatches from "./rules/no-mobile-uniwind-theme-escape-hatches.ts";
import noNativeTitleTooltip from "./rules/no-native-title-tooltip.ts";
import noRawMcpRegistration from "./rules/no-raw-mcp-registration.ts";
import noTestInLoop from "./rules/no-test-in-loop.ts";
import noRpcPermissionBypass from "./rules/no-rpc-permission-bypass.ts";
import noPollingLoopInTests from "./rules/no-polling-loop-in-tests.ts";
import noRealTimeWaitInTests from "./rules/no-real-time-wait-in-tests.ts";
import noTestTimeoutOrRetry from "./rules/no-test-timeout-or-retry.ts";
import noUnreasonedSkip from "./rules/no-unreasoned-skip.ts";
import noWallClockInTests from "./rules/no-wall-clock-in-tests.ts";
import noUnscopedHas from "./rules/no-unscoped-has.ts";
import preferCatchTags from "./rules/prefer-catch-tags.ts";
import requireSuppressionReason from "./rules/require-suppression-reason.ts";

export default definePlugin({
  meta: {
    name: "studio",
  },
  rules: {
    "namespace-node-imports": namespaceNodeImports,
    "no-global-process-runtime": noGlobalProcessRuntime,
    "no-hermes-unsupported-apis": noHermesUnsupportedApis,
    "no-inline-schema-compile": noInlineSchemaCompile,
    "no-manual-effect-runtime-in-tests": noManualEffectRuntimeInTests,
    "no-mobile-uniwind-theme-escape-hatches": noMobileUniwindThemeEscapeHatches,
    "no-native-title-tooltip": noNativeTitleTooltip,
    "no-raw-mcp-registration": noRawMcpRegistration,
    "no-test-in-loop": noTestInLoop,
    "no-rpc-permission-bypass": noRpcPermissionBypass,
    "no-polling-loop-in-tests": noPollingLoopInTests,
    "no-real-time-wait-in-tests": noRealTimeWaitInTests,
    "no-test-timeout-or-retry": noTestTimeoutOrRetry,
    "no-unreasoned-skip": noUnreasonedSkip,
    "no-wall-clock-in-tests": noWallClockInTests,
    "no-unscoped-has": noUnscopedHas,
    "prefer-catch-tags": preferCatchTags,
    "require-suppression-reason": requireSuppressionReason,
  },
});
