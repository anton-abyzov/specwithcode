//! Pointer and keyboard input with SendInput: `act` move, click, scroll, type, press and wait,
//! `cancel`, and the ledger of every key and button this helper holds down.
//!
//! The rules follow the macOS helper (LiveInput.swift):
//!
//! - Every event carries this helper's tag (`hooks::tag`), so the hooks never count it as the
//!   person's input, and every step answers `done` only when the helper's own hooks saw all of
//!   its events within 400 ms (the low level hook, or Raw Input for keys; see hooks.rs). A typed
//!   run, which Raw Input cannot see, may instead be confirmed by the focused field's text
//!   changing within the same 400 ms. Otherwise the step is `unknown_effect` (`ack_timeout`),
//!   which the desktop never retries. Two missed acknowledgements in a row end the session
//!   (`tap_lost`).
//! - No act posts while the person is in control: `paused` after a takeover, `person_input`
//!   until 1.5 s of quiet.
//! - Text goes as Unicode packets in runs of at most 16 UTF-16 units, costed first with the
//!   desktop's formula and refused when over budget.
//! - The ledger records each down as SendInput reports it inserted, and every exit path releases
//!   exactly those, newest first, never a key the person holds. Posting and releasing share one
//!   lock, so after a stop no new down slips in behind the release.
//!
//! Coordinates arrive in frame pixels and the caller's map turns them into physical pixels of the
//! virtual screen (design section 4). The pointer is read back after every move.
//!
//! The pure parts build and test on every OS; posting is Windows only.

use serde_json::{Map, Value, json};

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// How long a step waits for the hook to see its events.
pub const ACK_MS: u64 = 400;
/// The pause after each typed run, so the app in front takes it before the next one.
pub const SETTLE_MS: u64 = 60;
/// Pixels per wheel notch (`WHEEL_DELTA`, 120 units). Three lines of about 16 px each at 100
/// percent; T-05 on the `win` machine measures the real factor.
pub const PX_PER_NOTCH: f64 = 48.0;
const WHEEL_DELTA: f64 = 120.0;

/// One mouse button.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Button {
    Left,
    Right,
    Middle,
}

impl Button {
    pub fn parse(name: &str) -> Option<Button> {
        match name {
            "left" => Some(Button::Left),
            "right" => Some(Button::Right),
            "middle" => Some(Button::Middle),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Button::Left => "left",
            Button::Right => "right",
            Button::Middle => "middle",
        }
    }
}

/// Something this helper pressed and has not released.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Held {
    Key {
        vk: u16,
        extended: bool,
    },
    /// A Unicode packet down without its up.
    Unit(u16),
    Button(Button),
}

impl Held {
    /// The protocol form: `key:<code>` or `button:left|right|middle`.
    pub fn label(self) -> String {
        match self {
            Held::Key { vk, .. } => format!("key:{vk}"),
            Held::Unit(unit) => format!("key:u{unit:04x}"),
            Held::Button(b) => format!("button:{}", b.name()),
        }
    }
}

/// What one event does to the ledger once SendInput reports it inserted.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    None,
    Down(Held),
    Up(Held),
}

/// Every key and button this helper holds, oldest first.
#[derive(Clone, Debug, Default)]
pub struct Ledger {
    held: Vec<Held>,
}

impl Ledger {
    pub fn apply(&mut self, op: Op) {
        match op {
            Op::None => {}
            Op::Down(h) => self.held.push(h),
            Op::Up(h) => {
                if let Some(i) = self.held.iter().rposition(|x| *x == h) {
                    self.held.remove(i);
                }
            }
        }
    }

    pub fn held(&self) -> &[Held] {
        &self.held
    }

    pub fn is_empty(&self) -> bool {
        self.held.is_empty()
    }

    /// At most 16 labels, newest first, as `cancel` and `stop` report them.
    pub fn labels(&self) -> Vec<String> {
        self.held.iter().rev().take(16).map(|h| h.label()).collect()
    }
}

/// The virtual screen in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Screen {
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

/// A physical pixel to SendInput's normalized absolute coordinate on the virtual desktop
/// (0 to 65535). Windows maps a normalized value back with `n * size / 65536`, so this picks the
/// smallest value that lands on the pixel itself.
pub fn normalized(p: i32, origin: i32, size: i32) -> i32 {
    let size = i64::from(size.max(1));
    let offset = i64::from(p - origin).clamp(0, size - 1);
    ((offset * 65536 + size - 1) / size).min(65535) as i32
}

/// A scroll in pixels (positive `dy` scrolls down, positive `dx` right, as on the Mac) to wheel
/// units: vertical is positive up on Windows, horizontal positive right.
pub fn wheel(dx: f64, dy: f64) -> (i32, i32) {
    let units = |px: f64| (px / PX_PER_NOTCH * WHEEL_DELTA).round() as i32;
    (units(dx), -units(dy))
}

/// One act's answer, before it gets its id.
#[derive(Clone, Debug, PartialEq)]
pub struct ActReply {
    pub outcome: &'static str,
    pub reason: Option<String>,
    pub t: f64,
    pub post_t: Option<f64>,
    pub ack_t: Option<f64>,
}

impl ActReply {
    pub fn new(outcome: &'static str, reason: Option<&str>, t: f64) -> Self {
        ActReply {
            outcome,
            reason: reason.map(str::to_string),
            t,
            post_t: None,
            ack_t: None,
        }
    }

    /// The wire reply, which `protocol::encode` reads like the desktop does.
    pub fn json(&self, id: i64) -> Value {
        let mut out = Map::new();
        out.insert("id".into(), id.into());
        out.insert("op".into(), "act".into());
        out.insert("outcome".into(), self.outcome.into());
        out.insert("t".into(), json!(self.t));
        if let Some(reason) = &self.reason {
            out.insert("reason".into(), reason.clone().into());
        }
        if let Some(post) = self.post_t {
            out.insert("postT".into(), json!(post));
        }
        if let Some(ack) = self.ack_t {
            out.insert("ackT".into(), json!(ack));
        }
        Value::Object(out)
    }
}

/// `cancel`'s answer: whether input was in flight, and whether everything was let go.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Released {
    pub stopped: bool,
    pub released: bool,
    pub held: Vec<String>,
}

impl Released {
    pub fn json(&self, id: i64) -> Value {
        let mut out = Map::new();
        out.insert("id".into(), id.into());
        out.insert("op".into(), "cancel".into());
        out.insert("stopped".into(), self.stopped.into());
        out.insert("released".into(), self.released.into());
        if !self.released {
            out.insert("held".into(), json!(self.held));
        }
        Value::Object(out)
    }

    /// The `stop` event this release ends a session with.
    pub fn stop_event(&self, reason: &str) -> Value {
        let mut out = Map::new();
        out.insert("event".into(), "stop".into());
        out.insert("reason".into(), reason.into());
        out.insert("released".into(), self.released.into());
        if !self.released {
            out.insert("held".into(), json!(self.held));
        }
        Value::Object(out)
    }
}

#[cfg(windows)]
pub use windows_input::{Input, cursor, screen};

#[cfg(windows)]
mod windows_input {
    use super::*;
    use crate::hooks::{self, Event, Hooks, helper_time};
    use crate::keys::{self, Segment};
    use std::sync::Arc;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::time::Duration;
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBD_EVENT_FLAGS,
        KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MOUSE_EVENT_FLAGS,
        MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
        MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN,
        MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL, MOUSEINPUT, SendInput,
        VIRTUAL_KEY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_SWAPBUTTON,
        SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    };

    /// Frame pixels to physical pixels, or `None` when the point is not on the observed display.
    pub type Map<'a> = &'a dyn Fn(f64, f64) -> Option<(i32, i32)>;

    struct State {
        ledger: Ledger,
        seq: u32,
        missed: u32,
    }

    struct Step {
        events: Vec<INPUT>,
        ops: Vec<Op>,
    }

    impl Step {
        fn new() -> Self {
            Step {
                events: Vec::new(),
                ops: Vec::new(),
            }
        }

        fn mouse(&mut self, flags: MOUSE_EVENT_FLAGS, dx: i32, dy: i32, data: i32, op: Op) {
            self.events.push(INPUT {
                r#type: INPUT_MOUSE,
                Anonymous: INPUT_0 {
                    mi: MOUSEINPUT {
                        dx,
                        dy,
                        mouseData: data as u32,
                        dwFlags: flags,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            });
            self.ops.push(op);
        }

        fn key(&mut self, vk: u16, scan: u16, flags: KEYBD_EVENT_FLAGS, op: Op) {
            self.events.push(INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(vk),
                        wScan: scan,
                        dwFlags: flags,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            });
            self.ops.push(op);
        }

        fn key_down(&mut self, key: keys::Key) {
            let held = Held::Key {
                vk: key.vk,
                extended: key.extended,
            };
            self.key(key.vk, 0, key_flags(key.extended), Op::Down(held));
        }

        fn key_up(&mut self, key: keys::Key) {
            let held = Held::Key {
                vk: key.vk,
                extended: key.extended,
            };
            self.key(
                key.vk,
                0,
                key_flags(key.extended) | KEYEVENTF_KEYUP,
                Op::Up(held),
            );
        }

        fn button(&mut self, button: Button, down: bool) {
            let flags = match (button, down) {
                (Button::Left, true) => MOUSEEVENTF_LEFTDOWN,
                (Button::Left, false) => MOUSEEVENTF_LEFTUP,
                (Button::Right, true) => MOUSEEVENTF_RIGHTDOWN,
                (Button::Right, false) => MOUSEEVENTF_RIGHTUP,
                (Button::Middle, true) => MOUSEEVENTF_MIDDLEDOWN,
                (Button::Middle, false) => MOUSEEVENTF_MIDDLEUP,
            };
            let held = Held::Button(button);
            let op = if down { Op::Down(held) } else { Op::Up(held) };
            self.mouse(flags, 0, 0, 0, op);
        }

        fn release(&mut self, held: Held) {
            match held {
                Held::Key { vk, extended } => self.key_up(keys::Key { vk, extended }),
                Held::Unit(unit) => {
                    self.key(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, Op::Up(held))
                }
                Held::Button(b) => self.button(b, false),
            }
        }
    }

    fn key_flags(extended: bool) -> KEYBD_EVENT_FLAGS {
        if extended {
            KEYEVENTF_EXTENDEDKEY
        } else {
            KEYBD_EVENT_FLAGS(0)
        }
    }

    /// The virtual screen now.
    pub fn screen() -> Screen {
        // SAFETY: plain metric reads.
        unsafe {
            Screen {
                left: GetSystemMetrics(SM_XVIRTUALSCREEN),
                top: GetSystemMetrics(SM_YVIRTUALSCREEN),
                width: GetSystemMetrics(SM_CXVIRTUALSCREEN),
                height: GetSystemMetrics(SM_CYVIRTUALSCREEN),
            }
        }
    }

    /// Where the pointer is, in physical pixels.
    pub fn cursor() -> Option<(i32, i32)> {
        let mut p = POINT::default();
        // SAFETY: writes one POINT.
        unsafe { GetCursorPos(&mut p) }.ok()?;
        Some((p.x, p.y))
    }

    /// Whether Windows reports this held key or button as down now.
    fn reads_down(held: Held) -> bool {
        let vk = match held {
            Held::Key { vk, .. } => i32::from(vk),
            // A packet has no virtual key of its own; its up was inserted or it was not.
            Held::Unit(_) => return false,
            Held::Button(b) => {
                // GetAsyncKeyState reads physical buttons; SendInput's left is the logical one.
                // SAFETY: plain metric read.
                let swapped = unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0;
                match (b, swapped) {
                    (Button::Left, false) | (Button::Right, true) => 0x01,
                    (Button::Right, false) | (Button::Left, true) => 0x02,
                    (Button::Middle, _) => 0x04,
                }
            }
        };
        // SAFETY: plain state read.
        (unsafe { GetAsyncKeyState(vk) } as u16 & 0x8000) != 0
    }

    /// Posting through SendInput, with the hooks as the proof of delivery.
    /// Reads the length, in UTF-16 units, of the text in the field with keyboard focus, or
    /// `None` when there is no readable plain field. Never reads a password field.
    pub type FieldReader = Box<dyn Fn() -> Option<usize> + Send + Sync>;

    pub struct Input {
        hooks: Arc<Hooks>,
        field: Mutex<Option<FieldReader>>,
        state: Mutex<State>,
        cancels: AtomicU64,
        in_flight: AtomicBool,
        stopped: AtomicBool,
    }

    enum Posted {
        /// Every event went in and the hook saw them all, at this time.
        Acked(f64),
        /// None went in.
        Blocked,
        /// Some or all went in, but the hook did not see them all.
        Unconfirmed,
    }

    impl Input {
        pub fn new(hooks: Arc<Hooks>) -> Self {
            Input {
                hooks,
                field: Mutex::new(None),
                state: Mutex::new(State {
                    ledger: Ledger::default(),
                    seq: 0,
                    missed: 0,
                }),
                cancels: AtomicU64::new(0),
                in_flight: AtomicBool::new(false),
                stopped: AtomicBool::new(false),
            }
        }

        /// The second proof for typed runs. Windows sends a Unicode packet past Raw Input, so where
        /// the keyboard hook is silent, a run is confirmed only when the focused field's text
        /// changed within the same 400 ms (uia.rs `focused_text_len`).
        pub fn set_field_reader(&self, reader: FieldReader) {
            if let Ok(mut field) = self.field.lock() {
                *field = Some(reader);
            }
        }

        fn field_len(&self) -> Option<usize> {
            self.field.lock().ok()?.as_ref()?()
        }

        pub fn hooks(&self) -> &Arc<Hooks> {
            &self.hooks
        }

        /// What this helper holds now, as `cancel` would report it.
        pub fn held(&self) -> Vec<String> {
            self.state
                .lock()
                .map(|s| s.ledger.labels())
                .unwrap_or_default()
        }

        /// Posts one step under the state lock and waits for its acknowledgement.
        fn post(&self, state: &mut State, step: Step, post_t: &mut Option<f64>) -> Posted {
            self.post_with(state, step, post_t, None)
        }

        /// As `post`; when the hooks did not see every event, `effect` may still confirm the step
        /// within the same 400 ms.
        fn post_with(
            &self,
            state: &mut State,
            mut step: Step,
            post_t: &mut Option<f64>,
            effect: Option<&dyn Fn() -> bool>,
        ) -> Posted {
            if step.events.is_empty() {
                return Posted::Acked(helper_time());
            }
            state.seq = (state.seq + 1) % hooks::TAG_STEPS;
            let seq = state.seq;
            for event in &mut step.events {
                // Each INPUT was built with the union member its type names.
                if event.r#type == INPUT_MOUSE {
                    event.Anonymous.mi.dwExtraInfo = hooks::tag(seq);
                } else {
                    event.Anonymous.ki.dwExtraInfo = hooks::tag(seq);
                }
            }
            self.hooks.expect(seq);
            post_t.get_or_insert_with(helper_time);
            // SAFETY: the slice holds fully built INPUT records of the size given.
            let sent = unsafe { SendInput(&step.events, std::mem::size_of::<INPUT>() as i32) };
            let sent = (sent as usize).min(step.events.len());
            for op in &step.ops[..sent] {
                state.ledger.apply(*op);
            }
            if sent == 0 {
                return Posted::Blocked;
            }
            let deadline = std::time::Instant::now() + Duration::from_millis(super::ACK_MS);
            let ack = match effect {
                None => self
                    .hooks
                    .wait_ack(seq, sent as u32, Duration::from_millis(super::ACK_MS)),
                Some(effect) => loop {
                    if let Some(at) =
                        self.hooks
                            .wait_ack(seq, sent as u32, Duration::from_millis(10))
                    {
                        break Some(at);
                    }
                    if effect() {
                        break Some(helper_time());
                    }
                    if std::time::Instant::now() >= deadline {
                        break None;
                    }
                },
            };
            match ack {
                Some(at) if sent == step.events.len() => {
                    state.missed = 0;
                    Posted::Acked(at)
                }
                Some(_) => Posted::Unconfirmed,
                None => {
                    state.missed += 1;
                    if state.missed >= 2 {
                        self.hooks.gap();
                        self.hooks.emit(Event::Stop("tap_lost"));
                    }
                    Posted::Unconfirmed
                }
            }
        }

        /// Moves the real pointer to a physical pixel and reads it back. One corrective move
        /// when it landed more than 1 px away.
        fn move_to(
            &self,
            state: &mut State,
            target: (i32, i32),
            post_t: &mut Option<f64>,
        ) -> Result<f64, &'static str> {
            let s = screen();
            let mut aim = (
                normalized(target.0, s.left, s.width),
                normalized(target.1, s.top, s.height),
            );
            for attempt in 0..2 {
                let mut step = Step::new();
                step.mouse(
                    MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                    aim.0,
                    aim.1,
                    0,
                    Op::None,
                );
                let at = match self.post(state, step, post_t) {
                    Posted::Acked(at) => at,
                    Posted::Blocked => return Err("event_failed"),
                    Posted::Unconfirmed => return Err("ack_timeout"),
                };
                let Some(now) = cursor() else {
                    return Err("pointer_unread");
                };
                let (ex, ey) = (target.0 - now.0, target.1 - now.1);
                if ex.abs() <= 1 && ey.abs() <= 1 {
                    return Ok(at);
                }
                if attempt == 0 {
                    let step_x = (65536 / s.width.max(1)).max(1);
                    let step_y = (65536 / s.height.max(1)).max(1);
                    aim = (
                        (aim.0 + ex * step_x).clamp(0, 65535),
                        (aim.1 + ey * step_y).clamp(0, 65535),
                    );
                }
            }
            Err("pointer_mismatch")
        }

        /// One `act` command, in frame pixels through `map`. Commands of other modules are
        /// `bad_request` here; dispatch routes them elsewhere.
        pub fn act(&self, command: &Value, map: Map<'_>) -> ActReply {
            let refuse =
                |outcome, reason: &str| ActReply::new(outcome, Some(reason), helper_time());
            if self.stopped.load(Ordering::SeqCst) {
                return ActReply::new("stopped", None, helper_time());
            }
            if self.hooks.paused() {
                return refuse("refused", "paused");
            }
            if !self.hooks.quiet() {
                return refuse("refused", "person_input");
            }
            let verb = command.get("verb").and_then(Value::as_str).unwrap_or("");
            let cancels = self.cancels.load(Ordering::SeqCst);
            let Ok(mut state) = self.state.lock() else {
                return refuse("refused", "event_failed");
            };
            self.in_flight.store(true, Ordering::SeqCst);
            let mut post_t = None;
            let result = match verb {
                "move" | "click" | "scroll" => {
                    self.pointer(&mut state, command, verb, map, &mut post_t)
                }
                "type" => {
                    let text = command.get("text").and_then(Value::as_str).unwrap_or("");
                    self.type_text(&mut state, text, cancels, &mut post_t)
                }
                "press" => self.press(&mut state, command, &mut post_t),
                "wait" => {
                    let ms = command.get("ms").and_then(Value::as_f64).unwrap_or(0.0);
                    self.wait(ms, cancels)
                }
                _ => Err(("refused", "bad_request")),
            };
            self.in_flight.store(false, Ordering::SeqCst);
            drop(state);
            let t = helper_time();
            match result {
                Ok(ack) => ActReply {
                    outcome: "done",
                    reason: None,
                    t,
                    post_t,
                    ack_t: ack,
                },
                Err((outcome, reason)) => ActReply {
                    outcome,
                    reason: (!reason.is_empty()).then(|| reason.to_string()),
                    t,
                    post_t,
                    ack_t: None,
                },
            }
        }

        fn pointer(
            &self,
            state: &mut State,
            command: &Value,
            verb: &str,
            map: Map<'_>,
            post_t: &mut Option<f64>,
        ) -> Result<Option<f64>, (&'static str, &'static str)> {
            let num = |k: &str| command.get(k).and_then(Value::as_f64);
            let (Some(x), Some(y)) = (num("x"), num("y")) else {
                return Err(("refused", "bad_request"));
            };
            let Some(target) = map(x + 0.5, y + 0.5) else {
                return Err(("stale_target", ""));
            };
            let at = self.move_to(state, target, post_t).map_err(|reason| {
                if post_t.is_some() {
                    ("unknown_effect", reason)
                } else {
                    ("refused", reason)
                }
            })?;
            let mut step = Step::new();
            match verb {
                "move" => return Ok(Some(at)),
                "click" => {
                    let button = command
                        .get("button")
                        .and_then(Value::as_str)
                        .and_then(Button::parse)
                        .unwrap_or(Button::Left);
                    let count = command.get("count").and_then(Value::as_u64).unwrap_or(1);
                    for _ in 0..count.clamp(1, 3) {
                        step.button(button, true);
                        step.button(button, false);
                    }
                }
                _ => {
                    let (h, v) = wheel(num("dx").unwrap_or(0.0), num("dy").unwrap_or(0.0));
                    if v != 0 {
                        step.mouse(MOUSEEVENTF_WHEEL, 0, 0, v, Op::None);
                    }
                    if h != 0 {
                        step.mouse(MOUSEEVENTF_HWHEEL, 0, 0, h, Op::None);
                    }
                }
            }
            match self.post(state, step, post_t) {
                Posted::Acked(at) => Ok(Some(at)),
                // The move went in; the press did not.
                Posted::Blocked => Err(("unknown_effect", "event_failed")),
                Posted::Unconfirmed => Err(("unknown_effect", "ack_timeout")),
            }
        }

        fn type_text(
            &self,
            state: &mut State,
            text: &str,
            cancels: u64,
            post_t: &mut Option<f64>,
        ) -> Result<Option<f64>, (&'static str, &'static str)> {
            let plan = keys::plan(text);
            if plan.iter().any(|s| matches!(s, Segment::Tab)) {
                return Err(("refused", "focus_key_in_text"));
            }
            if keys::typing_budget_ms(&plan) > keys::MAX_TYPING_MS {
                return Err(("refused", "text_too_long"));
            }
            let mut last = None;
            for (i, segment) in plan.iter().enumerate() {
                if self.cancels.load(Ordering::SeqCst) != cancels || !self.hooks.quiet() {
                    let reason = if self.hooks.quiet() {
                        "cancelled"
                    } else {
                        "person_input"
                    };
                    return Err(if post_t.is_some() {
                        ("unknown_effect", reason)
                    } else {
                        ("stopped", "")
                    });
                }
                if i > 0 {
                    std::thread::sleep(Duration::from_millis(super::SETTLE_MS));
                }
                let mut step = Step::new();
                match segment {
                    Segment::Run(units) => {
                        for &unit in units {
                            step.key(0, unit, KEYEVENTF_UNICODE, Op::Down(Held::Unit(unit)));
                            step.key(
                                0,
                                unit,
                                KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                                Op::Up(Held::Unit(unit)),
                            );
                        }
                    }
                    Segment::Return => {
                        let key = keys::Key {
                            vk: keys::VK_RETURN,
                            extended: false,
                        };
                        step.key_down(key);
                        step.key_up(key);
                    }
                    Segment::Tab => unreachable!("refused above"),
                }
                let before = match segment {
                    Segment::Run(_) => self.field_len(),
                    _ => None,
                };
                let changed = || before.is_some() && self.field_len() != before;
                let effect: Option<&dyn Fn() -> bool> =
                    before.map(|_| &changed as &dyn Fn() -> bool);
                match self.post_with(state, step, post_t, effect) {
                    Posted::Acked(at) => last = Some(at),
                    Posted::Blocked if i == 0 => return Err(("refused", "event_failed")),
                    Posted::Blocked => return Err(("unknown_effect", "event_failed")),
                    Posted::Unconfirmed => return Err(("unknown_effect", "ack_timeout")),
                }
            }
            Ok(last)
        }

        fn press(
            &self,
            state: &mut State,
            command: &Value,
            post_t: &mut Option<f64>,
        ) -> Result<Option<f64>, (&'static str, &'static str)> {
            if command.get("then").is_some() {
                // Capability `chords` is not served yet.
                return Err(("refused", "bad_request"));
            }
            let names: Vec<&str> = command
                .get("keys")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let layout = keys::foreground_layout();
            let stroke =
                keys::chord(&names, &layout).map_err(|refusal| ("refused", refusal.reason()))?;
            let mut step = Step::new();
            for &m in &stroke.modifiers {
                step.key_down(m);
            }
            step.key_down(stroke.key);
            step.key_up(stroke.key);
            for &m in stroke.modifiers.iter().rev() {
                step.key_up(m);
            }
            match self.post(state, step, post_t) {
                Posted::Acked(at) => Ok(Some(at)),
                Posted::Blocked => Err(("refused", "event_failed")),
                Posted::Unconfirmed => Err(("unknown_effect", "ack_timeout")),
            }
        }

        fn wait(&self, ms: f64, cancels: u64) -> Result<Option<f64>, (&'static str, &'static str)> {
            let end =
                std::time::Instant::now() + Duration::from_millis(ms.clamp(0.0, 60_000.0) as u64);
            while std::time::Instant::now() < end {
                if self.cancels.load(Ordering::SeqCst) != cancels {
                    return Err(("stopped", ""));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Ok(None)
        }

        /// Presses and holds one button where the pointer is, for a gesture. The ledger keeps it
        /// until the gesture lets go or a stop releases it.
        pub fn hold_button(&self, button: Button) -> bool {
            let Ok(mut state) = self.state.lock() else {
                return false;
            };
            let mut step = Step::new();
            step.button(button, true);
            let mut post_t = None;
            matches!(self.post(&mut state, step, &mut post_t), Posted::Acked(_))
        }

        /// Presses and holds one key, as a drag holds Shift.
        pub fn hold_key(&self, key: keys::Key) -> bool {
            let Ok(mut state) = self.state.lock() else {
                return false;
            };
            let mut step = Step::new();
            step.key_down(key);
            let mut post_t = None;
            matches!(self.post(&mut state, step, &mut post_t), Posted::Acked(_))
        }

        /// Releases every held key and button, newest first, in up to three passes 40 ms apart.
        /// Returns what Windows still reads as down among what was released, and what the
        /// ledger still holds because SendInput did not take its up.
        fn release_all(&self, state: &mut State) -> Vec<Held> {
            let mut released: Vec<Held> = Vec::new();
            for attempt in 0..3 {
                let held: Vec<Held> = state.ledger.held().iter().rev().copied().collect();
                if held.is_empty() {
                    break;
                }
                if attempt > 0 {
                    std::thread::sleep(Duration::from_millis(40));
                }
                for h in held {
                    let mut step = Step::new();
                    step.release(h);
                    let mut post_t = None;
                    let _ = self.post(state, step, &mut post_t);
                    if !state.ledger.held().contains(&h) {
                        released.push(h);
                    }
                }
            }
            if !released.is_empty() {
                // Windows updates its key state after the hook has seen the event.
                std::thread::sleep(Duration::from_millis(15));
            }
            // A key the person holds too still reads down, and keeps the release gate closed;
            // it is reported, never pressed again.
            let mut stuck: Vec<Held> = released.into_iter().filter(|h| reads_down(*h)).collect();
            stuck.extend(state.ledger.held().iter().copied());
            stuck
        }

        /// `cancel`: ends input in flight and releases everything this helper holds.
        pub fn cancel(&self) -> Released {
            self.cancels.fetch_add(1, Ordering::SeqCst);
            let stopped = self.in_flight.load(Ordering::SeqCst);
            self.release(stopped)
        }

        /// The session ends: no act posts again, and everything held is released.
        pub fn stop(&self) -> Released {
            self.stopped.store(true, Ordering::SeqCst);
            self.cancels.fetch_add(1, Ordering::SeqCst);
            let stopped = self.in_flight.load(Ordering::SeqCst);
            self.release(stopped)
        }

        fn release(&self, stopped: bool) -> Released {
            let Ok(mut state) = self.state.lock() else {
                return Released {
                    stopped,
                    released: false,
                    held: Vec::new(),
                };
            };
            let stuck = self.release_all(&mut state);
            Released {
                stopped,
                released: stuck.is_empty(),
                held: stuck.iter().rev().take(16).map(|h| h.label()).collect(),
            }
        }

        /// Whether Windows reads this key or button as down now.
        pub fn reads_down(held: Held) -> bool {
            reads_down(held)
        }
    }

    impl Drop for Input {
        fn drop(&mut self) {
            if let Ok(mut state) = self.state.lock() {
                let _ = self.release_all(&mut state);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_physical_pixels_onto_the_virtual_desktop() {
        // Windows maps back with n * size / 65536; every pixel must come back to itself.
        for size in [1024, 1366, 1920, 2560, 3840 + 1920] {
            for p in [0, 1, size / 3, size / 2, size - 2, size - 1] {
                let n = normalized(p, 0, size);
                assert!((0..=65535).contains(&n));
                assert_eq!(
                    i64::from(n) * i64::from(size) / 65536,
                    i64::from(p),
                    "{p} of {size}"
                );
            }
        }
        // A monitor left of the primary one has negative coordinates.
        assert_eq!(normalized(-1920, -1920, 3840), 0);
        assert_eq!(normalized(5000, 0, 1024), normalized(1023, 0, 1024));
    }

    #[test]
    fn scrolls_in_wheel_units() {
        assert_eq!(wheel(0.0, 48.0), (0, -120));
        assert_eq!(wheel(24.0, -96.0), (60, 240));
        assert_eq!(wheel(0.0, 0.0), (0, 0));
    }

    #[test]
    fn the_ledger_releases_only_what_it_pressed() {
        let mut ledger = Ledger::default();
        let shift = Held::Key {
            vk: 0x10,
            extended: false,
        };
        ledger.apply(Op::Down(shift));
        ledger.apply(Op::Down(Held::Button(Button::Left)));
        ledger.apply(Op::Up(Held::Button(Button::Right)));
        assert_eq!(ledger.labels(), ["button:left", "key:16"]);
        ledger.apply(Op::Up(Held::Button(Button::Left)));
        ledger.apply(Op::Up(shift));
        assert!(ledger.is_empty());
    }

    #[test]
    fn replies_read_as_the_desktop_reads_them() {
        use crate::protocol::{Platform, encode};
        let mut done = ActReply::new("done", None, 12.5);
        done.post_t = Some(10.0);
        done.ack_t = Some(11.0);
        assert!(encode(&done.json(3), Platform::Windows).is_some());
        let refused = ActReply::new("refused", Some("no_cmd_key"), 1.0);
        assert!(encode(&refused.json(4), Platform::Windows).is_some());
        let unknown = ActReply::new("unknown_effect", Some("ack_timeout"), 1.0);
        assert!(encode(&unknown.json(5), Platform::Windows).is_some());
        let clean = Released {
            stopped: true,
            released: true,
            held: Vec::new(),
        };
        assert!(encode(&clean.json(6), Platform::Windows).is_some());
        let stuck = Released {
            stopped: false,
            released: false,
            held: vec!["button:left".into(), "key:16".into()],
        };
        assert!(encode(&stuck.json(7), Platform::Windows).is_some());
        assert!(encode(&stuck.stop_event("escape"), Platform::Windows).is_some());
    }
}
