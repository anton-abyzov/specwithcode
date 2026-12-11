# Brand icons

## Persi icon (current)

The production icons are the Persi E-rise icon, copied from its icon kit (increment 1751): the macOS, iOS and universal 1024 PNGs, the Windows and web icons in `prod/`, the Icon Composer projects `prod/app-icon.icon` and `apps/ios/App/AppIcon.icon` (one `emblem.png` layer), `prod/persi-linux/` (every Linux size, with the pixel-fitted 16 to 64 px cuts; the production desktop build copies these instead of resizing the 1024 PNG), the web and marketing public icons, the Chrome extension icons, the iOS logo image set, native Android launcher layers and Expo's Android artwork. `brand/persi-mark-silhouette.svg` is the one-colour master. The kit is drawn from vector sources by its own generator; to change the icon, copy a new kit drop over the repository.

The generators below still draw the earlier mark from `brand/`, so `generatorLock` in `brand/brand.json` makes `brand:rollout`, `icons:export` and `icons:export:android` refuse to write (`icons:check` reports the lock and compares nothing). Remove the lock only after they draw the Persi masters. Expo's Android foreground, monochrome and notification layers are shared by every variant, so those show Persi in every build.

## Dev and nightly icons

`python3 scripts/brand/persi-channel-icons.py` draws `dev/` and `nightly/` from the production kit (Pillow and `rsvg-convert`), so dev runs and nightly builds show the Persi icon with its gold planet and are still told apart from production:

- nightly: the production icon with a navy "NIGHTLY" ribbon across the lower right corner;
- dev: the production emblem on the blueprint paper (`dev/app-icon.icon/Assets/background.svg`) with a blue "DEV" ribbon.

Every file keeps its name, pixel size and format. At 48 px and below (favicons, the small Windows sizes) a corner in the ribbon's colour stands in for the ribbon. The letters are strokes drawn by the script, not a font. The Icon Composer projects hold the production `emblem.png`, the ribbon as `channel.png` and, for dev, the blueprint paper; the nightly sky and cloud layers stay in `nightly/app-icon.icon/Assets` for the Android background. The script also writes the Expo splash icons `apps/mobile/assets/android-splash-icon-{dev,nightly}.png` (the variant's background layer under the shared foreground, with no ribbon, because the splash mask crops corners). Run it again after copying a new production kit drop; `--check` fails when a file is missing, an Icon Composer project differs, or a kit still holds the earlier `mark.svg`.

## Persi wordmark

The wordmark is "per/si": lowercase "per", a gold slash leaning 14 degrees (the tilt of the icon's orbit), then "si" in gold. The masters are filled paths drawn from Inter Display Bold 4.1 (SIL Open Font License 1.1); there is no live font and no stroke in them.

- `brand/persi-wordmark-dark.svg`: "per" `#FFFFFF`, slash and "si" `#FFD15C`, for dark grounds.
- `brand/persi-wordmark-light.svg`: "per" `#1B1530`, slash and "si" `#7A5800`, for light grounds.
- `brand/persi-wordmark-mono.svg`: one colour, `currentColor`.
- `brand/persi-si-{dark,light}.svg`: the slash and "si" alone.
- `brand/persi-lockup-{dark,light}.svg`: the icon and the wordmark as one image.
- `brand/tab/`: the "/si" tile for browser tabs (16, 32, 48, 180, 192 and 512 px, `favicon.ico`, a one-colour mask). The 16 and 32 px cuts have a heavier slash.

## Persi mark

The mark is the ">_" prompt in its orbit, with a small moon and a gold planet. The masters are copies of persi.dev's `public/brand/mark-header-dark.svg` and `mark-header-light.svg`, cropped to the mark (width over height 1.4594):

- `brand/persi-mark-dark.svg`: orbit `#A88CF6`, prompt `#F4F0FF`, planet `#FFC24D`, for dark grounds.
- `brand/persi-mark-light.svg`: orbit `#6D4FB5`, prompt `#2C1170`, planet `#FFC24D` with a `#9A6200` rim, for light grounds.

`scripts/brand/persi-mark.mjs` writes from them `apps/web/src/components/StudioWordmark.tsx` and `apps/mobile/src/components/StudioWordmark.tsx` (one ink, the text colour), the iOS widget template `apps/mobile/assets/widget/StudioMark.svg`, the Android agent notification vector `agent_activity_mark.xml` (white silhouettes), and the mark above the install line on both DMG backgrounds. The wordmark script below runs it, so its `--check` covers the mark too. `prod/logo.svg` is persi.dev's `mark-light.svg` and `prod/logo-small.svg` is its `/si` tab favicon `favicon.svg`, both copied as they are.

## Persi wordmark outputs

`node scripts/brand/persi-wordmark.mjs` writes what code draws from the wordmark masters: `apps/web/src/components/PersiWordmark.tsx`, `apps/mobile/src/components/PersiWordmark.tsx`, the Android vectors `persi_wordmark.xml` and `persi_wordmark_dark.xml`, the iOS image set `persi-wordmark.imageset`, the wordmark on both DMG backgrounds, and the released app's tab favicons (`prod/studio-black-web-favicon.ico`, `-16x16.png`, `-32x32.png`). `--check` fails when one differs, and the brand audit runs it. The apple-touch icon and every installed-app icon stay the Persi icon; dev and nightly keep their own tab art. `icons:export` would draw the icon over the production tab favicons again, so run the wordmark script after it.

The tagline is "One SI for all your work." The first mention of SI on a surface carries the label "SI / super intelligence" and, where there is body text, the line "SI is short for super intelligence: the models you already use, working as one." (`SI_MEANING_LINE`). Always two words; the one-word spelling, the hyphenated spelling and either one with "personal" in front fail `scripts/studio-brand-audit.mjs`. (`APP_TAGLINE` in `apps/web/src/branding.ts`, `DESKTOP_APP_TAGLINE` in `scripts/desktop-naming.ts`).

## Earlier generators (locked)

Every earlier icon and mark comes from four files in `brand/`. To change the icon, replace them and run one command:

```sh
vp run brand:rollout
```

## Masters

- `brand/specwithcode-mark.svg`: the mark, a white prompt chevron whose cursor is two text lines. It is solid white filled paths (no strokes, no opacity) in a `0 0 1024 1024` box, drawn at the size and place it takes on the tile: about 55 percent of the tile's width.
- `brand/specwithcode-mark-silhouette.svg`: the mark in one colour, for Android's monochrome and notification icons, iOS tinted mode, the widget template image and the tray. It is identical to the mark today because the mark is already one colour.
- `brand/specwithcode-mark-small.svg`: a simplified mark (the chevron and one line) used at 32px and below. At those sizes the two lines of the full mark merge into one shape; the small drawing keeps the chevron and the line separate at 16px on light and dark backgrounds.
- `brand/brand.json`: the earlier tile gradient (`tile.top` to `tile.bottom`, vertically), the dark-appearance tile for Icon Composer, and `smallMarkMaxPx`. The Persi tile is `#8E72E6`, `#5E3FB6`, `#28106A`.

Masters must be filled paths. The design was drawn with round-capped strokes (chevron `M288 366L454 512L288 658` at width 92, lines `M544 548H756` and `M544 672H692` at width 84); the committed paths are their outlines, because Android vector drawables, the notification icon and Icon Composer's tinted mode read fills reliably. The export refuses a master that uses strokes.

## What `vp run brand:rollout` writes

It runs `python3 scripts/export-studio-icons.py` (Pillow and `rsvg-convert`), then `node scripts/export-android-icons.ts` (sharp). Running it twice changes nothing.

- `assets/{prod,dev,nightly}` (locked; dev and nightly now come from `persi-channel-icons.py`): macOS and Linux icons on the classic macOS grid (an 824px continuous-corner body inset 100px with a soft shadow), full-bleed iOS icons, apple-touch icons, favicons, web and Windows ICOs (the small mark at 16-32px). All three variants share the tile artwork.
- Icon Composer projects `assets/{prod,dev,nightly}/app-icon.icon` and `apps/ios/App/AppIcon.icon`: the mark as the `mark.svg` layer in its own group (no glass, translucency or shadow, so it stays solid white). Production and iOS fill with the gradient, with a dark gradient for the Dark appearance; Tinted is derived by the system. Dev and nightly keep their own fill and background layers.
- The web and marketing public icons, `apps/marketing/src/assets/icon-nightly.webp`, and the `?v=` stamps on the pages that link them. It would also overwrite `assets/prod/logo.svg`, `logo-small.svg`, `apps/marketing/src/assets/icon.webp` and the widget's `StudioMark.svg`, which now hold the Persi mark.
- `apps/chrome-extension/icons/icon-{16,32,48,128}.png`. Render the store promo PNGs with `store/screenshots/src/render.mjs` when a listing is updated.
- `apps/ios/SWCKit/.../specwithcode-logo.imageset`.
- The mobile showcase fixture's project favicon. It would also overwrite the `StudioWordmark` components, `agent_activity_mark.xml` and the DMG backgrounds, which `scripts/brand/persi-mark.mjs` now writes.
- Native Android (`apps/android`): launcher foreground and monochrome PNGs, the gradient `drawable/ic_launcher_background.xml`, and the `brand_tile_top` and `brand_tile_bottom` colours in `values/colors.xml` that it and the welcome screen read.
- Tile colours where a gradient cannot go: Expo's prod `androidAdaptiveBackgroundColor` (the gradient's midpoint). `--accent` in `apps/chrome-extension/src/popup.css` and the store promo gradients now use the Persi purple and are no longer written by it.
- Android artwork for Expo in `apps/mobile/assets` (see below).
- An avatar pack in `dist/brand/avatars/{square,round}/` (not tracked): GitHub 500, YouTube 800, LinkedIn 400, X 400, Chrome Web Store 128 and App Store 1024 pixels. Uploading one to a store or social profile needs Anton's approval per listing.

Do not edit the outputs by hand. The brand audit and the preservation audit check that the logo, both `StudioWordmark` components, the widget and notification silhouettes and the DMG backgrounds carry the Persi mark's path data from `brand/persi-mark-dark.svg`, and none of the earlier mark.

## Rendering from Icon Composer

`vp run icons:export` renders the tracked iOS, Linux, Windows and web icons from the Icon Composer projects instead of from `brand/`, so running it replaces the shipped artwork; rerun `vp run brand:rollout` afterwards to restore it. It requires Icon Composer 2 or newer (`ICON_COMPOSER_TOOL` overrides discovery). To preview appearances, call `ictool` directly, for example `ictool assets/prod/app-icon.icon --export-image --output-file out.png --platform iOS --rendition Dark --width 512 --height 512 --scale 1` (renditions `Default`, `Dark`, `TintedLight`, `TintedDark`).

## Android launcher and splash artwork

Android masks the central 72dp of a 108dp adaptive canvas, and the Android 12+ splash screen masks
the central two thirds of a 288dp canvas, so the Icon Composer exports cannot be used directly:
their rounded-square silhouette gets framed again and the mark is cropped. `scripts/export-android-icons.ts`
instead renders from `brand/` and the Icon Composer background layers:

- `apps/mobile/assets/android-icon-foreground.png`: the master's 1024 box over the 72dp visible
  area, so the mark sits on the adaptive tile as it sits on the app icon
- `apps/mobile/assets/android-icon-background-{dev,nightly,prod}.png`: full-bleed variant artwork
  (blueprint grid; night sky and clouds; the brand gradient)
- `apps/mobile/assets/android-splash-icon-*.png`: the two layers composed into one 288dp image, so
  the splash mask reproduces the launcher icon's framing
- `apps/mobile/assets/android-icon-mark.png`: the silhouette, for Android's monochrome themed icon
- `apps/mobile/assets/android-notification-icon.png`: the silhouette cropped to the mark, 20dp in
  the 24dp status bar icon
