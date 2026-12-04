import {
  MOD_NAME_PATTERN,
  ModProposalScope,
  OrchestratorMcpFailure,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as StudioMods from "../../../mods/StudioMods.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

export const ModsToolkit = Toolkit.make(
  Tool.make("mod_propose", {
    failure: OrchestratorMcpFailure,
    failureMode: "return" as const,
    dependencies: [
      StudioMods.StudioMods,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      'Propose a SpecWithCode mod: a small sandboxed customization of the workbench (palette commands, a sidebar status, toasts, a pane beside the chat). Pass the mod\'s name, its manifest (the contents of mod.json: name, version, main, optional description and permissions) and the source of its one module, plain JavaScript that exports register(on). The files are checked first. When they are not a loadable mod, status is "invalid" and problems says why: nothing was written and no card is shown, so fix them and call again. Otherwise the mod is saved on this machine as pending, replacing an earlier proposal of the same name, and one approval card is shown in this thread with the mod\'s description, each permission in words and the SHA-256 of its files. Nothing runs before a person approves that exact hash on the card; you cannot approve it, and neither can a routine or Full access. Returns at once with status "asked": end your turn, and the person\'s answer arrives as your next message. Never say the mod is approved or running before that answer says so. Ask only for the permissions the mod uses.',
    parameters: Schema.Struct({
      name: Schema.String.check(Schema.isPattern(MOD_NAME_PATTERN)).annotate({
        description:
          "Lowercase letters, digits and dashes, starting with a letter. Must equal the manifest's name.",
      }),
      manifest: Schema.Record(Schema.String, Schema.Unknown).annotate({
        description:
          'The mod.json object, such as {"name":"my-mod","version":"0.1.0","description":"One line","main":"./register.js","permissions":["threads:read"]}.',
      }),
      source: Schema.String.annotate({
        description:
          "The module named by manifest.main: one plain JavaScript file with no imports, at most 256 KB, exporting register(on).",
      }),
      scope: ModProposalScope.annotate({
        description:
          '"machine" saves the mod for this machine. "project" (shared in the project\'s repository) is not available yet.',
      }),
    }),
    success: Schema.Unknown,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false),
);
