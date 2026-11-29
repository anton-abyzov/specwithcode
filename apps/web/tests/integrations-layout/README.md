# Integrations layout gate

A headless check of Settings > Integrations: the four real tabs (Agent access, MCP servers, Devices, Preview and recording) and the guided add after a pasted address.

It runs at 360, 390, 560, 728, 1100 and 1600 px, light and dark, in English, German and Russian, and reports:

- an element wider than its container or the window, and sideways scroll
- a clipped label
- text under 12 px
- text contrast under 4.5 to 1
- a button or link under 32 px tall
- a control Tab never reaches, or one that takes focus without being a control
- a control marked disabled that still takes focus

A disabled control is exempt from the contrast and reach checks only when it is really disabled: a native disabled control, an inert region, or a built control with `aria-disabled="true"` that takes no focus.

It also asserts that no tab is taller than 1,800 px in a 560 by 800 window. Before measuring, it plants one defect of each kind and fails if any goes unseen.

## Run

```sh
node node_modules/vite-plus/bin/vp build --config apps/web/tests/integrations-layout/vite.config.ts
node apps/web/tests/integrations-layout/verify.mjs /absolute/evidence-dir-outside-the-checkout
```

`LAYOUT_ONLY=mcp,devices` limits the run to the named views (`access`, `mcp`, `mcp-add`, `devices`, `preview`).

## Limits

- The tabs are the app's own components over fixture data: two machines, one server, device steps for a Mac whose developer tools point away from Xcode and an Android SDK with missing tools. Commands are refused, so states that follow a save, a review or a device check are not measured here; `apps/web/tests/guided-add` covers the guided add's later steps.
- Contrast is measured against flat fills. Text over a gradient or an image is not judged.
- The window is a desktop browser. Rows only the desktop app shows read "Only available in the desktop app."
