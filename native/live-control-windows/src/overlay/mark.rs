//! The Persi Jarvis mark that flies to a point (`fly`).
//!
//! The outlines are the 24 unit master of `assets/brand/persi-jarvis/mark-light.svg`, the same
//! numbers `native/live-control/LiveJarvisMark.swift` draws on the Mac. Each ring is x, y pairs,
//! y down: fill the bubble, then the pointer or the voice bars on it, each nonzero. The flight
//! timing follows the Mac: distance over 1500 points a second, between 0.35 s and 0.75 s, on an
//! arc that lifts by a quarter of the distance, at most 140 points.
//!
//! Not routed by dispatch yet, so it serves no capability.

use super::Canvas;
use crate::displays::Rect;

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

pub const BUBBLE: &[&[f32]] = &[&[
    8.46, 19.91, 10.89, 20.77, 13.46, 20.99, 16.0, 20.53, 18.34, 19.45, 20.32, 17.8, 21.82, 15.7,
    22.73, 13.29, 22.99, 10.72, 22.59, 8.17, 21.54, 5.81, 19.93, 3.8, 17.86, 2.26, 15.47, 1.31,
    12.91, 1.0, 10.35, 1.35, 7.97, 2.35, 5.93, 3.92, 4.35, 5.96, 3.35, 8.34, 2.99, 10.89, 3.3,
    13.45, 4.25, 15.85, 2.63, 20.65, 2.59, 20.87, 2.6, 21.1, 2.67, 21.31, 2.79, 21.5, 2.95, 21.66,
    3.15, 21.77, 3.37, 21.82, 3.59, 21.82, 3.81, 21.77,
]];
pub const CURSOR: &[&[f32]] = &[&[
    11.07, 8.17, 16.56, 10.27, 16.76, 10.38, 16.93, 10.53, 17.05, 10.72, 17.12, 10.93, 17.14,
    11.15, 17.1, 11.38, 17.01, 11.58, 16.87, 11.76, 16.69, 11.89, 16.48, 11.98, 14.79, 12.44,
    14.67, 12.49, 14.57, 12.57, 14.49, 12.67, 14.44, 12.79, 13.98, 14.48, 13.89, 14.69, 13.76,
    14.87, 13.58, 15.01, 13.38, 15.1, 13.15, 15.14, 12.93, 15.12, 12.72, 15.05, 12.53, 14.93,
    12.38, 14.76, 12.27, 14.56, 10.17, 9.07, 10.13, 8.9, 10.13, 8.72, 10.18, 8.55, 10.27, 8.4,
    10.4, 8.27, 10.55, 8.18, 10.72, 8.13, 10.9, 8.13, 11.07, 8.17,
]];
pub const VOICE: &[&[f32]] = &[
    &[
        8.0, 8.0, 8.26, 8.03, 8.5, 8.13, 8.71, 8.29, 8.87, 8.5, 8.97, 8.74, 9.0, 9.0, 9.0, 13.0,
        8.97, 13.26, 8.87, 13.5, 8.71, 13.71, 8.5, 13.87, 8.26, 13.97, 8.0, 14.0, 7.74, 13.97, 7.5,
        13.87, 7.29, 13.71, 7.13, 13.5, 7.03, 13.26, 7.0, 13.0, 7.0, 9.0, 7.03, 8.74, 7.13, 8.5,
        7.29, 8.29, 7.5, 8.13, 7.74, 8.03, 8.0, 8.0,
    ],
    &[
        11.0, 5.0, 11.26, 5.03, 11.5, 5.13, 11.71, 5.29, 11.87, 5.5, 11.97, 5.74, 12.0, 6.0, 12.0,
        16.0, 11.97, 16.26, 11.87, 16.5, 11.71, 16.71, 11.5, 16.87, 11.26, 16.97, 11.0, 17.0,
        10.74, 16.97, 10.5, 16.87, 10.29, 16.71, 10.13, 16.5, 10.03, 16.26, 10.0, 16.0, 10.0, 6.0,
        10.03, 5.74, 10.13, 5.5, 10.29, 5.29, 10.5, 5.13, 10.74, 5.03, 11.0, 5.0,
    ],
    &[
        14.0, 7.0, 14.26, 7.03, 14.5, 7.13, 14.71, 7.29, 14.87, 7.5, 14.97, 7.74, 15.0, 8.0, 15.0,
        14.0, 14.97, 14.26, 14.87, 14.5, 14.71, 14.71, 14.5, 14.87, 14.26, 14.97, 14.0, 15.0,
        13.74, 14.97, 13.5, 14.87, 13.29, 14.71, 13.13, 14.5, 13.03, 14.26, 13.0, 14.0, 13.0, 8.0,
        13.03, 7.74, 13.13, 7.5, 13.29, 7.29, 13.5, 7.13, 13.74, 7.03, 14.0, 7.0,
    ],
    &[
        17.0, 9.0, 17.26, 9.03, 17.5, 9.13, 17.71, 9.29, 17.87, 9.5, 17.97, 9.74, 18.0, 10.0, 18.0,
        12.0, 17.97, 12.26, 17.87, 12.5, 17.71, 12.71, 17.5, 12.87, 17.26, 12.97, 17.0, 13.0,
        16.74, 12.97, 16.5, 12.87, 16.29, 12.71, 16.13, 12.5, 16.03, 12.26, 16.0, 12.0, 16.0, 10.0,
        16.03, 9.74, 16.13, 9.5, 16.29, 9.29, 16.5, 9.13, 16.74, 9.03, 17.0, 9.0,
    ],
];
/// Colours as 0xRRGGBB: the bubble and its pointer, at rest and acting.
pub const REST_BUBBLE: u32 = 0x6D4FB5;
pub const REST_POINTER: u32 = 0xFFFFFF;
pub const ACTIVE_BUBBLE: u32 = 0xEAA620;
pub const ACTIVE_POINTER: u32 = 0x241A00;
/// The keyline behind the bubble, so it reads over any window.
pub const KEYLINE: u32 = 0xFFFFFF;
pub const KEYLINE_ALPHA: f32 = 0.92;

/// The mark's side at 96 DPI, in pixels.
pub const SIZE: f64 = 32.0;
/// The gap between the mark and the point it parks beside, at 96 DPI.
pub const GAP: f64 = 6.0;

/// What sits on the bubble.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Look {
    Pointer,
    Voice,
}

fn rings(outlines: &[&[f32]], scale: f32, dx: f32, dy: f32) -> Vec<Vec<(f32, f32)>> {
    outlines
        .iter()
        .map(|r| {
            r.chunks_exact(2)
                .map(|p| (p[0] * scale + dx, p[1] * scale + dy))
                .collect()
        })
        .collect()
}

/// The mark drawn in a square of `size` pixels.
pub fn render(size: u32, active: bool, look: Look) -> Canvas {
    let mut c = Canvas::new(size, size);
    // The keyline is the bubble grown by 1.5 px about the centre of its round part.
    let s = size as f32 / 24.0;
    let grow = (size as f32 + 3.0) / size as f32;
    let (cx, cy) = (13.0 * s, 11.0 * s);
    let keyline = rings(BUBBLE, s * grow, cx - cx * grow, cy - cy * grow);
    c.polygons(&keyline, KEYLINE, KEYLINE_ALPHA);
    let (bubble, on) = if active {
        (ACTIVE_BUBBLE, ACTIVE_POINTER)
    } else {
        (REST_BUBBLE, REST_POINTER)
    };
    c.polygons(&rings(BUBBLE, s, 0.0, 0.0), bubble, 1.0);
    let top = match look {
        Look::Pointer => CURSOR,
        Look::Voice => VOICE,
    };
    c.polygons(&rings(top, s, 0.0, 0.0), on, 1.0);
    c
}

/// The mark's side in pixels on a display of `scale` (1.0 at 96 DPI).
pub fn size(scale: f64) -> u32 {
    (SIZE * scale).round().max(8.0) as u32
}

/// How long a flight of `distance` physical pixels takes on a display of `scale`.
pub fn flight(distance: f64, scale: f64) -> std::time::Duration {
    let points = distance / scale.max(0.1);
    std::time::Duration::from_secs_f64((points / 1500.0).clamp(0.35, 0.75))
}

/// Where a flight is at `progress` (0 to 1): eased, on an arc lifted upward on screen.
pub fn position(from: (f64, f64), to: (f64, f64), progress: f64, scale: f64) -> (f64, f64) {
    let t = progress.clamp(0.0, 1.0);
    let e = 1.0 - (1.0 - t).powi(3);
    let (dx, dy) = (to.0 - from.0, to.1 - from.1);
    let distance = dx.hypot(dy);
    if distance == 0.0 {
        return to;
    }
    // The unit normal that points up the screen (y down).
    let mut normal = (-dy / distance, dx / distance);
    if normal.1 > 0.0 {
        normal = (-normal.0, -normal.1);
    }
    let lift = (distance * 0.25).min(140.0 * scale) * (std::f64::consts::PI * t).sin();
    (
        from.0 + dx * e + normal.0 * lift,
        from.1 + dy * e + normal.1 * lift,
    )
}

/// The top left of a mark of `size` parked beside `target`: on its left, or on its right when
/// the left has no room, centred on it vertically, inside `bounds`.
pub fn park(target: (i32, i32), size: i32, gap: i32, bounds: Rect) -> (i32, i32) {
    let left = target.0 - gap - size;
    let x = if left >= bounds.left {
        left
    } else {
        (target.0 + gap).min(bounds.right - size)
    };
    let y = (target.1 - size / 2).clamp(bounds.top, (bounds.bottom - size).max(bounds.top));
    (x, y)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_mark_paints_its_bubble_and_pointer() {
        let c = render(48, false, Look::Pointer);
        assert!(c.painted() > 48 * 48 / 2, "{}", c.painted());
        // Below the pointer, inside the round part: the bubble colour, opaque.
        assert_eq!(c.at(26, 36), [0xB5, 0x4F, 0x6D, 255]);
        // The pointer sits on the bubble: white near its middle.
        let m = c.at((13.64 * 2.0) as u32, (11.64 * 2.0) as u32);
        assert_eq!(m, [255, 255, 255, 255]);
        // Corners stay clear.
        assert_eq!(c.at(47, 0)[3], 0);
        let a = render(48, true, Look::Voice);
        assert!(a.painted() > 48 * 48 / 2);
        assert_eq!(
            a.at(26, 36),
            [0x20, 0xA6, 0xEA, 255],
            "acting changes the colour"
        );
    }

    #[test]
    fn flights_follow_the_mac_timing_and_arc() {
        assert_eq!(flight(0.0, 1.0).as_millis(), 350);
        assert_eq!(flight(900.0, 1.0).as_millis(), 600);
        assert_eq!(flight(5000.0, 1.0).as_millis(), 750);
        // At 150 percent the same distance in points takes the same time.
        assert_eq!(flight(1350.0, 1.5).as_millis(), 600);
        let (a, b) = ((100.0, 500.0), (900.0, 500.0));
        assert_eq!(position(a, b, 0.0, 1.0), a);
        assert_eq!(position(a, b, 1.0, 1.0), b);
        let mid = position(a, b, 0.5, 1.0);
        assert!(
            mid.1 < 500.0 - 139.0,
            "the arc lifts up the screen: {mid:?}"
        );
        let down = position((0.0, 0.0), (0.0, 400.0), 0.5, 1.0);
        assert!(
            down.0.abs() > 50.0,
            "a vertical flight bows sideways: {down:?}"
        );
    }

    #[test]
    fn the_mark_parks_on_the_left_unless_there_is_no_room() {
        let b = Rect::new(0, 0, 1024, 768);
        assert_eq!(park((500, 300), 32, 6, b), (462, 284));
        assert_eq!(park((20, 300), 32, 6, b), (26, 284));
        assert_eq!(park((20, 5), 32, 6, b), (26, 0));
        assert_eq!(park((1020, 760), 32, 6, b), (982, 736));
    }
}
