#!/usr/bin/env python3
"""Draws the dev and nightly icon kits from the production Persi icon.

    python3 scripts/brand/persi-channel-icons.py           write assets/dev, assets/nightly and the
                                                           Expo dev and nightly splash icons
    python3 scripts/brand/persi-channel-icons.py --check   fail when a written file is missing, or
                                                           when a kit still holds the earlier mark

Each file is drawn from the production file of the same kind (assets/prod, the E-rise kit), so
the dev and nightly builds show the same Persi icon with its gold planet:

- nightly: the production icon with a navy "NIGHTLY" ribbon across the lower right corner;
- dev: the production emblem on the blueprint paper (assets/dev/app-icon.icon/Assets/background.svg)
  with a blue "DEV" ribbon.

At 48 px and below a ribbon cannot be read, so the small cuts (favicons, the small Windows icon
sizes) carry a corner of the ribbon's colour instead. The letters are drawn here as strokes, with
no font. The Android splash icons are the Expo background layer of each variant under the shared
Persi foreground, framed as the production splash icon is; the splash mask crops corners, so
they have no ribbon.

Needs Pillow and rsvg-convert. The earlier generators (scripts/export-studio-icons.py,
scripts/export-android-icons.ts) stay locked by generatorLock in assets/brand/brand.json, so they
cannot draw the earlier mark over these files.
"""

from __future__ import annotations

import io
import json
import shutil
import subprocess
import sys
from pathlib import Path

if "--check" not in sys.argv:  # the check reads files only, so it runs without Pillow
    try:
        from PIL import Image, ImageChops, ImageDraw
    except ImportError:  # pragma: no cover - depends on the machine
        sys.exit("persi-channel-icons: needs Pillow (python3 -m pip install Pillow)")

ROOT = Path(__file__).resolve().parents[2]
PROD = ROOT / "assets/prod"
MOBILE = ROOT / "apps/mobile/assets"
SS = 4  # supersampling for strokes and edges

# The ribbon colours. Dev is the blueprint's blue; nightly a night navy. Both carry white letters
# and stay clear of the gold planet and of the purple tile.
CHANNELS = {
    "dev": {
        "prefix": "blueprint",
        "label": "DEV",
        "ribbon": (37, 99, 235),
        "edge": (191, 219, 254),
        "ground": "blueprint",
    },
    "nightly": {
        "prefix": "nightly",
        "label": "NIGHTLY",
        "ribbon": (15, 20, 52),
        "edge": (165, 180, 252),
        "ground": None,
    },
}

# A stroke alphabet on a unit cell (x right, y down, height 1). Each letter is a list of
# polylines and its advance width.
LETTERS = {
    "D": ([[(0, 0), (0, 1)], [(0, 0), (0.38, 0), (0.62, 0.2), (0.62, 0.8), (0.38, 1), (0, 1)]], 0.62),
    "E": ([[(0.56, 0), (0, 0), (0, 1), (0.56, 1)], [(0, 0.5), (0.46, 0.5)]], 0.56),
    "V": ([[(0, 0), (0.34, 1), (0.68, 0)]], 0.68),
    "N": ([[(0, 1), (0, 0), (0.62, 1), (0.62, 0)]], 0.62),
    "I": ([[(0, 0), (0, 1)]], 0.0),
    "G": (
        [[(0.62, 0.16), (0.48, 0), (0.16, 0), (0, 0.16), (0, 0.84), (0.16, 1), (0.48, 1), (0.62, 0.84), (0.62, 0.56), (0.36, 0.56)]],
        0.62,
    ),
    "H": ([[(0, 0), (0, 1)], [(0.62, 0), (0.62, 1)], [(0, 0.5), (0.62, 0.5)]], 0.62),
    "T": ([[(0, 0), (0.64, 0)], [(0.32, 0), (0.32, 1)]], 0.64),
    "L": ([[(0, 0), (0, 1), (0.54, 1)]], 0.54),
    "Y": ([[(0, 0), (0.33, 0.52), (0.66, 0)], [(0.33, 0.52), (0.33, 1)]], 0.66),
}
TRACKING = 0.34  # space between letters, in letter heights
WEIGHT = 0.2  # stroke width, in letter heights


def text_width(label: str) -> float:
    return sum(LETTERS[c][1] for c in label) + TRACKING * (len(label) - 1)


def draw_text(draw: ImageDraw.ImageDraw, label: str, x: float, y: float, height: float, fill) -> None:
    width = max(1, round(height * WEIGHT))
    cursor = x
    for char in label:
        strokes, advance = LETTERS[char]
        for line in strokes:
            points = [(cursor + px * height, y + py * height) for px, py in line]
            draw.line(points, fill=fill, width=width, joint="curve")
            for point in points:
                r = width / 2
                draw.ellipse((point[0] - r, point[1] - r, point[0] + r, point[1] + r), fill=fill)
        cursor += (advance + TRACKING) * height


def ribbon_layer(size: int, body: tuple[int, int, int, int], channel: dict) -> Image.Image:
    """A diagonal band across the lower right corner of `body` (x0, y0, x1, y1), with its label."""
    x0, y0, x1, y1 = body
    side = x1 - x0
    big = side * SS
    band = round(big * 0.15)
    label = channel["label"]
    # A horizontal strip, rotated 45 degrees onto the corner.
    length = round(big * 1.5)
    strip = Image.new("RGBA", (length, band), (0, 0, 0, 0))
    draw = ImageDraw.Draw(strip)
    draw.rectangle((0, 0, length, band), fill=channel["ribbon"] + (255,))
    edge = max(1, round(band * 0.05))
    draw.rectangle((0, 0, length, edge), fill=channel["edge"] + (255,))
    draw.rectangle((0, band - edge, length, band), fill=channel["edge"] + (255,))
    letter = band * 0.48
    if len(label) > 4:
        letter = band * 0.36
    width = text_width(label) * letter
    draw_text(draw, label, (length - width) / 2, (band - letter) / 2, letter, (255, 255, 255, 255))
    rotated = strip.rotate(45, resample=Image.BICUBIC, expand=True)
    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    # The band's centre sits on the diagonal, `offset` in from the corner along each edge.
    offset = big * 0.34
    cx, cy = big - offset / 2, big - offset / 2
    canvas.alpha_composite(rotated, (round(cx - rotated.width / 2), round(cy - rotated.height / 2)))
    canvas = canvas.resize((side, side), Image.LANCZOS)
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    layer.alpha_composite(canvas, (x0, y0))
    return layer


def corner_layer(size: int, channel: dict) -> Image.Image:
    """For the small cuts: the lower right corner in the ribbon's colour, with its edge."""
    big = size * SS
    layer = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    reach = big * 0.5
    edge = max(SS, round(big * 0.08))
    draw.polygon([(big, big - reach - edge), (big, big), (big - reach - edge, big)], fill=channel["edge"] + (255,))
    draw.polygon([(big, big - reach), (big, big), (big - reach, big)], fill=channel["ribbon"] + (255,))
    return layer.resize((size, size), Image.LANCZOS)


def clip(layer: Image.Image, mask: Image.Image) -> Image.Image:
    alpha = ImageChops.multiply(layer.getchannel("A"), mask)
    layer = layer.copy()
    layer.putalpha(alpha)
    return layer


def body_mask(icon: Image.Image) -> Image.Image:
    """The tile's own pixels (not its drop shadow): alpha from 200 up, stretched to full."""
    if icon.mode != "RGBA":
        return Image.new("L", icon.size, 255)
    return icon.getchannel("A").point(lambda a: 0 if a < 200 else min(255, round((a - 200) * 255 / 55)))


def body_box(mask: Image.Image) -> tuple[int, int, int, int]:
    box = mask.point(lambda a: 255 if a >= 250 else 0).getbbox()
    return box or (0, 0) + mask.size


def rsvg(svg: Path, size: int) -> Image.Image:
    if not shutil.which("rsvg-convert"):
        sys.exit("persi-channel-icons: needs rsvg-convert (brew install librsvg)")
    png = subprocess.run(
        ["rsvg-convert", "-w", str(size), "-h", str(size), str(svg)], check=True, capture_output=True
    ).stdout
    return Image.open(io.BytesIO(png)).convert("RGBA")


def blueprint_ground(icon: Image.Image, box: tuple[int, int, int, int]) -> Image.Image:
    """The production emblem on the blueprint paper, in the tile's box."""
    x0, y0, x1, y1 = box
    side = x1 - x0
    paper = rsvg(ROOT / "assets/dev/app-icon.icon/Assets/background.svg", side)
    emblem = Image.open(PROD / "app-icon.icon/Assets/emblem.png").convert("RGBA").resize((side, side), Image.LANCZOS)
    paper.alpha_composite(emblem)
    ground = Image.new("RGBA", icon.size, (0, 0, 0, 0))
    ground.alpha_composite(paper, (x0, y0))
    return ground


def treat(icon: Image.Image, channel: dict, ribbon: bool) -> Image.Image:
    mode = icon.mode
    mask = body_mask(icon)
    icon = icon.convert("RGBA")
    box = body_box(mask)
    out = icon.copy()
    if channel["ground"] == "blueprint" and icon.width >= 64:
        out = Image.composite(blueprint_ground(icon, box), out, mask)
    size = icon.width
    layer = ribbon_layer(size, box, channel) if ribbon else corner_layer(size, channel)
    out.alpha_composite(clip(layer, mask))
    return out.convert(mode)


def ico_frames(path: Path) -> list[Image.Image]:
    ico = Image.open(path)
    frames = []
    for size in sorted(ico.info["sizes"]):
        ico.size = size
        ico.load()
        frames.append(ico.copy().convert("RGBA"))
    return frames


def save_png(image: Image.Image, relative: str, written: list[str]) -> None:
    path = ROOT / relative
    image.save(path, format="PNG", optimize=True)
    written.append(relative)


def save_ico(frames: list[Image.Image], relative: str, written: list[str]) -> None:
    path = ROOT / relative
    largest = frames[-1]
    largest.save(path, format="ICO", sizes=[f.size for f in frames], append_images=frames[:-1])
    written.append(relative)


RIBBON_MIN_PX = 64


def kit(name: str, channel: dict, written: list[str]) -> None:
    prefix = channel["prefix"]
    base = f"assets/{name}/{prefix}"
    for kind in ("ios", "macos", "universal"):
        icon = Image.open(PROD / f"black-{kind}-1024.png")
        save_png(treat(icon, channel, ribbon=True), f"{base}-{kind}-1024.png", written)
    touch = Image.open(PROD / "studio-black-web-apple-touch-180.png")
    save_png(treat(touch, channel, ribbon=True), f"{base}-web-apple-touch-180.png", written)
    # Favicons: the pixel-fitted cuts of the production icon, with the channel corner.
    linux = PROD / "persi-linux"
    small = {s: treat(Image.open(linux / f"{s}x{s}.png"), channel, ribbon=False) for s in (16, 32, 48)}
    save_png(small[16], f"{base}-web-favicon-16x16.png", written)
    save_png(small[32], f"{base}-web-favicon-32x32.png", written)
    save_ico([small[16], small[32], small[48]], f"{base}-web-favicon.ico", written)
    frames = [treat(f, channel, ribbon=f.width >= RIBBON_MIN_PX) for f in ico_frames(PROD / "studio-black-windows.ico")]
    save_ico(frames, f"{base}-windows.ico", written)
    # The Icon Composer project: the production emblem over the variant's ground, then the ribbon.
    project = ROOT / f"assets/{name}/app-icon.icon"
    shutil.copyfile(PROD / "app-icon.icon/Assets/emblem.png", project / "Assets/emblem.png")
    written.append(f"assets/{name}/app-icon.icon/Assets/emblem.png")
    ribbon = ribbon_layer(1024, (0, 0, 1024, 1024), channel)
    save_png(ribbon, f"assets/{name}/app-icon.icon/Assets/channel.png", written)
    (project / "icon.json").write_text(json.dumps(icon_project(name), indent=2) + "\n")
    written.append(f"assets/{name}/app-icon.icon/icon.json")
    # Android splash: the variant's background layer under the shared Persi foreground, framed as
    # the production splash is (both layers over the whole 288dp canvas).
    background = Image.open(MOBILE / f"android-icon-background-{name}.png").convert("RGBA").resize((1152, 1152), Image.LANCZOS)
    foreground = Image.open(MOBILE / "android-icon-foreground.png").convert("RGBA").resize((1152, 1152), Image.LANCZOS)
    background.alpha_composite(foreground)
    save_png(background, f"apps/mobile/assets/android-splash-icon-{name}.png", written)


def icon_project(name: str) -> dict:
    prod = json.loads((PROD / "app-icon.icon/icon.json").read_text())
    flat = {"kind": "none", "opacity": 0}
    solid = {"enabled": False, "value": 0}
    channel_group = {
        "layers": [{"glass": False, "image-name": "channel.png", "name": "Channel", "position": {"scale": 1, "translation-in-points": [0, 0]}}],
        "shadow": flat,
        "translucency": solid,
    }
    emblem_group = prod["groups"][0]
    project: dict = {}
    if name == "dev":
        project["fill"] = {"solid": "display-p3:0.00000,0.00000,0.00000,1.00000"}
        # The blueprint paper group as the earlier dev project had it.
        paper = {
            "layers": [{"glass": True, "image-name": "background.svg", "name": "Background", "position": {"scale": 8.1, "translation-in-points": [0, 0]}}],
            "shadow": {"kind": "neutral", "opacity": 0.6},
            "translucency": {"enabled": True, "value": 0.2},
        }
        project["groups"] = [channel_group, emblem_group, paper]
    else:
        project["fill-specializations"] = prod["fill-specializations"]
        project["groups"] = [channel_group, emblem_group]
    project["supported-platforms"] = prod["supported-platforms"]
    return project


# Files the earlier generators wrote that drew the earlier mark; a kit must not hold them.
EARLIER_MARK_LAYERS = ["assets/dev/app-icon.icon/Assets/mark.svg", "assets/nightly/app-icon.icon/Assets/mark.svg"]


def check() -> int:
    problems = []
    for name, channel in CHANNELS.items():
        base = f"assets/{name}/{channel['prefix']}"
        expected = [f"{base}-{k}-1024.png" for k in ("ios", "macos", "universal")] + [
            f"{base}-web-apple-touch-180.png",
            f"{base}-web-favicon-16x16.png",
            f"{base}-web-favicon-32x32.png",
            f"{base}-web-favicon.ico",
            f"{base}-windows.ico",
            f"assets/{name}/app-icon.icon/Assets/emblem.png",
            f"assets/{name}/app-icon.icon/Assets/channel.png",
            f"assets/{name}/app-icon.icon/icon.json",
            f"apps/mobile/assets/android-splash-icon-{name}.png",
        ]
        missing = [p for p in expected if not (ROOT / p).is_file()]
        problems += [f"missing {p}" for p in missing]
        if missing:
            continue
        if (ROOT / f"assets/{name}/app-icon.icon/Assets/emblem.png").read_bytes() != (PROD / "app-icon.icon/Assets/emblem.png").read_bytes():
            problems.append(f"assets/{name}/app-icon.icon/Assets/emblem.png differs from the production emblem")
        if json.loads((ROOT / f"assets/{name}/app-icon.icon/icon.json").read_text()) != icon_project(name):
            problems.append(f"assets/{name}/app-icon.icon/icon.json differs from what this script writes")
    problems += [f"{p} still holds the earlier mark" for p in EARLIER_MARK_LAYERS if (ROOT / p).exists()]
    for p in problems:
        print(p, file=sys.stderr)
    if not problems:
        print("Dev and nightly kits are drawn from the Persi icon.")
    return 1 if problems else 0


def main() -> int:
    if "--check" in sys.argv:
        return check()
    written: list[str] = []
    for name, channel in CHANNELS.items():
        kit(name, channel, written)
    for p in EARLIER_MARK_LAYERS:
        if (ROOT / p).exists():
            (ROOT / p).unlink()
            written.append(f"{p} (removed)")
    print("\n".join(written))
    return 0


if __name__ == "__main__":
    sys.exit(main())
