//! Ink drawn over the screen (`ink`): point, highlight, circle, arrow, text and path, from the
//! wire form of `packages/shared/src/liveAgent/protocol.ts` (`InkWire`). Geometry is in frame
//! pixels of an observation and is drawn in physical pixels through its `FrameMap`.
//!
//! As on the Mac: ten colours, each with a thin contrasting halo; no colour means Persi's own
//! stroke; a highlighted box gets a gold ring 5 px outside it; a mark fades after 6 s over
//! 0.4 s, or with `stay` lasts until `clear`, Stop or 5 minutes; at most 32 at once.
//!
//! Not routed by dispatch yet, so it serves no capability.

use super::{Canvas, TextFn, TextMask};
use crate::displays::{FrameMap, Rect};
use serde_json::Value;

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// A mark without `stay` starts to fade after this long.
pub const FADE_AFTER: std::time::Duration = std::time::Duration::from_secs(6);
/// The fade itself.
pub const FADE: std::time::Duration = std::time::Duration::from_millis(400);
/// A mark with `stay` lasts at most this long.
pub const STAY_AT_MOST: std::time::Duration = std::time::Duration::from_secs(300);
/// Marks on screen at once; the oldest goes first.
pub const MAX_MARKS: usize = 32;

/// Persi's own stroke, when a mark names no colour.
pub const STROKE: u32 = 0x5B3CC4;
/// The gold ring around a highlighted box.
pub const GOLD: u32 = 0xFFC24D;
/// Caption cards.
pub const CARD: u32 = 0x17122E;
pub const CARD_ALPHA: f32 = 0.94;
pub const CARD_TEXT: u32 = 0xFFFFFF;

/// The ink set as 0xRRGGBB, `INK_COLOURS` in protocol.ts.
pub const PALETTE: &[(&str, u32)] = &[
    ("red", 0xFF3B30),
    ("orange", 0xFF9500),
    ("yellow", 0xFFCC00),
    ("green", 0x34C759),
    ("blue", 0x0A84FF),
    ("purple", 0xAF52DE),
    ("pink", 0xFF2D55),
    ("white", 0xFFFFFF),
    ("black", 0x000000),
    ("gray", 0x8E8E93),
];

pub fn colour(name: &str) -> Option<u32> {
    PALETTE.iter().find(|(n, _)| *n == name).map(|(_, c)| *c)
}

fn luminance(rgb: u32) -> f64 {
    let c = |v: u32| f64::from(v & 0xff) / 255.0;
    0.2126 * c(rgb >> 16) + 0.7152 * c(rgb >> 8) + 0.0722 * c(rgb)
}

/// The halo of an ink colour: light inks get a dark halo, dark inks a light one.
pub fn halo(rgb: u32) -> (u32, f32) {
    if luminance(rgb) > 0.45 {
        (0x000000, 0.55)
    } else {
        (0xFFFFFF, 0.85)
    }
}

type Point = (f64, f64);

#[derive(Clone, Debug, PartialEq)]
pub enum Shape {
    Point {
        x: f64,
        y: f64,
    },
    Highlight {
        x: f64,
        y: f64,
        w: f64,
        h: f64,
    },
    Circle {
        x: f64,
        y: f64,
        r: f64,
    },
    Arrow {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
    },
    Text {
        x: f64,
        y: f64,
        size: f64,
        text: String,
        strokes: Vec<Vec<Point>>,
    },
    Path {
        strokes: Vec<Vec<Point>>,
        width: f64,
    },
    Clear,
}

/// One ink request.
#[derive(Clone, Debug, PartialEq)]
pub struct Ink {
    pub shape: Shape,
    pub label: Option<String>,
    pub colour: Option<String>,
    pub stay: bool,
}

fn num(v: &Value, k: &str) -> Option<f64> {
    v.get(k)?.as_f64()
}

fn strokes(v: Option<&Value>) -> Option<Vec<Vec<Point>>> {
    v?.as_array()?
        .iter()
        .map(|s| {
            s.as_array()?
                .iter()
                .map(|p| Some((num(p, "x")?, num(p, "y")?)))
                .collect()
        })
        .collect()
}

impl Ink {
    /// Reads the shape part of an `ink` request that already passed the protocol reader.
    pub fn from_wire(v: &Value) -> Option<Ink> {
        let g = v.get("geometry")?;
        let shape = match v.get("shape")?.as_str()? {
            "point" => Shape::Point {
                x: num(g, "x")?,
                y: num(g, "y")?,
            },
            "highlight" => Shape::Highlight {
                x: num(g, "x")?,
                y: num(g, "y")?,
                w: num(g, "w")?,
                h: num(g, "h")?,
            },
            "circle" => Shape::Circle {
                x: num(g, "x")?,
                y: num(g, "y")?,
                r: num(g, "r")?,
            },
            "arrow" => Shape::Arrow {
                x1: num(g, "x1")?,
                y1: num(g, "y1")?,
                x2: num(g, "x2")?,
                y2: num(g, "y2")?,
            },
            "text" => Shape::Text {
                x: num(g, "x")?,
                y: num(g, "y")?,
                size: num(g, "size")?,
                text: v.get("text")?.as_str()?.to_string(),
                strokes: if v.get("hand")?.as_bool()? {
                    strokes(v.get("strokes"))?
                } else {
                    Vec::new()
                },
            },
            "path" => Shape::Path {
                strokes: strokes(g.get("strokes"))?,
                width: num(v, "width")?,
            },
            "clear" => Shape::Clear,
            _ => return None,
        };
        Some(Ink {
            shape,
            label: v.get("label").and_then(Value::as_str).map(str::to_string),
            colour: v.get("colour").and_then(Value::as_str).map(str::to_string),
            stay: v.get("stay").and_then(Value::as_bool).unwrap_or(false),
        })
    }
}

/// A drawn mark: where it goes on screen, in physical pixels, and its pixels.
pub struct Drawn {
    pub rect: Rect,
    pub canvas: Canvas,
}

/// Collects physical-pixel geometry, then draws it into one canvas sized to fit.
struct Plan {
    ops: Vec<Op>,
    l: f64,
    t: f64,
    r: f64,
    b: f64,
}

enum Op {
    Disc(Point, f64, u32, f32),
    Ring(Point, f64, f64, u32, f32),
    Line(Vec<Point>, f64, u32, f32),
    Box(Point, Point, f64, f64, u32, f32, bool),
    Text(Point, TextMask, u32, f32),
}

impl Plan {
    fn new() -> Plan {
        Plan {
            ops: Vec::new(),
            l: f64::MAX,
            t: f64::MAX,
            r: f64::MIN,
            b: f64::MIN,
        }
    }
    fn grow(&mut self, l: f64, t: f64, r: f64, b: f64) {
        self.l = self.l.min(l);
        self.t = self.t.min(t);
        self.r = self.r.max(r);
        self.b = self.b.max(b);
    }
    fn push(&mut self, op: Op) {
        match &op {
            Op::Disc(c, r, ..) => self.grow(c.0 - r, c.1 - r, c.0 + r, c.1 + r),
            Op::Ring(c, r, w, ..) => self.grow(c.0 - r - w, c.1 - r - w, c.0 + r + w, c.1 + r + w),
            Op::Line(points, w, ..) => {
                for p in points {
                    self.grow(p.0 - w, p.1 - w, p.0 + w, p.1 + w);
                }
            }
            Op::Box(a, size, _, w, ..) => {
                self.grow(a.0 - w, a.1 - w, a.0 + size.0 + w, a.1 + size.1 + w)
            }
            Op::Text(a, m, ..) => self.grow(
                a.0,
                a.1,
                a.0 + f64::from(m.width),
                a.1 + f64::from(m.height),
            ),
        }
        self.ops.push(op);
    }
    fn draw(self, clip: Rect) -> Option<Drawn> {
        if self.ops.is_empty() {
            return None;
        }
        let want = Rect {
            left: (self.l - 2.0).floor() as i32,
            top: (self.t - 2.0).floor() as i32,
            right: (self.r + 2.0).ceil() as i32,
            bottom: (self.b + 2.0).ceil() as i32,
        };
        let rect = want.intersect(&clip);
        if rect.is_empty() {
            return None;
        }
        let mut c = Canvas::new(rect.width() as u32, rect.height() as u32);
        let (ox, oy) = (f64::from(rect.left), f64::from(rect.top));
        let at = |p: &Point| ((p.0 - ox) as f32, (p.1 - oy) as f32);
        for op in &self.ops {
            match op {
                Op::Disc(p, r, rgb, a) => {
                    let (x, y) = at(p);
                    c.disc(x, y, *r as f32, *rgb, *a);
                }
                Op::Ring(p, r, w, rgb, a) => {
                    let (x, y) = at(p);
                    c.ring(x, y, *r as f32, *w as f32, *rgb, *a);
                }
                Op::Line(points, w, rgb, a) => {
                    let pts: Vec<(f32, f32)> = points.iter().map(at).collect();
                    c.polyline(&pts, *w as f32, *rgb, *a);
                }
                Op::Box(p, size, radius, w, rgb, a, filled) => {
                    let (x, y) = at(p);
                    let (bw, bh) = (size.0 as f32, size.1 as f32);
                    if *filled {
                        c.round_rect(x, y, bw, bh, *radius as f32, *rgb, *a);
                    } else {
                        c.round_rect_outline(x, y, bw, bh, *radius as f32, *w as f32, *rgb, *a);
                    }
                }
                Op::Text(p, m, rgb, a) => {
                    let (x, y) = at(p);
                    c.text(x.round() as i32, y.round() as i32, m, *rgb, *a);
                }
            }
        }
        Some(Drawn { rect, canvas: c })
    }
}

/// A caption card beside `anchor` (physical): right of a point, above a box, inside `clip`.
fn caption(
    plan: &mut Plan,
    text: &str,
    anchor: Rect,
    beside: bool,
    scale: f64,
    clip: Rect,
    t: TextFn,
) {
    let Some(m) = t(text, (13.0 * scale).round() as u32, false) else {
        return;
    };
    let pad = (8.0 * scale).round();
    let (w, h) = (f64::from(m.width) + 2.0 * pad, f64::from(m.height) + pad);
    let gap = 10.0 * scale;
    let (mut x, mut y) = if beside {
        (
            f64::from(anchor.right) + gap,
            f64::from(anchor.top + anchor.height() / 2) - h / 2.0,
        )
    } else {
        (f64::from(anchor.left), f64::from(anchor.top) - gap - h)
    };
    if x + w > f64::from(clip.right) - 5.0 {
        x = if beside {
            f64::from(anchor.left) - gap - w
        } else {
            f64::from(clip.right) - 5.0 - w
        };
    }
    if y < f64::from(clip.top) + 5.0 {
        y = f64::from(anchor.bottom) + gap;
    }
    x = x.max(f64::from(clip.left) + 5.0);
    plan.push(Op::Box(
        (x, y),
        (w, h),
        8.0 * scale,
        0.0,
        CARD,
        CARD_ALPHA,
        true,
    ));
    plan.push(Op::Text((x + pad, y + pad / 2.0), m, CARD_TEXT, 1.0));
}

/// Draws one mark for the display `map` belongs to, at `scale` (1.0 at 96 DPI). `None` for
/// `clear` or a mark wholly off the display.
pub fn render(ink: &Ink, map: &FrameMap, scale: f64, text: TextFn) -> Option<Drawn> {
    let clip = map.bounds;
    let phys = |x: f64, y: f64| {
        (
            f64::from(clip.left) + x / map.sx,
            f64::from(clip.top) + y / map.sy,
        )
    };
    let paint = ink.colour.as_deref().and_then(colour);
    let (stroke, (keyline, keyline_alpha)) = match paint {
        Some(c) => (c, halo(c)),
        None => (STROKE, (0xFFFFFF, 0.92)),
    };
    let w = 3.0 * scale;
    let k = 2.0 * scale;
    let mut plan = Plan::new();
    match &ink.shape {
        Shape::Clear => return None,
        Shape::Point { x, y } => {
            let c = phys(*x, *y);
            plan.push(Op::Disc(c, 14.0 * scale, stroke, 0.25));
            plan.push(Op::Disc(c, 6.0 * scale + k, keyline, keyline_alpha));
            plan.push(Op::Disc(c, 6.0 * scale, stroke, 1.0));
            if let Some(label) = &ink.label {
                let r = (14.0 * scale) as i32;
                let a = Rect::new(c.0 as i32 - r, c.1 as i32 - r, 2 * r, 2 * r);
                caption(&mut plan, label, a, true, scale, clip, text);
            }
        }
        Shape::Highlight { x, y, w: bw, h: bh } => {
            let a = phys(*x, *y);
            let b = phys(x + bw, y + bh);
            let ring = 5.0 * scale;
            let at = (a.0 - ring, a.1 - ring);
            let size = (b.0 - a.0 + 2.0 * ring, b.1 - a.1 + 2.0 * ring);
            let radius = ((b.0 - a.0).min(b.1 - a.1) / 2.0).min(10.0 * scale) + ring;
            plan.push(Op::Box(
                a,
                (b.0 - a.0, b.1 - a.1),
                radius - ring,
                0.0,
                stroke,
                0.10,
                true,
            ));
            let (edge, edge_alpha) = match paint {
                Some(c) => (c, 1.0),
                None => (GOLD, 1.0),
            };
            plan.push(Op::Box(
                at,
                size,
                radius,
                6.0 * scale,
                0x000000,
                0.25,
                false,
            ));
            plan.push(Op::Box(at, size, radius, k, edge, edge_alpha, false));
            if let Some(label) = &ink.label {
                let r = Rect {
                    left: at.0 as i32,
                    top: at.1 as i32,
                    right: (at.0 + size.0) as i32,
                    bottom: (at.1 + size.1) as i32,
                };
                caption(&mut plan, label, r, false, scale, clip, text);
            }
        }
        Shape::Circle { x, y, r } => {
            let c = phys(*x, *y);
            let radius = r / map.sx;
            plan.push(Op::Ring(c, radius, w + 2.0 * k, keyline, keyline_alpha));
            plan.push(Op::Ring(c, radius, w, stroke, 1.0));
        }
        Shape::Arrow { x1, y1, x2, y2 } => {
            let a = phys(*x1, *y1);
            let b = phys(*x2, *y2);
            let len = (b.0 - a.0).hypot(b.1 - a.1).max(1.0);
            let (ux, uy) = ((b.0 - a.0) / len, (b.1 - a.1) / len);
            let head = (14.0 * scale).min(len * 0.6);
            let (cs, sn) = (0.5f64.cos(), 0.5f64.sin());
            let left = (
                b.0 - head * (ux * cs - uy * sn),
                b.1 - head * (uy * cs + ux * sn),
            );
            let right = (
                b.0 - head * (ux * cs + uy * sn),
                b.1 - head * (uy * cs - ux * sn),
            );
            for (width, rgb, alpha) in [(w + 2.0 * k, keyline, keyline_alpha), (w, stroke, 1.0)] {
                plan.push(Op::Line(vec![a, b], width, rgb, alpha));
                plan.push(Op::Line(vec![left, b, right], width, rgb, alpha));
            }
        }
        Shape::Path { strokes, width } => {
            let width = width / map.sx;
            for s in strokes {
                let pts: Vec<Point> = s.iter().map(|p| phys(p.0, p.1)).collect();
                plan.push(Op::Line(
                    pts.clone(),
                    width + 2.0 * k,
                    keyline,
                    keyline_alpha,
                ));
                plan.push(Op::Line(pts, width, stroke, 1.0));
            }
        }
        Shape::Text {
            x,
            y,
            size,
            text: words,
            strokes,
        } => {
            if strokes.is_empty() {
                // `size` is the cap height; a font's cap height is about 0.7 of its em.
                let px = (size / map.sy / 0.7).round().max(6.0) as u32;
                let top = phys(*x, *y);
                for (i, line) in words.split('\n').enumerate() {
                    if let Some(m) = text(line, px, true) {
                        let at = (top.0, top.1 + i as f64 * f64::from(m.height));
                        plan.push(Op::Text(at, m.clone(), keyline, keyline_alpha * 0.6));
                        plan.push(Op::Text(at, m, stroke, 1.0));
                    }
                }
            } else {
                for s in strokes {
                    let pts: Vec<Point> = s.iter().map(|p| phys(p.0, p.1)).collect();
                    plan.push(Op::Line(pts.clone(), w + 2.0 * k, keyline, keyline_alpha));
                    plan.push(Op::Line(pts, w, stroke, 1.0));
                }
            }
        }
    }
    plan.draw(clip)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn no_text(_: &str, _: u32, _: bool) -> Option<TextMask> {
        None
    }

    fn block(s: &str, px: u32, _: bool) -> Option<TextMask> {
        let w = px / 2 * s.chars().count() as u32;
        Some(TextMask {
            width: w,
            height: px,
            coverage: vec![255; (w * px) as usize],
        })
    }

    #[test]
    fn reads_every_wire_shape() {
        let cases = [
            json!({"shape": "point", "geometry": {"x": 10, "y": 20}, "label": "Save"}),
            json!({"shape": "highlight", "geometry": {"x": 1, "y": 2, "w": 30, "h": 40}}),
            json!({"shape": "circle", "geometry": {"x": 5, "y": 6, "r": 7}, "colour": "red"}),
            json!({"shape": "arrow", "geometry": {"x1": 0, "y1": 0, "x2": 9, "y2": 9}}),
            json!({"shape": "text", "geometry": {"x": 1, "y": 1, "size": 20}, "text": "Hi",
                   "colour": "blue", "hand": false, "stay": true}),
            json!({"shape": "text", "geometry": {"x": 1, "y": 1, "size": 20}, "text": "Hi",
                   "colour": "blue", "hand": true, "stay": false,
                   "strokes": [[{"x": 1, "y": 1}, {"x": 5, "y": 5}]]}),
            json!({"shape": "path", "geometry": {"strokes": [[{"x": 1, "y": 1}, {"x": 9, "y": 2}]]},
                   "colour": "green", "width": 4, "stay": false}),
            json!({"shape": "clear", "geometry": {}}),
        ];
        let read: Vec<Ink> = cases
            .iter()
            .map(|c| Ink::from_wire(c).expect("reads"))
            .collect();
        assert_eq!(read[0].label.as_deref(), Some("Save"));
        assert_eq!(read[2].colour.as_deref(), Some("red"));
        assert!(read[4].stay);
        assert!(matches!(&read[5].shape, Shape::Text { strokes, .. } if strokes.len() == 1));
        assert_eq!(read[7].shape, Shape::Clear);
        assert!(Ink::from_wire(&json!({"shape": "star", "geometry": {}})).is_none());
        assert!(Ink::from_wire(&json!({"shape": "point", "geometry": {"x": 1}})).is_none());
    }

    #[test]
    fn colours_match_the_ink_set_with_halos() {
        assert_eq!(PALETTE.len(), 10);
        assert_eq!(colour("blue"), Some(0x0A84FF));
        assert_eq!(halo(0xFFFFFF).0, 0x000000);
        assert_eq!(halo(0x000000).0, 0xFFFFFF);
        assert_eq!(colour("teal"), None);
    }

    #[test]
    fn marks_land_on_their_physical_pixels() {
        // A 2560x1440 display at (1920, 0) seen as a 1280x720 frame.
        let map = FrameMap::new(Rect::new(1920, 0, 2560, 1440), 1280, 720);
        let point =
            Ink::from_wire(&json!({"shape": "point", "geometry": {"x": 100, "y": 50}})).unwrap();
        let d = render(&point, &map, 2.0, &no_text).unwrap();
        let (cx, cy) = (1920 + 200, 100);
        assert!(d.rect.contains(cx, cy));
        let at = d
            .canvas
            .at((cx - d.rect.left) as u32, (cy - d.rect.top) as u32);
        assert_eq!(at, [0xC4, 0x3C, 0x5B, 255], "Persi's stroke at the centre");
        // The highlight's gold ring sits 5 points (10 px) outside the box.
        let hl = Ink::from_wire(&json!({"shape": "highlight",
            "geometry": {"x": 100, "y": 100, "w": 100, "h": 50}}))
        .unwrap();
        let d = render(&hl, &map, 2.0, &no_text).unwrap();
        let mid_y = 200 + 50 - d.rect.top;
        let ring_x = 1920 + 200 - 10 - d.rect.left;
        let px = d.canvas.at(ring_x as u32, mid_y as u32);
        assert!(px[3] > 200 && px[2] > 200 && px[1] > 150, "{px:?}");
        // A circle is hollow.
        let c =
            Ink::from_wire(&json!({"shape": "circle", "geometry": {"x": 640, "y": 360, "r": 40}}))
                .unwrap();
        let d = render(&c, &map, 2.0, &no_text).unwrap();
        let centre = d.canvas.at(
            (1920 + 1280 - d.rect.left) as u32,
            (720 - d.rect.top) as u32,
        );
        assert_eq!(centre[3], 0);
        assert_eq!(d.rect.width(), d.rect.height());
        // Off the display: nothing.
        let mut off = point.clone();
        off.shape = Shape::Point {
            x: -500.0,
            y: -500.0,
        };
        assert!(render(&off, &map, 2.0, &no_text).is_none());
        let clear = Ink::from_wire(&json!({"shape": "clear", "geometry": {}})).unwrap();
        assert!(render(&clear, &map, 1.0, &no_text).is_none());
    }

    #[test]
    fn labels_get_a_card_and_paths_and_arrows_draw() {
        let map = FrameMap::new(Rect::new(0, 0, 1024, 768), 1024, 768);
        let point = Ink::from_wire(&json!({"shape": "point", "geometry": {"x": 300, "y": 300},
            "label": "Here"}))
        .unwrap();
        let bare = render(
            &Ink {
                label: None,
                ..point.clone()
            },
            &map,
            1.0,
            &block,
        )
        .unwrap();
        let card = render(&point, &map, 1.0, &block).unwrap();
        assert!(
            card.rect.width() > bare.rect.width() + 20,
            "the caption widens the mark"
        );
        let arrow = Ink::from_wire(&json!({"shape": "arrow",
            "geometry": {"x1": 100, "y1": 100, "x2": 300, "y2": 200}, "colour": "red"}))
        .unwrap();
        let d = render(&arrow, &map, 1.0, &block).unwrap();
        let tip = d
            .canvas
            .at((299 - d.rect.left) as u32, (199 - d.rect.top) as u32);
        assert!(tip[3] > 200 && tip[2] > 200, "{tip:?}");
        let text = Ink::from_wire(
            &json!({"shape": "text", "geometry": {"x": 10, "y": 10, "size": 14},
            "text": "two\nlines", "colour": "black", "hand": false, "stay": false}),
        )
        .unwrap();
        let d = render(&text, &map, 1.0, &block).unwrap();
        assert!(d.rect.height() >= 40, "two lines: {:?}", d.rect);
    }
}
