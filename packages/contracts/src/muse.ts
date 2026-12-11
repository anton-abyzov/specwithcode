import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export const MuseSettings = Schema.Struct({
  enabled: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
    Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
  ),
  binaryPath: Schema.String.pipe(
    Schema.withDecodingDefault(Effect.succeed("muse")),
    Schema.annotate({
      title: "Binary Path",
      description:
        "Official Muse Code CLI path. Install from dev.meta.ai/docs/muse-code and sign in with muse, then refresh. Wonder Full needs Power or Maximum Usage. Check Contributor mode in Muse settings before sending private code.",
    }),
  ),
  // The generic settings form has no list control yet, so the field is
  // hidden there; it is kept in settings.json and read by the server. The
  // path is `providerInstances.<id>.config.trustedWorkspaceRoots`
  // (docs/studio/skills.md).
  trustedWorkspaceRoots: Schema.Array(Schema.String).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
    Schema.annotateKey({
      title: "Folders Muse may trust",
      description:
        "Muse loads skills, rules, hooks and plugin config from a thread folder only when it is one of these folders or inside one. Leave empty to keep every folder untrusted.",
      providerSettingsForm: { hidden: true },
    }),
  ),
}).pipe(
  Schema.annotate({
    providerSettingsFormSchema: { order: ["binaryPath", "trustedWorkspaceRoots"] },
  }),
);
export type MuseSettings = typeof MuseSettings.Type;
