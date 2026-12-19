# Persi

Independent, MIT-licensed workbench for native coding agents. SpecWeave owns portable intent, claims and handoffs; the app owns sessions and control on each machine.

## Rules

- Public repository: never commit secrets, personal paths, machine names, customer data or private reports; keep them under `~/.specwithcode` or another folder outside the repository.
- Third-party code keeps its own license. Keep `THIRD_PARTY_NOTICES.md` and the notices in Settings complete; `node scripts/studio-brand-audit.mjs` checks it.
- In anything a person reads, say Persi, then "the app"; never "Studio". Code identifiers stay literal (`docs/studio/naming.md`).
- `.repos/` holds read-only reference trees: never edit, import, package or bulk-transform them.
- Production runs on Node 22.20.0 with pnpm 11.10.0; some builds need a separately scoped Node 24. Never change shared toolchains or provider installs to fix a build.
- Tests never touch live stores, credential folders or OAuth tokens: use a new private test home and a scratch repository. A check that must drive the live app creates its project with `origin: "automated"` and deletes it after.
- Never open, copy or delete a running service's database (`userdata/statev2.sqlite`, `-wal`, `-shm`), not even read-only; use `specweave-studio db query` or `db snapshot`. Server code never opens those files through `node:fs` (`docs/operations/live-database.md`).
- Browser checks run headless and save evidence to files outside the repository; a failure never authorizes a headed retry.
- Run the smallest focused test plus the web and server builds your change touches. No repo-wide tests, lint or typecheck unless asked (`docs/operations/heavy-checks.md`).
- Phone availability, restored native sessions and subscription capacity need real outcome evidence; a fixture does not prove them. Record what is unverified as a proof limit.
- Releases: `main` is released by itself every 6 hours (05:07, 11:07, 17:07, 23:07 UTC), so do not request one after a merge. Only for an urgent fix: `bash scripts/release/request-release.sh --by "<thread>" --urgent "<reason>"`. Never choose a version or mark a release stable by hand (`docs/studio/release-train.md`).

- Routine routing lives in `apps/server/src/scheduledTasks/ScheduledTaskProviderRoute.ts`. Keep pre-dispatch and automatic continuation billing checks aligned. Test a reused thread, a held queue and a quiet guard with synthetic providers.

## Architecture

- Keep Resolve deterministic. Only a direct, authorized user action can settle held work. Preserve queued messages across reload, Reopen and scheduled deliveries. Show any refusal in the originating thread.

WebSocket request -> command -> pure orchestrator -> events -> atomic sink (events, projections, receipts, outbox) -> effect worker does I/O and feeds results back as commands.

- Mutations use `createEnvironmentRpcCommand`; protected methods go in `CLIENT_GUARDED_RPC_SCOPES`; the destination machine checks grants at execution. Test both the UI gate and the server refusal.
- Read `docs/internals/effect-services.md` before adding an Effect service.
- In tests, drain `OrchestrationEffectWorkerV2` or await a persisted event; never sleep. Commit a test only when it clears the keep bar in `docs/internals/testing.md`; proof of a fix goes in the PR.
- Keep same-origin routing; never bake localhost `VITE_HTTP_URL`/`VITE_WS_URL` into a remote bundle.
- UI text, sizes, corners and colours come from the tokens in `docs/studio/design-guidelines.md`.
- Require manual acceptance only when the user or the increment's acceptance criteria ask for it.

## Commands

| Check                       | Command                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| MCP in provider sessions    | `node node_modules/vite-plus/bin/vp test run AntigravityAdapterV2.test CursorAdapterV2.test AcpRegistryAdapterV2.test`   |
| MCP servers and sign-in     | `node node_modules/vite-plus/bin/vp test run apps/web/src/components/connections/ apps/server/src/project/connections/`  |
| Web typecheck               | `node node_modules/typescript/bin/tsc --noEmit --project apps/web/tsconfig.json`                                         |
| Server typecheck            | `node node_modules/typescript/bin/tsc --noEmit --project apps/server/tsconfig.json`                                      |
| Web build (from `apps/web`) | `node ../../node_modules/vite-plus/bin/vp build`                                                                         |
| Server build                | `node apps/server/scripts/cli.ts build`                                                                                  |
| Chart fences and fallback   | `node node_modules/vite-plus/bin/vp test run apps/web/src/components/ChatMarkdown.output.test.tsx`                       |
| Coordinator on iOS (Xcode)  | `swift test --package-path apps/ios/SWCKit --filter Coordinator`                                                         |
| Jarvis Guide in Chrome      | `node node_modules/vite-plus/bin/vp test run apps/server/src/browserExtension/jarvisGuide.browser.test.ts`               |
| Persi Jarvis talk shortcut  | `node node_modules/vite-plus/bin/vp test run apps/desktop/src/liveAgent/liveAgent.test.ts`                               |
| Personal chat boundary      | `node node_modules/vite-plus/bin/vp test run apps/server/src/mcp/personalChatBoundary.test.ts`                           |
| One test file               | `node node_modules/vite-plus/bin/vp test run <file>`                                                                     |
| Skill evals                 | `node node_modules/vite-plus/bin/vp test run apps/server/src/skillEvals apps/web/src/components/skills/SkillEval`        |
| Project conversation        | `node node_modules/vite-plus/bin/vp test run apps/web/src/components/studio/ProjectAgent.test.tsx`                       |
| Project call on macOS       | `node node_modules/vite-plus/bin/vp test run apps/desktop/src/window/ProjectCall.test.ts`                                |
| Persi Jarvis model checks   | `node node_modules/vite-plus/bin/vp test run apps/server/src/liveAgent/LiveAgentRouteCheck.test.ts`                      |
| Persi Jarvis local speech   | `bash native/live-control/tests/check.sh localspeech`                                                                    |
| Live Control on macOS       | `bash native/live-control/tests/check.sh all`                                                                            |
| Machine resources           | `node node_modules/vite-plus/bin/vp test run apps/server/src/resourceTelemetry apps/web/src/components/machineResources` |
| Live Control stage timings  | `bash native/live-control/tests/check.sh bench`                                                                          |

For the Jarvis Guide browser test, set `STUDIO_TEST_HEADLESS_SHELL` to the headless Chromium executable and `JARVIS_EVIDENCE` to a private folder for the screenshot.

The thread activity fixture builds with `node node_modules/vite-plus/bin/vp build --config apps/web/tests/skills-used/vite.config.ts`. Check it headless with `node apps/web/tests/skills-used/verify.mjs <absolute-evidence-directory>`.

Headless fixtures and live verifiers: `docs/operations/checks.md`. Working copies: `docs/operations/worktree-cleanup.md`. Runtime identity and defaults: `docs/operations/development.md`.
