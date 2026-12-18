# Persi artwork on GitHub

The English and Chinese introductions use the same light and dark PNGs. Both keep the spoken requests in text and link the picture to the interactive example. GitHub needs no animation or JavaScript to show the result.

## Marks

Keep the E-rise icon and Signal slash wordmark together. Use the approved wordmark kit's 2× lockups without re-encoding them. The dark PNG is also used for the website's social preview. Jarvis uses the pointer in a speech bubble from the app's full-size SVGs.

From the app repository root with the workspace dependencies installed, check the masters and derivatives.

```sh
node scripts/brand/persi-wordmark.mjs --check
node scripts/brand/persi-jarvis-mark.mjs --check
node scripts/brand/persi-readme.mjs --check
```

To check the lockups as well, pass the wordmark kit directory before `--check`. The kit must contain the matching SVGs and the two 2× PNGs in `lockup/`. Omit `--check` to regenerate. With no kit argument, the README generator updates only the two Jarvis icons.

From the website repository, run `node scripts/jarvis-art.mjs /path/to/persi --check` against the same app checkout. That checks the shared header marks, tab icons and dark lockup and compares all the published Jarvis artwork. Omit `--check` to rebuild the Jarvis derivatives.

## Release illustration

1. Open the production build of `/jarvis/#how-it-works` in a headless browser at 910 × 785 CSS pixels. Wait for the page fonts and the scenario buttons.
2. Choose Reduce motion and Latest release. Check that the release tagged Latest, pointer, five bars and final request are visible. No version number should be baked into the picture.
3. Capture the bounds of `[data-scene="release"]` as PNG, once in each color scheme. Save the light capture as `assets/readme/persi-jarvis-release-light.png` and the dark one as `assets/readme/persi-jarvis-release-dark.png`. Do not add a fake player or redraw the interface.
4. Check the links and read both introductions at a phone width and a desktop width. If the example changes, update both sets of instructions with the same individual requests and browser caveat.

The illustration shows the outcome of three separate requests. The app's command tests use simulated controls. They do not verify a live visit to GitHub. The inbox example starts with the message visible. Confirmation belongs to a different example with a draft already on screen.
