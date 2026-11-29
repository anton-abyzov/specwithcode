# Integrations layout gate

A headless check of Settings > Integrations over the app's own tab components.

## Views

| View                                     | What is open                                                        |
| ---------------------------------------- | ------------------------------------------------------------------- |
| `access`, `mcp`, `devices`, `preview`    | each tab, set up for the machine you sit at                         |
| `mcp-remote`, `devices-remote`           | the tab set up for another machine, where actions name that machine |
| `access-view-only`                       | a machine your sign-in may not change                               |
| `mcp-add`                                | the guided add after a pasted address                               |
| `mcp-machine-menu`, `devices-limit-list` | one open popup: the machine menu, the simulator limit list          |

Each view runs at 360, 390, 560, 728, 1100 and 1600 px, light and dark, in English, German and Russian: 396 runs.

## What it reports

- an element wider than its container or the window, a placed element wider than the box it is placed in, and sideways scroll
- a label clipped sideways or from below, and a field whose value or placeholder does not fit
- text under 12 px, in the page and in fields
- text contrast under 4.5 to 1, with every fill and every opacity between the text and the page taken into account; text over an image or a gradient is reported as not measurable
- a button or link under 32 px tall
- a control Tab never reaches, a control that takes focus without saying what it is, a control nothing listens on, a control Enter or Space does nothing on, and a group member the arrow keys never reach
- in an open menu or list, a row the arrow keys never reach, a row nothing listens on, and a row Enter does nothing on
- a control marked disabled that still takes a key

Enter and Space are pressed on every control Tab reaches. The click is counted and stopped before the page sees it, so the page does not change while the keys are tried. Because the click is stopped, the gate also requires that the control has a handler of its own; it does not follow what the handler then does. A link answers to Enter, a tick box to Space, a button to both; a text field and a list are left to the browser.

The only exemption is a control that is off: the native disabled state, a control inside an inert region, or a built control that itself carries `aria-disabled="true"` and is then proven to take no focus and no key. Such a control and its label skip the contrast and reach checks. Ordinary text in an inert region is measured like any other. Switches, tick boxes and radio buttons are not held to the 32 px height of buttons and links.

The gate also asserts that no tab is taller than 1,800 px in a 560 by 800 window, in both themes and three languages. Before measuring it plants one defect of each kind in a real tab and fails if any goes unseen.

## Run

```sh
node node_modules/vite-plus/bin/vp build --config apps/web/tests/integrations-layout/vite.config.ts
node apps/web/tests/integrations-layout/verify.mjs /absolute/evidence-dir-outside-the-checkout
```

It takes about five minutes. `LAYOUT_ONLY=mcp,devices` limits the run to the named views and marks the report `partial`; an unknown name is an error. `LAYOUT_WORKERS` sets how many pages run at once (6 by default).

## Not measured here

- The settings window around the tabs: its sidebar, title and search. The tabs fill the browser window instead, so the widths are the window's.
- What the desktop app itself answers. `preview-desktop` switches its rows on over fixture settings; the browser profiles list and the permission checks have no desktop app behind them.
- What a control does once it is used. Commands are refused and clicks are stopped, so a save, a review, a device check and their errors are not opened; `apps/web/tests/guided-add` covers the guided add's later steps.
- Popups other than the two above. Inside a popup the arrows and Enter are tried on every row; Tab is not, because it closes a menu.
- Machine states other than the three above: offline, connecting, one machine only. `apps/web/tests/integrations-tabs` opens them without measuring them.
- Fixture data: two machines, one server per machine, device steps for a Mac whose developer tools point away from Xcode and an Android SDK with missing tools.
