# Updates headless fixture

Renders `Settings > Machines > Updates` from the app's own components: this Mac's update switches (`UpdatePreferencesSection`) with its update card, then three other machines' cards (`ManagedUpdatesSection`), each with the real "Pause running work for updates" and "Include pre-releases" rows. Server state, the desktop shell (`window.desktopBridge`), the router and the settings row layout are in-memory stand-ins in `mocks.tsx`. Machines and versions are fictional.

"Include pre-releases" appears in four states:

| Card          | State                                                                    |
| ------------- | ------------------------------------------------------------------------ |
| This Mac      | On, running 1.2.6, which the feed lists as a pre-release: the note shows |
| Office Mac    | Off, the default                                                         |
| Build box     | On                                                                       |
| Old Linux box | Its Persi predates the setting: off, disabled, with the reason           |

Build, then verify (Node 22):

```sh
node node_modules/vite-plus/bin/vp build --config apps/web/tests/update-surface/vite.config.ts
node apps/web/tests/update-surface/verify.mjs /absolute/report-dir
```

The verifier always runs headless, serves only the built fixture and aborts every other request. It checks the switch states, the help text, the notes, the unsupported reason, that the switch lines up with the pause switch, that turning it off on this Mac starts an app and a service check, and that changing another machine starts none. It writes `update-surface-light.png` and `update-surface-dark.png` to the report directory, which must be absolute and outside the repository.

It proves the rendering and the calls the card makes. It does not prove that a machine saves the setting or that an updater honors it.
