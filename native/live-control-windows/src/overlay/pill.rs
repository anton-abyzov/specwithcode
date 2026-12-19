//! The status pill that follows `state`: what Persi Jarvis is doing, a microphone button and a
//! Stop button. It sits at the bottom centre of the display's work area, takes clicks on its own
//! shape only and never takes focus.
//!
//! Not routed by dispatch yet, so it serves no capability.

use super::{Canvas, TextFn};

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// Sizes at 96 DPI, in pixels. Text is `--text-sm` (14 px); pills are fully round.
pub const HEIGHT: f64 = 40.0;
pub const PAD: f64 = 6.0;
pub const BUTTON: f64 = 28.0;
pub const TEXT: f64 = 14.0;
/// Above the bottom of the work area.
pub const MARGIN: f64 = 24.0;

pub const SURFACE: u32 = 0x17122E;
pub const SURFACE_ALPHA: f32 = 0.94;
pub const EDGE: u32 = 0xFFFFFF;
pub const EDGE_ALPHA: f32 = 0.14;
pub const INK: u32 = 0xFFFFFF;
pub const MIC: u32 = 0xA88CF6;
pub const MIC_INK: u32 = 0x160B33;
pub const STOP: u32 = 0x3A3150;

/// The words for each `state` (protocol.ts `LIVE_AGENT_STATES`). A `state` with a `label`
/// shows that instead.
pub fn words(state: &str) -> &'static str {
    match state {
        "listening" => "Listening",
        "thinking" => "Thinking",
        "working" => "Working",
        "waiting" => "Waiting for you",
        "paused" => "Paused",
        "error" => "Something went wrong",
        "done" => "Done",
        _ => "Persi Jarvis",
    }
}

/// Where things are on the pill, in its own pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Layout {
    pub width: u32,
    pub height: u32,
    /// The microphone button's centre and radius.
    pub mic: (f64, f64, f64),
    /// The Stop button: left, top, width, height.
    pub stop: (f64, f64, f64, f64),
    pub text_x: f64,
}

/// What a click on the pill hits.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hit {
    Microphone,
    Stop,
    Body,
}

impl Layout {
    pub fn hit(&self, x: f64, y: f64) -> Hit {
        let (mx, my, mr) = self.mic;
        if (x - mx).hypot(y - my) <= mr {
            return Hit::Microphone;
        }
        let (l, t, w, h) = self.stop;
        if x >= l && x < l + w && y >= t && y < t + h {
            return Hit::Stop;
        }
        Hit::Body
    }
}

/// The pill for `text` at `scale` (1.0 at 96 DPI), given the text's pixel width and the Stop
/// label's.
pub fn layout(scale: f64, text_width: u32, stop_width: u32) -> Layout {
    let h = (HEIGHT * scale).round();
    let pad = (PAD * scale).round();
    let b = (BUTTON * scale).round();
    let gap = (10.0 * scale).round();
    let stop_w = f64::from(stop_width) + 2.0 * (12.0 * scale).round();
    let width = pad + b + gap + f64::from(text_width) + gap + stop_w + pad;
    Layout {
        width: width as u32,
        height: h as u32,
        mic: (pad + b / 2.0, h / 2.0, b / 2.0),
        stop: (width - pad - stop_w, (h - b) / 2.0, stop_w, b),
        text_x: pad + b + gap,
    }
}

/// Draws the pill. `label` replaces the state's words.
pub fn render(state: &str, label: Option<&str>, scale: f64, text: TextFn) -> (Canvas, Layout) {
    let words = label.unwrap_or(words(state));
    let px = (TEXT * scale).round() as u32;
    let line = text(words, px, false);
    let stop = text("Stop", px, true);
    let l = layout(
        scale,
        line.as_ref().map_or(0, |m| m.width),
        stop.as_ref().map_or((28.0 * scale) as u32, |m| m.width),
    );
    let mut c = Canvas::new(l.width, l.height);
    let (w, h) = (l.width as f32, l.height as f32);
    c.round_rect(0.0, 0.0, w, h, h / 2.0, EDGE, EDGE_ALPHA);
    c.round_rect(
        1.0,
        1.0,
        w - 2.0,
        h - 2.0,
        h / 2.0 - 1.0,
        SURFACE,
        SURFACE_ALPHA,
    );
    // The microphone: a filled circle with a capsule, a stand and a base.
    let (mx, my, mr) = l.mic;
    let (mx, my, mr) = (mx as f32, my as f32, mr as f32);
    let active = state == "listening";
    c.disc(mx, my, mr, MIC, if active { 1.0 } else { 0.85 });
    let s = mr / 14.0;
    c.line(
        (mx, my - 6.0 * s),
        (mx, my + 1.0 * s),
        6.0 * s,
        MIC_INK,
        1.0,
    );
    c.line(
        (mx, my + 4.0 * s),
        (mx, my + 7.0 * s),
        1.6 * s,
        MIC_INK,
        1.0,
    );
    c.line(
        (mx - 3.5 * s, my + 7.5 * s),
        (mx + 3.5 * s, my + 7.5 * s),
        1.6 * s,
        MIC_INK,
        1.0,
    );
    let (sl, st, sw, sh) = l.stop;
    c.round_rect(
        sl as f32,
        st as f32,
        sw as f32,
        sh as f32,
        sh as f32 / 2.0,
        STOP,
        1.0,
    );
    if let Some(m) = &line {
        let y = ((f64::from(l.height) - f64::from(m.height)) / 2.0).round() as i32;
        c.text(l.text_x.round() as i32, y, m, INK, 1.0);
    }
    if let Some(m) = &stop {
        let x = (sl + (sw - f64::from(m.width)) / 2.0).round() as i32;
        let y = ((f64::from(l.height) - f64::from(m.height)) / 2.0).round() as i32;
        c.text(x, y, m, INK, 1.0);
    }
    (c, l)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::overlay::TextMask;

    fn block(s: &str, px: u32, _: bool) -> Option<TextMask> {
        let w = px / 2 * s.chars().count() as u32;
        Some(TextMask {
            width: w,
            height: px,
            coverage: vec![255; (w * px) as usize],
        })
    }

    #[test]
    fn every_state_has_plain_words() {
        for s in [
            "idle",
            "listening",
            "thinking",
            "working",
            "waiting",
            "paused",
            "error",
            "done",
        ] {
            let w = words(s);
            assert!(!w.is_empty() && !w.contains('\u{2014}') && !w.ends_with('.'));
        }
        assert_eq!(words("idle"), "Persi Jarvis");
    }

    #[test]
    fn clicks_hit_the_buttons_and_the_body() {
        let (c, l) = render("working", None, 1.0, &block);
        assert_eq!((c.width, c.height), (l.width, l.height));
        assert_eq!(l.height, 40);
        let (mx, my, _) = l.mic;
        assert_eq!(l.hit(mx, my), Hit::Microphone);
        let (sl, st, sw, sh) = l.stop;
        assert_eq!(l.hit(sl + sw / 2.0, st + sh / 2.0), Hit::Stop);
        assert_eq!(l.hit(l.text_x + 2.0, f64::from(l.height) / 2.0), Hit::Body);
        // Opaque where it takes clicks, clear at its round ends' corners.
        assert_eq!(c.at(l.width / 2, l.height / 2)[3], 255);
        assert_eq!(c.at(0, 0)[3], 0);
        // A label replaces the words and widens the pill.
        let (_, wide) = render("working", Some("Opening the Settings app"), 1.0, &block);
        assert!(wide.width > l.width);
        // At 150 percent everything grows.
        let (_, big) = render("working", None, 1.5, &block);
        assert_eq!(big.height, 60);
    }
}
