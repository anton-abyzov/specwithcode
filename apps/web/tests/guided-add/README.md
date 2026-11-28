# Guided add of an MCP server fixture

Build from the repository root with `node node_modules/vite-plus/bin/vp build --config apps/web/tests/guided-add/vite.config.ts`, then run `node apps/web/tests/guided-add/verify.mjs /absolute/external/evidence-directory`.

The fixture renders the production add card with fictional machines and mock answers. It never reads a configuration file and never reaches a machine or a vendor; the runner fails on any request that leaves the fixture.

It captures light and dark at 1440 and 390 wide: the paste box with the catalog, the summary with every other machine unticked and each disabled machine's reason, the review with each machine's own files and one refused machine, and the result rows with one Undo per machine and the sign-in commands. It also checks that the machines that cannot be ticked received no call.

This fixture does not establish a real write to a tool's configuration, a sign-in, or that a thread sees the server.
