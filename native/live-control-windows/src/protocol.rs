//! Strict readers of protocol version 7, ported from packages/shared/src/liveAgent/protocol.ts.
//! Every reader fails closed: an unknown key, a wrong type or an oversized value is refused.
//! `tests/fixtures.rs` replays every line of fixtures.json through both platforms.
//!
//! Strings are measured in UTF-16 code units and numbers are read as JavaScript numbers, so a
//! length or an integer check gives the same answer as the desktop's reader.

use serde_json::{Map, Value};

pub const PROTOCOL_VERSION: i64 = 7;
pub const MAX_RECORD_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_ID: f64 = 2_147_483_647.0;
const MAX_T: f64 = 9_007_199_254_740_991.0;
const MAX_FRAME_EDGE: f64 = 1280.0;
const MAX_COORD: f64 = MAX_FRAME_EDGE - 1.0;
const MAX_FRAME_BASE64: usize = MAX_RECORD_BYTES - 64 * 1024;
const MAX_ELEMENTS: f64 = 150.0;
const MAX_ELEMENT_NAME: usize = 200;
const MAX_ROLE: usize = 64;
const MAX_TYPE_TEXT: usize = 2000;
const MAX_SAY_TEXT: usize = 500;
const MAX_OPEN_NAME: usize = 200;
const MAX_INK_LABEL: usize = 60;
const MAX_HANDOFF_TEXT: usize = 2000;
const MAX_TEXT: usize = 2000;
const MAX_WAIT_MS: f64 = 5000.0;
const MAX_SCROLL_PX: f64 = 6000.0;
const MAX_INK_RADIUS: f64 = MAX_FRAME_EDGE / 2.0;
const MAX_RECIPIENTS: usize = 8;
const MAX_LABEL_MARKS: usize = 12;
const MAX_LABEL_FLAGS: usize = 16;
const MAX_LABEL_SKIPS: usize = 8;
const MAX_LABEL_ITEMS: usize = 400;
const MAX_LABEL_NAME: usize = 300;
const MAX_LABEL_DOCUMENT: usize = 2048;
const MAX_CHORD_PENDING: usize = 80;
const MAX_FOLDER_RESULTS: f64 = 20.0;
const MAX_FOLDER_QUERY: usize = 100;
const MAX_FOLDER_PATH: usize = 1024;
const MAX_APP_INDEX: usize = 4000;
const MAX_APP_NAMES: usize = 6;
const MAX_VISIT_URL: usize = 200;
const SAMPLE_LIMIT: usize = 256 * 1024;
const TEXT_FONT_MAX: usize = 64;
const PRACTICE_SAID_MAX: usize = 600;
// Gestures, limits.ts.
const MAX_STROKES: usize = 64;
const MAX_STROKE_POINTS: usize = 4000;
const MAX_GESTURE_MS: f64 = 20_000.0;
const GESTURE_HZ: f64 = 125.0;
const MIN_DRAW_SPEED: f64 = 100.0;
const MAX_DRAW_SPEED: f64 = 3000.0;
const TRAVEL_SPEED: f64 = 2400.0;
const DRAG_SPEED: f64 = 1200.0;
const MAX_DRAG_VIA: usize = 16;
const MAX_DRAG_HOLD_MS: f64 = 3000.0;
const MIN_DRAG_MS: f64 = 100.0;
const MAX_DRAG_MS: f64 = 10_000.0;
const STROKE_DOWN_MS: f64 = 30.0;
const STROKE_UP_MS: f64 = 20.0;
const DRAG_END_MS: f64 = 120.0;
const DRAG_NUDGE_PX: f64 = 6.0;
const GESTURE_EASE_MS: f64 = 40.0;
const MIN_STROKE_PX: f64 = 8.0;
const MAX_HANDWRITE_TEXT: f64 = 80.0;
const MAX_INK_TEXT: usize = 200;
const MAX_INK_TEXT_LINES: usize = 3;
const MIN_INK_TEXT_SIZE: f64 = 8.0;
const MAX_INK_TEXT_SIZE: f64 = 200.0;
const MAX_INK_WIDTH: f64 = 24.0;
const MAX_PLACE: usize = 4;
const MIN_PLACE_PERCENT: f64 = 10.0;

pub const MODES: &[&str] = &["guide", "act", "dry-run"];
pub const PERMISSION_NAMES: &[&str] = &[
    "microphone",
    "speech",
    "screen",
    "accessibility",
    "inputMonitoring",
];
pub const PERMISSION_STATES: &[&str] = &[
    "missing",
    "denied",
    "granted",
    "restricted",
    "relaunch",
    "notRequired",
];
const PERMISSION_ACTIONS: &[&str] = &["check", "request", "openPane", "reveal", "voiceCheck"];
const REVEAL_PERMISSIONS: &[&str] = &["screen", "accessibility", "inputMonitoring"];
const STATES: &[&str] = &[
    "idle",
    "listening",
    "thinking",
    "working",
    "waiting",
    "paused",
    "error",
    "done",
];
pub const CAPABILITIES: &[&str] = &[
    "capture",
    "elements",
    "ink",
    "input",
    "speech",
    "voice",
    "takeover",
    "companion",
    "handoff",
    "apps",
    "folders",
    "openContext",
    "focusFrame",
    "facts",
    "waitTarget",
    "micWatch",
    "quiet",
    "recordable",
    "listen",
    "textWindow",
    "cloudSpeech",
    "localSpeech",
    "labels",
    "chords",
    "files",
    "showInput",
    "windowTargets",
    "talkShortcut",
];
pub const GESTURE_CAPABILITIES: &[&str] = &[
    "drag",
    "draw",
    "inkText",
    "inkPath",
    "inkStay",
    "place",
    "hitTest",
    "windowFrame",
];
pub const OPS: &[&str] = &[
    "hello",
    "permissions",
    "start",
    "observe",
    "act",
    "waitChange",
    "fly",
    "ink",
    "confirm",
    "handoff",
    "say",
    "state",
    "cancel",
    "apps",
    "folders",
    "facts",
    "recordable",
    "listen",
    "textWindow",
    "speechKey",
    "labels",
    "showInput",
    "windowTargets",
    "selectWindow",
    "hitTest",
];
const WITHHELD: &[&str] = &[
    "secure_input",
    "locked",
    "persi_front",
    "denied_app",
    "no_permission",
    "no_display",
    "no_frame",
    "stopped",
    "other_app",
    "shared_app_away",
];
/// Windows only: an administrator window in front, or the secure desktop.
pub const WINDOWS_WITHHELD: &[&str] = &["elevated_front", "secure_desktop"];
/// Act refusals the Windows helper adds.
pub const WINDOWS_ACT_REFUSALS: &[&str] = &["elevated_target", "no_cmd_key"];
const ACT_OUTCOMES: &[&str] = &[
    "done",
    "refused",
    "stale_target",
    "unknown_effect",
    "stopped",
];
const CONFIRM_ANSWERS: &[&str] = &["approve", "cancel", "timeout"];
const HANDOFF_ANSWERS: &[&str] = &["send", "cancel"];
pub const HELPER_ERRORS: &[&str] = &[
    "bad_request",
    "version_mismatch",
    "not_started",
    "already_started",
    "no_permission",
    "unknown_observation",
    "stale_observation",
    "guide_mode",
    "busy",
    "stopped",
    "too_large",
    "unsupported",
    "internal",
    "cancelled",
];
pub const STOP_REASONS: &[&str] = &[
    "escape",
    "stop_button",
    "lock",
    "sleep",
    "user_switch",
    "quit",
    "tap_lost",
    "pipe_closed",
    "permission_revoked",
    "idle_timeout",
    "error",
];
const CHANGE_KINDS: &[&str] = &["frame", "region", "element"];
const UTTERANCE_ENDS: &[&str] = &["silence", "noise", "cap", "finish"];
const SPEECH_FALLBACK_REASONS: &[&str] = &[
    "no_key",
    "connect_failed",
    "timeout",
    "provider_error",
    "expired",
    "lost",
    "model_missing",
    "model_failed",
    "not_built",
];
const SPEECH_KEY_LOST_REASONS: &[&str] = &["expired", "no_key"];
const PRACTICE_PHASES: &[&str] = &[
    "listening",
    "recognizing",
    "heard",
    "day",
    "sunset",
    "night",
    "missed",
    "silence",
    "unavailable",
    "noPermission",
    "noRecognizer",
    "noMicrophone",
    "playbackFailed",
];
const OBSERVE_YIELDS: &[&str] = &["persi", "any"];
const WINDOW_ACTIONS: &[&str] = &["full", "fill", "bigger", "smaller", "restore", "exit"];
const INK_COLOURS: &[&str] = &[
    "red", "orange", "yellow", "green", "blue", "purple", "pink", "white", "black", "gray",
];
const DRAG_MODIFIERS: &[&str] = &["shift", "alt"];
const BUTTONS: &[&str] = &["left", "right", "middle"];
const APP_PLACES: &[&str] = &["system", "applications", "home", "other", "proxy"];
const MODIFIER_KEYS: &[&str] = &["cmd", "ctrl", "alt", "shift", "fn"];
const NAMED_KEYS: &[&str] = &[
    "return",
    "enter",
    "tab",
    "space",
    "escape",
    "delete",
    "backspace",
    "up",
    "down",
    "left",
    "right",
    "home",
    "end",
    "pageup",
    "pagedown",
    "f1",
    "f2",
    "f3",
    "f4",
    "f5",
    "f6",
    "f7",
    "f8",
    "f9",
    "f10",
    "f11",
    "f12",
];
const WINDOW_SLOTS: &[(&str, [f64; 4])] = &[
    ("fill", [0.0, 0.0, 1.0, 1.0]),
    ("left", [0.0, 0.0, 0.5, 1.0]),
    ("right", [0.5, 0.0, 0.5, 1.0]),
    ("top", [0.0, 0.0, 1.0, 0.5]),
    ("bottom", [0.0, 0.5, 1.0, 0.5]),
    ("top-left", [0.0, 0.0, 0.5, 0.5]),
    ("top-right", [0.5, 0.0, 0.5, 0.5]),
    ("bottom-left", [0.0, 0.5, 0.5, 0.5]),
    ("bottom-right", [0.5, 0.5, 0.5, 0.5]),
    ("left-third", [0.0, 0.0, 1.0 / 3.0, 1.0]),
    ("middle-third", [1.0 / 3.0, 0.0, 1.0 / 3.0, 1.0]),
    ("right-third", [2.0 / 3.0, 0.0, 1.0 / 3.0, 1.0]),
    ("left-two-thirds", [0.0, 0.0, 2.0 / 3.0, 1.0]),
    ("right-two-thirds", [1.0 / 3.0, 0.0, 2.0 / 3.0, 1.0]),
    ("top-third", [0.0, 0.0, 1.0, 1.0 / 3.0]),
    ("bottom-third", [0.0, 2.0 / 3.0, 1.0, 1.0 / 3.0]),
    ("center", [1.0 / 8.0, 1.0 / 8.0, 3.0 / 4.0, 3.0 / 4.0]),
];

/// Windows protected apps: protectedApps.ts and the `denylistWindows` fixture section.
pub const WINDOWS_DENIED_APP_IDS: &[&str] = &[
    "1password.exe",
    "bitwarden.exe",
    "keepass.exe",
    "keepassxc.exe",
    "dashlane.exe",
    "lastpass.exe",
    "credentialuibroker.exe",
    "consent.exe",
    "lockapp.exe",
    "logonui.exe",
    "systemsettings.exe",
];
pub const WINDOWS_PERSI_APP_IDS: &[&str] = &[
    "persi.exe",
    "persi--nightly-.exe",
    "specwithcode.exe",
    "specwithcode--nightly-.exe",
    "persi-live-control.exe",
];
pub const WINDOWS_TERMINAL_APP_IDS: &[&str] = &[
    "windowsterminal.exe",
    "wt.exe",
    "openconsole.exe",
    "conhost.exe",
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "wsl.exe",
    "bash.exe",
];
/// macOS protected bundle ids, for the macOS share reader (protectedApps.ts).
const MAC_DENIED_BUNDLE_IDS: &[&str] = &[
    "com.1password.1password",
    "com.agilebits.onepassword7",
    "com.agilebits.onepassword-osx",
    "com.bitwarden.desktop",
    "com.lastpass.lastpass",
    "com.dashlane.dashlane",
    "com.dashlane.dashlanephonefinal",
    "org.keepassxc.keepassxc",
    "com.apple.keychainaccess",
    "com.apple.passwords",
    "com.apple.systempreferences",
    "com.apple.settings",
    "com.apple.securityagent",
];
const MAC_PERSI_PREFIXES: &[&str] = &["com.specweave.studio", "com.specweave.specweavestudio"];

/// Which helper's forms a reader accepts. The Windows helper reads and writes `Windows`; the
/// fixture replay also runs every macOS line through `MacOS`, which must match the Mac readers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Platform {
    MacOS,
    Windows,
}

/// A request that passed its reader.
#[derive(Clone, Debug)]
pub struct Request {
    pub id: i64,
    pub op: String,
    pub value: Map<String, Value>,
}

impl Request {
    pub fn get(&self, key: &str) -> Option<&Value> {
        self.value.get(key)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MessageType {
    Reply,
    Event,
}

// ---------------------------------------------------------------------------------------------
// Primitives, as protocol.ts defines them

type Rec = Map<String, Value>;

fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

/// The record, without its newline, fits the cap once the newline is added.
pub fn record_fits(line: &str) -> bool {
    line.len() < MAX_RECORD_BYTES
}

fn keys(v: &Rec, required: &[&str], optional: &[&str]) -> bool {
    required.iter().all(|k| v.contains_key(*k))
        && v.keys()
            .all(|k| required.contains(&k.as_str()) || optional.contains(&k.as_str()))
}

fn number(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64(),
        _ => None,
    }
}

fn int(v: Option<&Value>, min: f64, max: f64) -> bool {
    number(v).is_some_and(|n| n.is_finite() && n.fract() == 0.0 && n >= min && n <= max)
}

fn num(v: Option<&Value>, min: f64, max: f64) -> bool {
    number(v).is_some_and(|n| n.is_finite() && n >= min && n <= max)
}

fn boolean(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Bool(_)))
}

fn is_true(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Bool(true)))
}

fn string(v: Option<&Value>) -> Option<&str> {
    match v {
        Some(Value::String(s)) => Some(s),
        _ => None,
    }
}

fn record(v: Option<&Value>) -> Option<&Rec> {
    match v {
        Some(Value::Object(o)) => Some(o),
        _ => None,
    }
}

fn array(v: Option<&Value>) -> Option<&Vec<Value>> {
    match v {
        Some(Value::Array(a)) => Some(a),
        _ => None,
    }
}

fn one_of(list: &[&str], v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| list.contains(&s))
}

fn optional(v: Option<&Value>, check: impl FnOnce(Option<&Value>) -> bool) -> bool {
    v.is_none() || check(v)
}

fn is_null(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Null))
}

/// General categories Cc, Cf, Zl and Zp (`LABEL_CONTROL`), Unicode 15.1.
fn is_label_control(c: char) -> bool {
    let u = c as u32;
    c.is_control()
        || matches!(
            u,
            0x00AD
                | 0x0600..=0x0605
                | 0x061C
                | 0x06DD
                | 0x070F
                | 0x0890..=0x0891
                | 0x08E2
                | 0x180E
                | 0x200B..=0x200F
                | 0x202A..=0x202E
                | 0x2060..=0x2064
                | 0x2066..=0x206F
                | 0xFEFF
                | 0xFFF9..=0xFFFB
                | 0x110BD
                | 0x110CD
                | 0x13430..=0x1343F
                | 0x1BCA0..=0x1BCA3
                | 0x1D173..=0x1D17A
                | 0xE0001
                | 0xE0020..=0xE007F
                | 0x2028
                | 0x2029
        )
}

/// JavaScript's `String.prototype.trim` set: WhiteSpace and LineTerminator.
fn is_js_space(c: char) -> bool {
    matches!(
        c as u32,
        0x09..=0x0D | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF
    )
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

fn label_str(s: &str, max: usize, allow_empty: bool) -> bool {
    let n = units(s);
    n <= max && (allow_empty || n > 0) && !s.chars().any(is_label_control)
}

fn label(v: Option<&Value>, max: usize) -> bool {
    string(v).is_some_and(|s| label_str(s, max, false))
}

fn label_or_empty(v: Option<&Value>, max: usize) -> bool {
    string(v).is_some_and(|s| label_str(s, max, true))
}

fn text_str(s: &str, max: usize, allow_empty: bool) -> bool {
    let n = units(s);
    n <= max
        && (allow_empty || n > 0)
        && !s
            .chars()
            .any(|c| !matches!(c, '\t' | '\n' | '\r') && is_label_control(c))
}

fn text(v: Option<&Value>, max: usize) -> bool {
    string(v).is_some_and(|s| text_str(s, max, false))
}

fn prose(v: Option<&Value>, max: usize) -> bool {
    string(v).is_some_and(|s| text_str(s, max, false) && !js_trim(s).is_empty())
}

fn all_chars(s: &str, ok: impl Fn(char) -> bool) -> bool {
    s.chars().all(ok)
}

fn alnum(c: char) -> bool {
    c.is_ascii_alphanumeric()
}

/// `^[A-Za-z0-9_-]{1,64}$`
fn obs_id(v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| {
        (1..=64).contains(&s.len()) && all_chars(s, |c| alnum(c) || c == '_' || c == '-')
    })
}

/// `^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$`
fn bundle_id(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 255
        && b[0].is_ascii_alphanumeric()
        && all_chars(s, |c| alnum(c) || c == '.' || c == '-')
}

/// `^[a-z][a-z0-9_]{0,39}$`
fn reason(v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| {
        let b = s.as_bytes();
        !b.is_empty()
            && b.len() <= 40
            && b[0].is_ascii_lowercase()
            && all_chars(s, |c| {
                c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_'
            })
    })
}

/// `^[A-Za-z0-9+/]+={0,2}$`
fn base64(s: &str) -> bool {
    let body = s.trim_end_matches('=');
    let pad = s.len() - body.len();
    !body.is_empty() && pad <= 2 && all_chars(body, |c| alnum(c) || c == '+' || c == '/')
}

/// `^[a-z0-9][a-z0-9-]{0,39}$`
fn speech_backend(v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| {
        let b = s.as_bytes();
        !b.is_empty()
            && b.len() <= 40
            && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
            && all_chars(s, |c| {
                c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'
            })
    })
}

/// `^\/[^\0-\x1f\x7f]+$`, at most 1024 units.
fn mac_model_folder(v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| {
        units(s) <= 1024
            && s.len() >= 2
            && s.starts_with('/')
            && !s.chars().any(|c| (c as u32) < 0x20 || c == '\x7f')
    })
}

/// A drive path, no control characters, no `.` or `..` part.
fn windows_model_folder(v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| {
        units(s) <= 1024
            && drive_prefix(s)
            && s.len() > 3
            && !s.chars().any(|c| (c as u32) < 0x20 || c == '\x7f')
            && !s.ends_with('\\')
            && s[3..]
                .split('\\')
                .all(|p| !p.is_empty() && p != "." && p != "..")
    })
}

/// `^[A-Za-z]:\`
fn drive_prefix(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\'
}

/// `^[A-Za-z0-9._-]{1,64}$`
fn label_token(v: &Value) -> bool {
    matches!(v, Value::String(s) if (1..=64).contains(&s.len())
        && all_chars(s, |c| alnum(c) || c == '.' || c == '_' || c == '-'))
}

fn label_tokens(v: Option<&Value>, min: usize, max: usize) -> bool {
    array(v).is_some_and(|a| a.len() >= min && a.len() <= max && a.iter().all(label_token))
}

fn is_canonical_key(key: &str) -> bool {
    if MODIFIER_KEYS.contains(&key) || NAMED_KEYS.contains(&key) {
        return true;
    }
    let mut units = key.encode_utf16();
    match (units.next(), units.next()) {
        (Some(u), None) if (0x21..=0x7e).contains(&u) => key == key.to_lowercase(),
        _ => false,
    }
}

fn key_list(v: Option<&Value>, max: usize) -> bool {
    array(v).is_some_and(|a| {
        !a.is_empty()
            && a.len() <= max
            && a.iter()
                .all(|k| matches!(k, Value::String(s) if is_canonical_key(s)))
    })
}

fn coord(v: Option<&Value>) -> bool {
    int(v, 0.0, MAX_COORD)
}

fn element_n(v: Option<&Value>) -> bool {
    int(v, 1.0, MAX_ELEMENTS)
}

fn point(v: Option<&Value>) -> bool {
    record(v).is_some_and(|p| {
        keys(p, &["x", "y"], &[])
            && int(p.get("x"), -100_000.0, 100_000.0)
            && int(p.get("y"), -100_000.0, 100_000.0)
    })
}

fn frame_point(v: &Value) -> bool {
    match v {
        Value::Object(p) => keys(p, &["x", "y"], &[]) && coord(p.get("x")) && coord(p.get("y")),
        _ => false,
    }
}

fn xy(v: &Value) -> (f64, f64) {
    (
        number(v.get("x")).unwrap_or(0.0),
        number(v.get("y")).unwrap_or(0.0),
    )
}

fn recipient_list(v: Option<&Value>) -> bool {
    array(v).is_some_and(|a| {
        a.len() <= MAX_RECIPIENTS
            && a.iter().all(|x| label(Some(x), 100))
            && (0..a.len()).all(|i| (i + 1..a.len()).all(|j| a[i] != a[j]))
    })
}

/// `^(?:[A-Za-z0-9]+\+)+[A-Za-z0-9]+$`
fn shortcut(s: &str) -> bool {
    let parts: Vec<&str> = s.split('+').collect();
    parts.len() >= 2 && parts.iter().all(|p| !p.is_empty() && all_chars(p, alnum))
}

/// `^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$`, a label of at most 255 units.
fn is_launch_bundle(v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| {
        label_str(s, 255, false) && {
            let parts: Vec<&str> = s.split('.').collect();
            parts.len() >= 2
                && parts
                    .iter()
                    .all(|p| !p.is_empty() && all_chars(p, |c| alnum(c) || c == '-'))
        }
    })
}

fn input_card(v: Option<&Value>) -> bool {
    record(v).is_some_and(|c| {
        keys(c, &["x", "y", "w", "h"], &[])
            && int(c.get("x"), -100_000.0, 100_000.0)
            && int(c.get("y"), -100_000.0, 100_000.0)
            && int(c.get("w"), 1.0, 100_000.0)
            && int(c.get("h"), 1.0, 100_000.0)
    })
}

fn text_font(v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| label_str(s, TEXT_FONT_MAX, false) && js_trim(s) == s)
}

fn voice_sample(v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| units(s) <= SAMPLE_LIMIT && s.len() % 4 == 0 && base64(s))
}

/// `^[\x21-\x7e]{1,512}$`
fn speech_secret(s: &str) -> bool {
    (1..=512).contains(&s.len()) && s.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

/// `^[a-z0-9][a-z0-9.-]{0,63}$`
fn speech_model(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && all_chars(s, |c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-'
        })
}

// ---------------------------------------------------------------------------------------------
// Paths and apps

const FOLDER_PACKAGE_EXTENSIONS: &[&str] = &[
    "app",
    "bundle",
    "framework",
    "plugin",
    "kext",
    "appex",
    "xpc",
    "pkg",
    "mpkg",
    "photoslibrary",
    "musiclibrary",
    "xcarchive",
    "lproj",
];
const FOLDER_SKIPPED: &[&str] = &[
    "node_modules",
    "library",
    "caches",
    "deriveddata",
    "pods",
    ".trash",
];
const MAC_FOLDER_ROOTS: &[&str] = &[
    "system", "private", "dev", "bin", "sbin", "usr", "etc", "var", "tmp", "cores", "opt",
    "library",
];
const WINDOWS_FOLDER_ROOTS: &[&str] = &[
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "$recycle.bin",
    "system volume information",
    "recovery",
    "perflogs",
    "config.msi",
];
const FILE_EXTENSIONS: &[&str] = &[
    "py", "ts", "tsx", "js", "jsx", "mjs", "cjs", "go", "rs", "cs", "java", "kt", "swift", "rb",
    "php", "c", "cpp", "h", "json", "toml", "md", "yaml", "yml", "html", "htm", "css", "scss",
    "vue", "svelte",
];

/// `\.(?:app|bundle|...)$`, ignoring case.
fn folder_package(part: &str) -> bool {
    part.rsplit_once('.').is_some_and(|(_, ext)| {
        FOLDER_PACKAGE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
    })
}

pub fn is_folder_path(path: &str, platform: Platform) -> bool {
    if platform == Platform::Windows {
        return is_windows_folder_path(path);
    }
    let n = units(path);
    if !(2..=MAX_FOLDER_PATH).contains(&n) || !path.starts_with('/') || path.ends_with('/') {
        return false;
    }
    if path.chars().any(is_label_control) {
        return false;
    }
    let first = path[1..]
        .split('/')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if MAC_FOLDER_ROOTS.contains(&first.as_str()) {
        return false;
    }
    path[1..].split('/').all(|part| {
        !part.is_empty()
            && part != "."
            && part != ".."
            && !part.starts_with('.')
            && !folder_package(part)
            && !FOLDER_SKIPPED.contains(&part.to_lowercase().as_str())
    })
}

/// One part of a Windows path: a real name, no wildcard, separator or device name.
fn windows_path_part(part: &str) -> bool {
    if part.is_empty() || part == "." || part == ".." || part.ends_with(' ') || part.ends_with('.')
    {
        return false;
    }
    if part
        .chars()
        .any(|c| matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
    {
        return false;
    }
    let lower = part.to_ascii_lowercase();
    let stem = lower.split('.').next().unwrap_or("");
    let reserved = matches!(stem, "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.as_bytes()[3].is_ascii_digit());
    !reserved
}

fn windows_root(path: &str) -> Option<String> {
    Some(path[3..].split('\\').next()?.to_ascii_lowercase())
}

pub fn is_windows_folder_path(path: &str) -> bool {
    if units(path) > MAX_FOLDER_PATH
        || !drive_prefix(path)
        || path.len() < 4
        || path.as_bytes()[3] == b'\\'
        || path.ends_with('\\')
        || path.chars().any(is_label_control)
    {
        return false;
    }
    if windows_root(path).is_some_and(|root| WINDOWS_FOLDER_ROOTS.contains(&root.as_str())) {
        return false;
    }
    path[3..].split('\\').all(|part| {
        windows_path_part(part)
            && !part.starts_with('.')
            && !folder_package(part)
            && !FOLDER_SKIPPED.contains(&part.to_lowercase().as_str())
            && part.to_lowercase() != "appdata"
    })
}

fn file_extension(name: &str) -> Option<String> {
    let dot = name.rfind('.')?;
    if dot == 0 || dot == name.len() - 1 {
        return None;
    }
    Some(name[dot + 1..].to_lowercase())
}

pub fn is_file_path(path: &str, platform: Platform) -> bool {
    if !is_folder_path(path, platform) {
        return false;
    }
    let separator = if platform == Platform::Windows {
        '\\'
    } else {
        '/'
    };
    let name = &path[path.rfind(separator).map_or(0, |i| i + 1)..];
    file_extension(name).is_some_and(|ext| FILE_EXTENSIONS.contains(&ext.as_str()))
}

/// The app id of a Windows executable: its file name in lower case, `-` for any character
/// outside `[a-z0-9.-]`. `None` when that is not an id.
pub fn windows_app_id(file_name: &str) -> Option<String> {
    // Per UTF-16 unit, as the desktop's `replace` reads it: a character outside the BMP is `--`.
    let id: String = file_name
        .to_lowercase()
        .encode_utf16()
        .map(|u| match char::from_u32(u32::from(u)) {
            Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-' => c,
            _ => '-',
        })
        .collect();
    is_windows_app_id(&id).then_some(id)
}

pub fn is_windows_app_id(s: &str) -> bool {
    s.len() <= 255
        && s.len() > 4
        && s.ends_with(".exe")
        && s.as_bytes()[0].is_ascii_lowercase() | s.as_bytes()[0].is_ascii_digit()
        && all_chars(s, |c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-'
        })
}

pub fn is_denied_windows_app(id: &str) -> bool {
    let id = id.to_lowercase();
    WINDOWS_DENIED_APP_IDS.contains(&id.as_str()) || WINDOWS_PERSI_APP_IDS.contains(&id.as_str())
}

pub fn is_windows_terminal_app(id: &str) -> bool {
    WINDOWS_TERMINAL_APP_IDS.contains(&id.to_lowercase().as_str())
}

fn is_denied_mac_app(id: &str) -> bool {
    let id = id.to_lowercase();
    MAC_DENIED_BUNDLE_IDS.contains(&id.as_str())
        || MAC_PERSI_PREFIXES
            .iter()
            .any(|p| id == *p || id.starts_with(&format!("{p}.")))
}

/// `isLiveAgentShare`: the whole screen, or one app in the form of the platform.
pub fn is_share(v: Option<&Value>, platform: Platform) -> bool {
    let Some(s) = record(v) else { return false };
    if string(s.get("kind")) == Some("screen") {
        return keys(s, &["kind"], &[]);
    }
    if string(s.get("kind")) != Some("app")
        || !keys(s, &["kind", "name", "bundleId", "path"], &[])
        || !label(s.get("name"), 200)
        || !label(s.get("bundleId"), 255)
        || !label(s.get("path"), 1024)
    {
        return false;
    }
    let id = string(s.get("bundleId")).unwrap_or("");
    let path = string(s.get("path")).unwrap_or("");
    if path.len() > 1024 {
        return false;
    }
    match platform {
        Platform::MacOS => {
            let parts: Vec<&str> = id.split('.').collect();
            parts.len() >= 2
                && parts.iter().all(|p| {
                    !p.is_empty()
                        && p.as_bytes()[0].is_ascii_alphanumeric()
                        && all_chars(p, |c| alnum(c) || c == '-')
                })
                && !is_denied_mac_app(id)
                && path.starts_with('/')
                && path.ends_with(".app")
                && !path.contains("/./")
                && !path.contains("/../")
                && !path.contains("//")
                && !path.contains("/AppTranslocation/")
        }
        Platform::Windows => {
            if !is_windows_app_id(id)
                || is_denied_windows_app(id)
                || !drive_prefix(path)
                || path.len() < 4
                || path.as_bytes()[3] == b'\\'
                || !path.to_ascii_lowercase().ends_with(".exe")
                || windows_root(path).as_deref() == Some("windows")
            {
                return false;
            }
            let parts: Vec<&str> = path[3..].split('\\').collect();
            parts.iter().all(|p| windows_path_part(p))
                && windows_app_id(parts[parts.len() - 1]).as_deref() == Some(id)
        }
    }
}

/// `chordLeavesSharedApp`: whether a chord leaves the one shared app or reaches the shell.
pub fn chord_leaves_shared_app(keys: &[&str], platform: Platform) -> bool {
    let has = |k: &str| keys.contains(&k);
    let any = |list: &[&str]| list.iter().any(|k| has(k));
    match platform {
        Platform::Windows => {
            has("cmd")
                || has("fn")
                || (has("alt") && any(&["tab", "escape", "f4", "space"]))
                || (has("ctrl") && has("escape"))
                || (has("ctrl") && has("alt") && any(&["delete", "tab"]))
                || (has("ctrl") && has("v"))
        }
        Platform::MacOS => {
            has("fn")
                || has("f11")
                || (has("ctrl")
                    && any(&[
                        "space", "up", "down", "left", "right", "f2", "f3", "f4", "f8",
                    ]))
                || (has("ctrl") && any(&["1", "2", "3", "4", "5", "6", "7", "8", "9"]))
                || (has("cmd") && any(&["v", "space", "tab", "h", "q", "f3", "f5"]))
                || (has("cmd") && has("alt") && (has("escape") || has("d")))
                || (has("cmd") && has("shift") && any(&["3", "4", "5", "6"]))
                || (has("cmd") && any(&["#", "$", "%", "^"]))
        }
    }
}

/// `isVisitUrl`: `https` to a public dotted host, at most 200 characters, no user, port, query or
/// fragment, and the host written plainly.
fn is_visit_url(s: &str) -> bool {
    if s.is_empty()
        || units(s) > MAX_VISIT_URL
        || !s.bytes().all(|b| (0x21..=0x7e).contains(&b))
        || s.contains('\\')
    {
        return false;
    }
    if s.len() < 8 || !s[..8].eq_ignore_ascii_case("https://") {
        return false;
    }
    let rest = &s[8..];
    let (host, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    if host.is_empty() || host.contains(['?', '#', '@', ':']) || path.contains(['?', '#']) {
        return false;
    }
    let host = host.to_ascii_lowercase();
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 {
        return false;
    }
    let dns = |l: &str, first_letter: bool| {
        let b = l.as_bytes();
        !b.is_empty()
            && b.len() <= 63
            && (if first_letter {
                b[0].is_ascii_lowercase()
            } else {
                b[0].is_ascii_lowercase() || b[0].is_ascii_digit()
            })
            && (b[b.len() - 1].is_ascii_lowercase() || b[b.len() - 1].is_ascii_digit())
            && all_chars(l, |c| {
                c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'
            })
            && (!first_letter || b.len() >= 2)
    };
    let (last, init) = labels.split_last().expect("two labels");
    if !init.iter().all(|l| dns(l, false)) || !dns(last, true) {
        return false;
    }
    !host.ends_with(".local")
        && !host.ends_with(".internal")
        && host != "localhost"
        && !host.ends_with(".localhost")
        && !["metadata.google.internal", "metadata", "instance-data"].contains(&host.as_str())
}

// ---------------------------------------------------------------------------------------------
// Gestures: strokes.ts and windowSlots.ts

const STEP_MS: f64 = 1000.0 / GESTURE_HZ;

fn round1(v: f64) -> f64 {
    js_round(v * 10.0) / 10.0
}

/// `Math.round`: halves go up.
fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

fn dist(a: (f64, f64), b: (f64, f64)) -> f64 {
    (b.0 - a.0).hypot(b.1 - a.1)
}

fn stroke_length(stroke: &[(f64, f64)]) -> f64 {
    stroke.windows(2).map(|w| dist(w[0], w[1])).sum()
}

fn stroke_extent(stroke: &[(f64, f64)]) -> f64 {
    if stroke.is_empty() {
        return 0.0;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    );
    for &(x, y) in stroke {
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
    }
    (x1 - x0).max(y1 - y0)
}

fn timed_path(poly: &[(f64, f64)], speed: f64, ease_ms: f64) -> Vec<(f64, f64)> {
    let full = speed / GESTURE_HZ;
    let length = stroke_length(poly);
    let ramp = 1f64.max(js_round(ease_ms / STEP_MS));
    let mut lengths = Vec::new();
    let mut done = 0.0;
    for k in 0..100_000 {
        let up = 1f64.min((k as f64 + 1.0) / ramp);
        let left = length - done;
        let down = 1f64.min((left / full).ceil() / ramp);
        let step = left.min(full * 0.25f64.max(up.min(down)));
        if step <= 1e-6 {
            break;
        }
        lengths.push(step);
        done += step;
    }
    let mut out = Vec::with_capacity(lengths.len());
    let mut segment = 1;
    let mut pos = poly[0];
    for step in lengths {
        let mut need = step;
        while segment < poly.len() {
            let b = poly[segment];
            let d = dist(pos, b);
            if d >= need {
                pos = (
                    pos.0 + (b.0 - pos.0) * need / d,
                    pos.1 + (b.1 - pos.1) * need / d,
                );
                break;
            }
            need -= d;
            pos = b;
            segment += 1;
        }
        out.push((round1(pos.0), round1(pos.1)));
    }
    out
}

fn draw_ms(strokes: &[Vec<(f64, f64)>], speed: f64) -> f64 {
    let pace = speed.clamp(MIN_DRAW_SPEED, MAX_DRAW_SPEED);
    let mut t = 0.0;
    let mut pen: Option<(f64, f64)> = None;
    for stroke in strokes {
        let Some(&first) = stroke.first() else {
            continue;
        };
        let mut last = first;
        if let Some(p) = pen {
            t += STEP_MS * timed_path(&[p, first], TRAVEL_SPEED, 0.0).len() as f64;
        }
        t += STROKE_DOWN_MS;
        let path = timed_path(stroke, pace, GESTURE_EASE_MS);
        t += STEP_MS * path.len() as f64;
        if let Some(&end) = path.last() {
            last = end;
        }
        t += STROKE_UP_MS;
        pen = Some(last);
    }
    (t - 1e-9).ceil()
}

fn drag_ms(a: (f64, f64), b: (f64, f64), via: &[(f64, f64)], hold_ms: f64, ms: Option<f64>) -> f64 {
    let mut t = STROKE_DOWN_MS + hold_ms.clamp(0.0, MAX_DRAG_HOLD_MS);
    let next = via.first().copied().unwrap_or(b);
    let d = match dist(a, next) {
        0.0 => 1.0,
        d => d,
    };
    let nudge = (
        round1(a.0 + (next.0 - a.0) / d * DRAG_NUDGE_PX),
        round1(a.1 + (next.1 - a.1) / d * DRAG_NUDGE_PX),
    );
    let mut path = vec![nudge];
    path.extend_from_slice(via);
    path.push(b);
    let length = stroke_length(&path);
    let speed = match ms {
        None => DRAG_SPEED,
        Some(ms) => (length / (ms / 1000.0)).clamp(MIN_DRAW_SPEED, MAX_DRAW_SPEED),
    };
    t += STEP_MS * timed_path(&path, speed, GESTURE_EASE_MS).len() as f64;
    let still = 2f64.max(js_round(DRAG_END_MS / STEP_MS));
    t += STEP_MS * still;
    (t - 1e-9).ceil()
}

/// `gestureMs`: the planned time of a `drag` or `draw` command, `None` for another verb.
pub fn gesture_ms(command: &Value) -> Option<f64> {
    let c = command.as_object()?;
    let n = |k: &str| number(c.get(k));
    match string(c.get("verb"))? {
        "drag" => {
            let via: Vec<(f64, f64)> = array(c.get("via"))?.iter().map(xy).collect();
            Some(drag_ms(
                (n("x1")?, n("y1")?),
                (n("x2")?, n("y2")?),
                &via,
                n("holdMs")?,
                n("ms"),
            ))
        }
        "draw" => {
            let strokes: Vec<Vec<(f64, f64)>> = array(c.get("strokes"))?
                .iter()
                .map(|s| s.as_array().map(|p| p.iter().map(xy).collect()))
                .collect::<Option<_>>()?;
            Some(draw_ms(&strokes, n("speed")?))
        }
        _ => None,
    }
}

fn stroke_points(v: &Value) -> Option<Vec<(f64, f64)>> {
    match v {
        Value::Array(points) if points.iter().all(frame_point) => {
            Some(points.iter().map(xy).collect())
        }
        _ => None,
    }
}

fn stroke_list(v: Option<&Value>, max_strokes: usize) -> Option<Vec<Vec<(f64, f64)>>> {
    let list = array(v)?;
    if list.is_empty() || list.len() > max_strokes {
        return None;
    }
    let mut points = 0;
    let mut out = Vec::new();
    for stroke in list {
        let s = stroke_points(stroke)?;
        points += s.len();
        if points > MAX_STROKE_POINTS {
            return None;
        }
        out.push(s);
    }
    Some(out)
}

fn check_strokes(strokes: &[Vec<(f64, f64)>]) -> bool {
    !strokes.is_empty()
        && strokes.len() <= MAX_STROKES
        && strokes.iter().all(|s| {
            s.len() >= 2 && stroke_length(s) >= MIN_STROKE_PX && stroke_extent(s) >= MIN_STROKE_PX
        })
        && strokes.iter().map(Vec::len).sum::<usize>() <= MAX_STROKE_POINTS
}

fn read_drag(c: &Rec) -> bool {
    if !keys(
        c,
        &[
            "verb", "x1", "y1", "x2", "y2", "via", "button", "holdMs", "ms", "mods",
        ],
        &["expect"],
    ) || !coord(c.get("x1"))
        || !coord(c.get("y1"))
        || !coord(c.get("x2"))
        || !coord(c.get("y2"))
    {
        return false;
    }
    let a = (
        number(c.get("x1")).unwrap_or(0.0),
        number(c.get("y1")).unwrap_or(0.0),
    );
    let b = (
        number(c.get("x2")).unwrap_or(0.0),
        number(c.get("y2")).unwrap_or(0.0),
    );
    if a == b {
        return false;
    }
    let Some(via) = array(c.get("via")) else {
        return false;
    };
    if via.len() > MAX_DRAG_VIA || !via.iter().all(frame_point) {
        return false;
    }
    let ms = c.get("ms");
    let mods = array(c.get("mods"));
    let ok = one_of(BUTTONS, c.get("button"))
        && int(c.get("holdMs"), 0.0, MAX_DRAG_HOLD_MS)
        && (is_null(ms) || int(ms, MIN_DRAG_MS, MAX_DRAG_MS))
        && mods.is_some_and(|m| {
            m.iter().all(|x| one_of(DRAG_MODIFIERS, Some(x)))
                && (0..m.len()).all(|i| (i + 1..m.len()).all(|j| m[i] != m[j]))
        })
        && optional(c.get("expect"), |e| {
            record(e).is_some_and(|e| {
                keys(e, &["bundleId", "role", "name"], &[])
                    && label(e.get("bundleId"), 255)
                    && bundle_id(string(e.get("bundleId")).unwrap_or(""))
                    && label(e.get("role"), MAX_ROLE)
                    && label_or_empty(e.get("name"), MAX_ELEMENT_NAME)
            })
        });
    if !ok {
        return false;
    }
    let via: Vec<(f64, f64)> = via.iter().map(xy).collect();
    drag_ms(
        a,
        b,
        &via,
        number(c.get("holdMs")).unwrap_or(0.0),
        number(ms),
    ) <= MAX_GESTURE_MS
}

fn read_draw(c: &Rec) -> bool {
    if !keys(c, &["verb", "strokes", "speed", "source"], &["chars"]) {
        return false;
    }
    let Some(strokes) = stroke_list(c.get("strokes"), MAX_STROKES) else {
        return false;
    };
    let source_ok = match string(c.get("source")) {
        Some("handwrite") => int(c.get("chars"), 1.0, MAX_HANDWRITE_TEXT),
        Some("path") => c.get("chars").is_none(),
        _ => false,
    };
    source_ok
        && int(c.get("speed"), MIN_DRAW_SPEED, MAX_DRAW_SPEED)
        && check_strokes(&strokes)
        && draw_ms(&strokes, number(c.get("speed")).unwrap_or(0.0)) <= MAX_GESTURE_MS
}

fn slot_fractions(slot: &Value) -> Option<[f64; 4]> {
    match slot {
        Value::String(s) if s == "same" => None,
        Value::String(s) => WINDOW_SLOTS.iter().find(|(n, _)| n == s).map(|(_, f)| *f),
        Value::Object(o) => {
            Some(["x", "y", "w", "h"].map(|k| number(o.get(k)).unwrap_or(0.0) / 100.0))
        }
        _ => None,
    }
}

fn read_slot(v: Option<&Value>) -> bool {
    match v {
        Some(Value::String(s)) => s == "same" || WINDOW_SLOTS.iter().any(|(n, _)| n == s),
        Some(Value::Object(o)) => {
            let whole = |k: &str| int(o.get(k), 0.0, 100.0);
            let n = |k: &str| number(o.get(k)).unwrap_or(0.0);
            keys(o, &["x", "y", "w", "h"], &[])
                && ["x", "y", "w", "h"].iter().all(|k| whole(k))
                && n("w") >= MIN_PLACE_PERCENT
                && n("h") >= MIN_PLACE_PERCENT
                && n("x") + n("w") <= 100.0
                && n("y") + n("h") <= 100.0
        }
        _ => false,
    }
}

fn read_place_display(v: Option<&Value>) -> bool {
    one_of(&["same", "main", "other"], v) || int(v, 1.0, 16.0)
}

fn read_place(c: &Rec) -> bool {
    if !keys(c, &["verb", "targets"], &[]) {
        return false;
    }
    let Some(targets) = array(c.get("targets")) else {
        return false;
    };
    if targets.is_empty() || targets.len() > MAX_PLACE {
        return false;
    }
    let each = targets.iter().all(|t| {
        record(Some(t)).is_some_and(|t| {
            keys(t, &["bundleId", "title", "slot", "display"], &[])
                && label(t.get("bundleId"), 255)
                && bundle_id(string(t.get("bundleId")).unwrap_or(""))
                && (is_null(t.get("title")) || label(t.get("title"), MAX_OPEN_NAME))
                && read_slot(t.get("slot"))
                && read_place_display(t.get("display"))
        })
    });
    if !each {
        return false;
    }
    // checkPlacement
    let mut seen: Vec<(String, Option<String>)> = Vec::new();
    for t in targets {
        if t.get("slot") == Some(&Value::from("same"))
            && t.get("display") == Some(&Value::from("same"))
        {
            return false;
        }
        let app = string(t.get("bundleId")).unwrap_or("").to_lowercase();
        let title = string(t.get("title")).map(|s| js_trim(s).to_lowercase());
        if seen
            .iter()
            .any(|(a, other)| *a == app && (other.is_none() || title.is_none() || *other == title))
        {
            return false;
        }
        seen.push((app, title));
    }
    for i in 0..targets.len() {
        for j in i + 1..targets.len() {
            let (a, b) = (&targets[i], &targets[j]);
            if !same_display(a.get("display"), b.get("display")) {
                continue;
            }
            let (Some(fa), Some(fb)) = (slot_fractions(&a["slot"]), slot_fractions(&b["slot"]))
            else {
                continue;
            };
            let e = 1e-9;
            if fa[0] < fb[0] + fb[2] - e
                && fb[0] < fa[0] + fa[2] - e
                && fa[1] < fb[1] + fb[3] - e
                && fb[1] < fa[1] + fa[3] - e
            {
                return false;
            }
        }
    }
    true
}

fn same_display(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (Some(Value::Number(x)), Some(Value::Number(y))) => x.as_f64() == y.as_f64(),
        (x, y) => x == y,
    }
}

// ---------------------------------------------------------------------------------------------
// Commands and ink

/// `readAgentCommand`: one command on the wire. `platform` picks the path form.
pub fn read_command(v: Option<&Value>, platform: Platform) -> bool {
    let Some(c) = record(v) else { return false };
    let Some(verb) = string(c.get("verb")) else {
        return false;
    };
    let app_id =
        |x: Option<&Value>| is_null(x) || (label(x, 255) && bundle_id(string(x).unwrap_or("")));
    match verb {
        "move" => keys(c, &["verb", "x", "y"], &[]) && coord(c.get("x")) && coord(c.get("y")),
        "click" => {
            keys(c, &["verb", "x", "y", "button", "count"], &[])
                && coord(c.get("x"))
                && coord(c.get("y"))
                && one_of(BUTTONS, c.get("button"))
                && int(c.get("count"), 1.0, 3.0)
        }
        "scroll" => {
            keys(c, &["verb", "x", "y", "dx", "dy"], &[])
                && coord(c.get("x"))
                && coord(c.get("y"))
                && int(c.get("dx"), -MAX_SCROLL_PX, MAX_SCROLL_PX)
                && int(c.get("dy"), -MAX_SCROLL_PX, MAX_SCROLL_PX)
        }
        "type" => keys(c, &["verb", "text"], &[]) && text(c.get("text"), MAX_TYPE_TEXT),
        "press" => {
            keys(c, &["verb", "keys"], &["then"])
                && key_list(c.get("keys"), 5)
                && optional(c.get("then"), |t| {
                    record(t).is_some_and(|t| {
                        keys(t, &["keys", "pending"], &["within"])
                            && key_list(t.get("keys"), 3)
                            && label(t.get("pending"), MAX_CHORD_PENDING)
                            && optional(t.get("within"), |x| x.is_some_and(label_token))
                    })
                })
        }
        "wait" => keys(c, &["verb", "ms"], &[]) && int(c.get("ms"), 0.0, MAX_WAIT_MS),
        "arrange" => {
            keys(c, &["verb", "layout", "apps"], &[])
                && array(c.get("apps")).is_some_and(|apps| {
                    if string(c.get("layout")) == Some("pair") {
                        apps.len() == 2 && apps.iter().all(|a| label(Some(a), MAX_OPEN_NAME))
                    } else {
                        one_of(&["left", "right", "fill"], c.get("layout")) && apps.is_empty()
                    }
                })
        }
        "window" => keys(c, &["verb", "action"], &[]) && one_of(WINDOW_ACTIONS, c.get("action")),
        "open" => keys(c, &["verb", "name"], &[]) && label(c.get("name"), MAX_OPEN_NAME),
        "openFolder" => {
            keys(c, &["verb", "path", "app"], &[])
                && string(c.get("path")).is_some_and(|p| is_folder_path(p, platform))
                && app_id(c.get("app"))
        }
        "openFile" => {
            keys(c, &["verb", "path", "app"], &[])
                && string(c.get("path")).is_some_and(|p| is_file_path(p, platform))
                && app_id(c.get("app"))
        }
        "visit" => {
            keys(c, &["verb", "url", "app"], &[])
                && string(c.get("url")).is_some_and(is_visit_url)
                && (is_null(c.get("app")) || label(c.get("app"), MAX_OPEN_NAME))
        }
        "pressElement" | "focusElement" => keys(c, &["verb", "n"], &[]) && element_n(c.get("n")),
        "typeElement" => {
            keys(c, &["verb", "n", "text"], &[])
                && element_n(c.get("n"))
                && text(c.get("text"), MAX_TYPE_TEXT)
        }
        "drag" => read_drag(c),
        "draw" => read_draw(c),
        "place" => read_place(c),
        _ => false,
    }
}

fn ink_text(v: Option<&Value>) -> bool {
    string(v).is_some_and(|s| {
        text_str(s, MAX_INK_TEXT, false)
            && !js_trim(s).is_empty()
            && !s.contains(['\t', '\r'])
            && s.split('\n').count() <= MAX_INK_TEXT_LINES
    })
}

fn read_ink(v: &Rec, extra: &[&'static str]) -> bool {
    let Some(g) = record(v.get("geometry")) else {
        return false;
    };
    let with = |more: &[&'static str]| -> Vec<&'static str> {
        extra.iter().chain(more).copied().collect()
    };
    let gn = |k: &str| number(g.get(k)).unwrap_or(0.0);
    let colour = |x: Option<&Value>| one_of(INK_COLOURS, x);
    match string(v.get("shape")) {
        Some("point") => {
            keys(
                v,
                &with(&["shape", "geometry"]),
                &["label", "target", "colour"],
            ) && optional(v.get("target"), element_n)
                && keys(g, &["x", "y"], &[])
                && coord(g.get("x"))
                && coord(g.get("y"))
                && optional(v.get("label"), |x| label(x, MAX_INK_LABEL))
                && optional(v.get("colour"), colour)
        }
        Some("highlight") => {
            keys(v, &with(&["shape", "geometry"]), &["label", "colour"])
                && optional(v.get("colour"), colour)
                && keys(g, &["x", "y", "w", "h"], &[])
                && coord(g.get("x"))
                && coord(g.get("y"))
                && int(g.get("w"), 1.0, MAX_FRAME_EDGE)
                && int(g.get("h"), 1.0, MAX_FRAME_EDGE)
                && gn("x") + gn("w") <= MAX_FRAME_EDGE
                && gn("y") + gn("h") <= MAX_FRAME_EDGE
                && optional(v.get("label"), |x| label(x, MAX_INK_LABEL))
        }
        Some("circle") => {
            keys(v, &with(&["shape", "geometry"]), &["colour"])
                && optional(v.get("colour"), colour)
                && keys(g, &["x", "y", "r"], &[])
                && coord(g.get("x"))
                && coord(g.get("y"))
                && int(g.get("r"), 1.0, MAX_INK_RADIUS)
                && gn("x") - gn("r") >= 0.0
                && gn("y") - gn("r") >= 0.0
                && gn("x") + gn("r") <= MAX_COORD
                && gn("y") + gn("r") <= MAX_COORD
        }
        Some("arrow") => {
            keys(v, &with(&["shape", "geometry"]), &["colour"])
                && optional(v.get("colour"), colour)
                && keys(g, &["x1", "y1", "x2", "y2"], &[])
                && ["x1", "y1", "x2", "y2"].iter().all(|k| coord(g.get(*k)))
                && (gn("x1") != gn("x2") || gn("y1") != gn("y2"))
        }
        Some("text") => {
            keys(
                v,
                &with(&["shape", "geometry", "text", "colour", "hand", "stay"]),
                &["strokes"],
            ) && keys(g, &["x", "y", "size"], &[])
                && coord(g.get("x"))
                && coord(g.get("y"))
                && int(g.get("size"), MIN_INK_TEXT_SIZE, MAX_INK_TEXT_SIZE)
                && ink_text(v.get("text"))
                && colour(v.get("colour"))
                && boolean(v.get("hand"))
                && boolean(v.get("stay"))
                && if is_true(v.get("hand")) {
                    stroke_list(v.get("strokes"), MAX_STROKES * 4).is_some()
                } else {
                    v.get("strokes").is_none()
                }
        }
        Some("path") => {
            keys(
                v,
                &with(&["shape", "geometry", "colour", "width", "stay"]),
                &[],
            ) && keys(g, &["strokes"], &[])
                && stroke_list(g.get("strokes"), MAX_STROKES).is_some()
                && colour(v.get("colour"))
                && int(v.get("width"), 1.0, MAX_INK_WIDTH)
                && boolean(v.get("stay"))
        }
        Some("clear") => keys(v, &with(&["shape", "geometry"]), &[]) && keys(g, &[], &[]),
        _ => false,
    }
}

// ---------------------------------------------------------------------------------------------
// Requests

/// One request line, without its newline.
pub fn parse_request(line: &str, platform: Platform) -> Option<Request> {
    if !record_fits(line) {
        return None;
    }
    let Ok(Value::Object(v)) = serde_json::from_str::<Value>(line) else {
        return None;
    };
    read_request(&v, platform).then(|| Request {
        id: number(v.get("id")).unwrap_or(0.0) as i64,
        op: string(v.get("op")).unwrap_or("").to_owned(),
        value: v,
    })
}

/// The id and op of a line that failed its reader, so it can be answered `bad_request`.
pub fn readable_id_op(line: &str) -> Option<(i64, String)> {
    let Ok(Value::Object(v)) = serde_json::from_str::<Value>(line) else {
        return None;
    };
    let op = string(v.get("op")).filter(|op| OPS.contains(op) && *op != "state")?;
    int(v.get("id"), 1.0, MAX_ID)
        .then(|| (number(v.get("id")).unwrap_or(0.0) as i64, op.to_owned()))
}

pub fn read_request(v: &Rec, platform: Platform) -> bool {
    if !int(v.get("id"), 1.0, MAX_ID) {
        return false;
    }
    let g = |k: &str| v.get(k);
    match string(g("op")) {
        Some("hello") => {
            keys(
                v,
                &["id", "op", "version", "mode"],
                &["speechBackend", "speechModel"],
            ) && int(g("version"), 1.0, MAX_ID)
                && one_of(MODES, g("mode"))
                && optional(g("speechBackend"), speech_backend)
                && optional(g("speechModel"), |x| match platform {
                    Platform::Windows => windows_model_folder(x),
                    Platform::MacOS => mac_model_folder(x),
                })
        }
        Some("speechKey") => {
            keys(v, &["id", "op", "secret", "model"], &[])
                && string(g("secret")).is_some_and(speech_secret)
                && string(g("model")).is_some_and(speech_model)
        }
        Some("permissions") => {
            let action = string(g("action"));
            if !keys(v, &["id", "op", "action"], &["name", "sample", "inline"]) {
                return false;
            }
            if g("inline").is_some()
                && (action != Some("voiceCheck")
                    || (string(g("inline")) != Some("reply")
                        && (string(g("inline")) != Some("silent") || g("sample").is_some())))
            {
                return false;
            }
            if g("sample").is_some() && (action != Some("voiceCheck") || !voice_sample(g("sample")))
            {
                return false;
            }
            if !one_of(PERMISSION_ACTIONS, g("action")) {
                return false;
            }
            match action {
                Some("check") => g("name").is_none(),
                Some("voiceCheck") => string(g("name")) == Some("microphone"),
                _ => {
                    one_of(PERMISSION_NAMES, g("name"))
                        && (action != Some("reveal") || one_of(REVEAL_PERMISSIONS, g("name")))
                }
            }
        }
        Some("start") => {
            keys(
                v,
                &["id", "op", "mode", "speak", "recipients", "share"],
                &["talkShortcut"],
            ) && is_share(g("share"), platform)
                && optional(g("talkShortcut"), |x| {
                    string(x).is_some_and(|s| units(s) <= 64 && shortcut(s))
                })
                && one_of(MODES, g("mode"))
                && boolean(g("speak"))
                && recipient_list(g("recipients"))
                && array(g("recipients")).is_some_and(|a| !a.is_empty())
        }
        Some("observe") => {
            keys(v, &["id", "op", "elements"], &["yield", "document"])
                && (boolean(g("elements")) || string(g("elements")) == Some("focus"))
                && optional(g("yield"), |x| one_of(OBSERVE_YIELDS, x))
                && optional(g("document"), is_true)
        }
        Some("facts") => {
            keys(v, &["id", "op"], &["openBundle", "frontOnly"])
                && optional(g("openBundle"), is_launch_bundle)
                && (g("frontOnly").is_none()
                    || (is_true(g("frontOnly")) && g("openBundle").is_none()))
        }
        Some("listen") => {
            keys(v, &["id", "op", "on"], &["shortcut"])
                && boolean(g("on"))
                && (g("shortcut").is_none() || (is_true(g("on")) && is_true(g("shortcut"))))
        }
        Some("recordable") => keys(v, &["id", "op", "on"], &[]) && boolean(g("on")),
        Some("showInput") => {
            keys(v, &["id", "op", "hold"], &["card"])
                && boolean(g("hold"))
                && optional(g("card"), input_card)
        }
        Some("windowTargets") => keys(v, &["id", "op"], &[]),
        Some("selectWindow") => {
            keys(v, &["id", "op", "ticket", "target"], &[])
                && int(g("ticket"), 1.0, MAX_ID)
                && (int(g("target"), 1.0, 4_294_967_295.0)
                    || one_of(&["bigger", "smaller"], g("target")))
        }
        Some("textWindow") => {
            keys(v, &["id", "op", "visible", "font", "size", "reset"], &[])
                && boolean(g("visible"))
                && text_font(g("font"))
                && int(g("size"), 12.0, 160.0)
                && int(g("reset"), 0.0, MAX_ID)
        }
        Some("act") => {
            keys(
                v,
                &["id", "op", "obs", "command", "dryRun"],
                &["actId", "focusObs"],
            ) && obs_id(g("obs"))
                && read_command(g("command"), platform)
                && boolean(g("dryRun"))
                && optional(g("actId"), obs_id)
                && optional(g("focusObs"), obs_id)
        }
        Some("waitChange") => {
            keys(
                v,
                &["id", "op", "after", "timeoutMs"],
                &["obs", "region", "element"],
            ) && num(g("after"), 0.0, MAX_T)
                && int(g("timeoutMs"), 0.0, 10_000.0)
                && optional(g("obs"), obs_id)
                && (g("obs").is_some() || (g("region").is_none() && g("element").is_none()))
                && optional(g("region"), |r| {
                    record(r).is_some_and(|r| {
                        let n = |k: &str| number(r.get(k)).unwrap_or(0.0);
                        keys(r, &["x", "y", "w", "h"], &[])
                            && coord(r.get("x"))
                            && coord(r.get("y"))
                            && int(r.get("w"), 1.0, MAX_FRAME_EDGE)
                            && int(r.get("h"), 1.0, MAX_FRAME_EDGE)
                            && n("x") + n("w") <= MAX_FRAME_EDGE
                            && n("y") + n("h") <= MAX_FRAME_EDGE
                    })
                })
                && optional(g("element"), element_n)
        }
        Some("fly") => {
            keys(v, &["id", "op", "obs", "x", "y"], &["label"])
                && obs_id(g("obs"))
                && coord(g("x"))
                && coord(g("y"))
                && optional(g("label"), |x| label(x, MAX_INK_LABEL))
        }
        Some("ink") => obs_id(g("obs")) && read_ink(v, &["id", "op", "obs"]),
        Some("confirm") => {
            keys(
                v,
                &["id", "op", "obs", "text", "seconds"],
                &["x", "y", "action"],
            ) && obs_id(g("obs"))
                && label(g("text"), 200)
                && int(g("seconds"), 3.0, 30.0)
                && optional(g("x"), coord)
                && optional(g("y"), coord)
                && g("x").is_none() == g("y").is_none()
                && optional(g("action"), |x| read_command(x, platform))
        }
        Some("handoff") => {
            keys(v, &["id", "op", "text", "destination"], &[])
                && prose(g("text"), MAX_HANDOFF_TEXT)
                && label(g("destination"), 100)
        }
        Some("say") => {
            keys(v, &["id", "op", "text", "speak"], &["windowQuestion"])
                && (g("windowQuestion").is_none() || is_true(g("windowQuestion")))
                && label(g("text"), MAX_SAY_TEXT)
                && boolean(g("speak"))
        }
        Some("state") => {
            keys(
                v,
                &["id", "op", "state"],
                &["label", "transcript", "recipient"],
            ) && one_of(STATES, g("state"))
                && optional(g("label"), |x| label(x, 120))
                && optional(g("transcript"), |x| label_or_empty(x, MAX_TEXT))
                && optional(g("recipient"), |x| label(x, 100))
        }
        Some("cancel") => {
            keys(v, &["id", "op", "generation"], &[]) && int(g("generation"), 0.0, MAX_ID)
        }
        Some("apps") => {
            keys(v, &["id", "op"], &["since"]) && optional(g("since"), |x| int(x, 0.0, MAX_ID))
        }
        Some("hitTest") => {
            keys(v, &["id", "op", "obs", "x", "y"], &[])
                && obs_id(g("obs"))
                && coord(g("x"))
                && coord(g("y"))
        }
        Some("labels") => {
            if v.contains_key("end") {
                return keys(v, &["id", "op", "end"], &[]) && is_true(g("end"));
            }
            keys(v, &["id", "op", "marks", "flags"], &["skips"])
                && label_tokens(g("marks"), 1, MAX_LABEL_MARKS)
                && label_tokens(g("flags"), 0, MAX_LABEL_FLAGS)
                && optional(g("skips"), |x| label_tokens(x, 1, MAX_LABEL_SKIPS))
        }
        Some("folders") => {
            keys(v, &["id", "op", "query", "limit"], &[])
                && label(g("query"), MAX_FOLDER_QUERY)
                && !js_trim(string(g("query")).unwrap_or("")).is_empty()
                && int(g("limit"), 1.0, MAX_FOLDER_RESULTS)
        }
        _ => false,
    }
}

// ---------------------------------------------------------------------------------------------
// Replies and events

fn withheld_on(platform: Platform, v: Option<&Value>) -> bool {
    one_of(WITHHELD, v) || (platform == Platform::Windows && one_of(WINDOWS_WITHHELD, v))
}

fn withheld_reply(v: &Rec, platform: Platform) -> bool {
    keys(v, &["id", "op", "withheld"], &[]) && withheld_on(platform, v.get("withheld"))
}

fn read_permissions(v: Option<&Value>) -> bool {
    record(v).is_some_and(|p| {
        keys(p, PERMISSION_NAMES, &[])
            && PERMISSION_NAMES
                .iter()
                .all(|n| one_of(PERMISSION_STATES, p.get(*n)))
    })
}

fn read_front_app(v: Option<&Value>) -> bool {
    record(v).is_some_and(|a| {
        keys(a, &["name", "bundleId", "pid"], &[])
            && label_or_empty(a.get("name"), 200)
            && label_or_empty(a.get("bundleId"), 255)
            && int(a.get("pid"), 0.0, MAX_ID)
    })
}

fn read_window(v: Option<&Value>, platform: Platform) -> bool {
    if is_null(v) {
        return true;
    }
    record(v).is_some_and(|w| {
        keys(w, &["id", "title"], &["frame", "document"])
            && int(w.get("id"), 0.0, 4_294_967_295.0)
            && label_or_empty(w.get("title"), 200)
            && optional(w.get("document"), |d| {
                string(d).is_some_and(|p| is_folder_path(p, platform))
            })
            && optional(w.get("frame"), |f| {
                record(f).is_some_and(|f| {
                    let n = |k: &str| number(f.get(k)).unwrap_or(0.0);
                    keys(f, &["x", "y", "w", "h"], &[])
                        && coord(f.get("x"))
                        && coord(f.get("y"))
                        && int(f.get("w"), 1.0, MAX_FRAME_EDGE)
                        && int(f.get("h"), 1.0, MAX_FRAME_EDGE)
                        && n("x") + n("w") <= MAX_FRAME_EDGE
                        && n("y") + n("h") <= MAX_FRAME_EDGE
                })
            })
    })
}

fn read_focused(v: Option<&Value>) -> bool {
    if is_null(v) {
        return true;
    }
    record(v).is_some_and(|f| {
        keys(f, &["role", "name", "isTextField", "isSecure"], &[])
            && label(f.get("role"), MAX_ROLE)
            && label_or_empty(f.get("name"), MAX_ELEMENT_NAME)
            && boolean(f.get("isTextField"))
            && boolean(f.get("isSecure"))
            && (!is_true(f.get("isSecure")) || string(f.get("name")) == Some(""))
    })
}

fn read_elements(v: Option<&Value>) -> bool {
    let Some(list) = array(v) else { return false };
    if list.len() > MAX_ELEMENTS as usize {
        return false;
    }
    let mut seen = Vec::new();
    for item in list {
        let Some(e) = record(Some(item)) else {
            return false;
        };
        let ok = keys(e, &["n", "role", "name", "x", "y", "w", "h"], &[])
            && element_n(e.get("n"))
            && label(e.get("role"), MAX_ROLE)
            && label_or_empty(e.get("name"), MAX_ELEMENT_NAME)
            && int(e.get("x"), -100_000.0, 100_000.0)
            && int(e.get("y"), -100_000.0, 100_000.0)
            && int(e.get("w"), 0.0, 100_000.0)
            && int(e.get("h"), 0.0, 100_000.0);
        let n = number(e.get("n")).unwrap_or(0.0) as i64;
        if !ok || seen.contains(&n) {
            return false;
        }
        seen.push(n);
    }
    true
}

fn held_list(v: Option<&Value>) -> bool {
    array(v).is_some_and(|a| {
        a.len() <= 16
            && a.iter().all(|item| match item {
                Value::String(s) => {
                    if let Some(code) = s.strip_prefix("key:") {
                        let b = code.as_bytes();
                        !b.is_empty()
                            && b.len() <= 3
                            && b.iter().all(u8::is_ascii_digit)
                            && (b[0] != b'0' || b.len() == 1)
                            && code.parse::<u32>().is_ok_and(|n| n <= 255)
                    } else {
                        matches!(s.as_str(), "button:left" | "button:right" | "button:middle")
                    }
                }
                _ => false,
            })
    })
}

fn read_observe(v: &Rec, platform: Platform) -> bool {
    if v.contains_key("withheld") {
        return withheld_reply(v, platform);
    }
    if !keys(
        v,
        &[
            "id", "op", "obs", "frame", "t", "cursor", "app", "window", "focused", "elements",
        ],
        &[
            "controlsComplete",
            "ageMs",
            "visibleWindows",
            "focusOnOtherDisplay",
            "yieldedFrom",
        ],
    ) || !optional(v.get("yieldedFrom"), |x| label(x, 200))
        || !optional(v.get("visibleWindows"), |ids| {
            array(ids).is_some_and(|ids| {
                ids.len() <= 64 && ids.iter().all(|id| int(Some(id), 0.0, 4_294_967_295.0))
            })
        })
        || !optional(v.get("ageMs"), |x| int(x, 0.0, 600_000.0))
        || !optional(v.get("focusOnOtherDisplay"), boolean)
        || !optional(v.get("controlsComplete"), boolean)
    {
        return false;
    }
    obs_id(v.get("obs"))
        && record(v.get("frame")).is_some_and(|f| {
            keys(f, &["jpeg", "width", "height"], &[])
                && string(f.get("jpeg")).is_some_and(|j| units(j) <= MAX_FRAME_BASE64 && base64(j))
                && int(f.get("width"), 1.0, MAX_FRAME_EDGE)
                && int(f.get("height"), 1.0, MAX_FRAME_EDGE)
        })
        && num(v.get("t"), 0.0, MAX_T)
        && (is_null(v.get("cursor")) || point(v.get("cursor")))
        && read_front_app(v.get("app"))
        && read_window(v.get("window"), platform)
        && read_focused(v.get("focused"))
        && read_elements(v.get("elements"))
}

fn read_facts(v: &Rec, platform: Platform) -> bool {
    if v.contains_key("withheld") {
        return withheld_reply(v, platform);
    }
    keys(
        v,
        &["id", "op", "obs", "t", "cursor", "app", "window", "focused"],
        &["focusOnOtherDisplay"],
    ) && obs_id(v.get("obs"))
        && num(v.get("t"), 0.0, MAX_T)
        && (is_null(v.get("cursor")) || point(v.get("cursor")))
        && read_front_app(v.get("app"))
        && read_window(v.get("window"), platform)
        && read_focused(v.get("focused"))
        && optional(v.get("focusOnOtherDisplay"), boolean)
}

fn read_labels(v: &Rec, platform: Platform) -> bool {
    if v.contains_key("withheld") {
        return withheld_reply(v, platform);
    }
    if v.contains_key("ended") {
        return keys(v, &["id", "op", "ended"], &[]) && is_true(v.get("ended"));
    }
    let item = |x: &Value| {
        record(Some(x)).is_some_and(|i| {
            keys(i, &["mark", "role", "name", "flags"], &[])
                && int(i.get("mark"), 0.0, (MAX_LABEL_MARKS - 1) as f64)
                && label(i.get("role"), MAX_ROLE)
                && label_or_empty(i.get("name"), MAX_LABEL_NAME)
                && array(i.get("flags")).is_some_and(|f| {
                    f.len() <= MAX_LABEL_FLAGS
                        && f.iter()
                            .all(|x| int(Some(x), 0.0, (MAX_LABEL_FLAGS - 1) as f64))
                })
        })
    };
    keys(
        v,
        &[
            "id",
            "op",
            "t",
            "app",
            "window",
            "windows",
            "document",
            "edited",
            "focused",
            "focusMark",
            "ready",
            "complete",
            "items",
        ],
        &[],
    ) && num(v.get("t"), 0.0, MAX_T)
        && read_front_app(v.get("app"))
        && read_window(v.get("window"), platform)
        && int(v.get("windows"), 0.0, 1000.0)
        && label_or_empty(v.get("document"), MAX_LABEL_DOCUMENT)
        && (is_null(v.get("edited")) || boolean(v.get("edited")))
        && read_focused(v.get("focused"))
        && int(v.get("focusMark"), -1.0, (MAX_LABEL_MARKS - 1) as f64)
        && boolean(v.get("ready"))
        && boolean(v.get("complete"))
        && array(v.get("items")).is_some_and(|items| {
            items.len() <= MAX_LABEL_ITEMS
                && (is_true(v.get("ready")) || items.is_empty())
                && items.iter().all(item)
        })
}

fn read_app_entry(v: &Value) -> bool {
    record(Some(v)).is_some_and(|a| {
        keys(a, &["bundleId", "names", "running"], &["place"])
            && optional(a.get("place"), |x| one_of(APP_PLACES, x))
            && label(a.get("bundleId"), 255)
            && bundle_id(string(a.get("bundleId")).unwrap_or(""))
            && array(a.get("names")).is_some_and(|n| {
                !n.is_empty() && n.len() <= MAX_APP_NAMES && n.iter().all(|x| label(Some(x), 200))
            })
            && boolean(a.get("running"))
    })
}

fn read_reply(v: &Rec, platform: Platform) -> bool {
    if !int(v.get("id"), 1.0, MAX_ID) {
        return false;
    }
    let g = |k: &str| v.get(k);
    if v.contains_key("error") {
        return keys(v, &["id", "op", "error"], &[])
            && one_of(OPS, g("op"))
            && string(g("op")) != Some("state")
            && one_of(HELPER_ERRORS, g("error"));
    }
    match string(g("op")) {
        Some("hello") => {
            let caps = array(g("capabilities"));
            let shape = match platform {
                Platform::Windows => {
                    keys(
                        v,
                        &[
                            "id",
                            "op",
                            "version",
                            "capabilities",
                            "permissions",
                            "platform",
                        ],
                        &[],
                    ) && string(g("platform")) == Some("windows")
                        && caps.is_some_and(|c| !c.contains(&Value::from("recordable")))
                }
                Platform::MacOS => keys(
                    v,
                    &["id", "op", "version", "capabilities", "permissions"],
                    &[],
                ),
            };
            shape
                && int(g("version"), 1.0, MAX_ID)
                && caps.is_some_and(|c| {
                    c.iter().all(|x| {
                        one_of(CAPABILITIES, Some(x)) || one_of(GESTURE_CAPABILITIES, Some(x))
                    }) && (0..c.len()).all(|i| (i + 1..c.len()).all(|j| c[i] != c[j]))
                })
                && read_permissions(g("permissions"))
        }
        Some("permissions") => {
            keys(v, &["id", "op", "permissions"], &[]) && read_permissions(g("permissions"))
        }
        Some("listen") => keys(v, &["id", "op", "listening"], &[]) && boolean(g("listening")),
        Some("showInput") => keys(v, &["id", "op", "shown"], &[]) && boolean(g("shown")),
        Some("selectWindow") => keys(v, &["id", "op", "selected"], &[]) && boolean(g("selected")),
        Some("windowTargets") => {
            if v.contains_key("withheld") {
                return withheld_reply(v, platform);
            }
            keys(v, &["id", "op", "windows", "persi", "reply"], &[])
                && boolean(g("persi"))
                && boolean(g("reply"))
                && array(g("windows")).is_some_and(|w| {
                    w.len() <= 12
                        && w.iter().all(|e| {
                            record(Some(e)).is_some_and(|e| {
                                keys(e, &["app", "windowId", "more"], &[])
                                    && read_front_app(e.get("app"))
                                    && int(e.get("windowId"), 1.0, 4_294_967_295.0)
                                    && boolean(e.get("more"))
                            })
                        })
                })
        }
        Some("start") => keys(v, &["id", "op", "started"], &[]) && boolean(g("started")),
        Some("observe") => read_observe(v, platform),
        Some("facts") => read_facts(v, platform),
        Some("labels") => read_labels(v, platform),
        Some("act") => {
            keys(
                v,
                &["id", "op", "outcome", "t"],
                &[
                    "reason",
                    "postT",
                    "ackT",
                    "effectT",
                    "focusedTarget",
                    "opened",
                    "holder",
                ],
            ) && one_of(ACT_OUTCOMES, g("outcome"))
                && num(g("t"), 0.0, MAX_T)
                && optional(g("reason"), reason)
                && optional(g("holder"), |x| {
                    label(x, 100)
                        && string(g("outcome")) == Some("refused")
                        && string(g("reason")) == Some("secure_input_held")
                })
                && optional(g("effectT"), |x| num(x, 0.0, MAX_T))
                && optional(g("focusedTarget"), |x| {
                    is_true(x) && string(g("outcome")) == Some("done")
                })
                && optional(g("opened"), |x| {
                    string(g("outcome")) == Some("done")
                        && record(x).is_some_and(|o| {
                            keys(o, &["bundleId", "pid"], &[])
                                && label(o.get("bundleId"), 255)
                                && int(o.get("pid"), 1.0, MAX_ID)
                        })
                })
                && optional(g("postT"), |x| num(x, 0.0, MAX_T))
                && optional(g("ackT"), |x| num(x, 0.0, MAX_T))
        }
        Some("waitChange") => {
            let changed = is_true(g("changed"));
            keys(
                v,
                &["id", "op", "changed", "t"],
                &["lost", "atTarget", "clickedTarget", "by"],
            ) && optional(g("by"), |x| one_of(CHANGE_KINDS, x) && changed)
                && optional(g("clickedTarget"), boolean)
                && boolean(g("changed"))
                && num(g("t"), 0.0, MAX_T)
                && optional(g("lost"), is_true)
                && optional(g("atTarget"), |x| is_true(x) && changed)
                && !(is_true(g("lost")) && changed)
        }
        Some("fly") => keys(v, &["id", "op", "landed"], &[]) && boolean(g("landed")),
        Some("ink") => {
            keys(v, &["id", "op", "drawn", "t"], &[])
                && boolean(g("drawn"))
                && num(g("t"), 0.0, MAX_T)
        }
        Some("confirm") => {
            keys(v, &["id", "op", "answer"], &[]) && one_of(CONFIRM_ANSWERS, g("answer"))
        }
        Some("handoff") => {
            keys(v, &["id", "op", "answer", "text"], &[])
                && one_of(HANDOFF_ANSWERS, g("answer"))
                && if string(g("answer")) == Some("send") {
                    prose(g("text"), MAX_HANDOFF_TEXT)
                } else {
                    string(g("text")).is_some_and(|s| text_str(s, MAX_HANDOFF_TEXT, true))
                }
        }
        Some("say") => {
            keys(v, &["id", "op", "spoken", "t"], &[])
                && boolean(g("spoken"))
                && num(g("t"), 0.0, MAX_T)
        }
        Some("recordable") => keys(v, &["id", "op", "on"], &[]) && boolean(g("on")),
        Some("textWindow") => keys(v, &["id", "op", "visible"], &[]) && boolean(g("visible")),
        Some("speechKey") => keys(v, &["id", "op", "ok"], &[]) && is_true(g("ok")),
        Some("cancel") => {
            keys(v, &["id", "op", "stopped", "released"], &["held"])
                && boolean(g("stopped"))
                && boolean(g("released"))
                && optional(g("held"), held_list)
                && !(g("held").is_some() && is_true(g("released")))
        }
        Some("apps") => {
            if !int(g("generation"), 0.0, MAX_ID) {
                return false;
            }
            if v.contains_key("unchanged") {
                return keys(v, &["id", "op", "generation", "unchanged"], &[])
                    && is_true(g("unchanged"));
            }
            keys(v, &["id", "op", "generation", "apps"], &[])
                && array(g("apps"))
                    .is_some_and(|a| a.len() <= MAX_APP_INDEX && a.iter().all(read_app_entry))
        }
        Some("folders") => {
            keys(v, &["id", "op", "folders", "complete"], &[])
                && boolean(g("complete"))
                && array(g("folders")).is_some_and(|f| {
                    f.len() <= MAX_FOLDER_RESULTS as usize
                        && f.iter().all(|e| {
                            record(Some(e)).is_some_and(|e| {
                                keys(e, &["name", "path"], &[])
                                    && label(e.get("name"), 255)
                                    && string(e.get("path"))
                                        .is_some_and(|p| is_folder_path(p, platform))
                            })
                        })
                })
        }
        Some("hitTest") => {
            if v.contains_key("withheld") {
                return withheld_reply(v, platform);
            }
            keys(
                v,
                &["id", "op", "bundleId", "role", "name", "inWindow"],
                &[],
            ) && label_or_empty(g("bundleId"), 255)
                && label_or_empty(g("role"), MAX_ROLE)
                && label_or_empty(g("name"), MAX_ELEMENT_NAME)
                && boolean(g("inWindow"))
        }
        _ => false,
    }
}

fn read_event(v: &Rec) -> bool {
    let g = |k: &str| v.get(k);
    let ms = |k: &str, max: f64| optional(g(k), |x| int(x, 0.0, max));
    match string(g("event")) {
        Some("practice") => {
            keys(v, &["event", "signal"], &[])
                && (int(g("signal"), 0.0, 100.0)
                    || one_of(PRACTICE_PHASES, g("signal"))
                    || string(g("signal"))
                        .and_then(|s| s.strip_prefix("said:"))
                        .is_some_and(|w| label_str(w, PRACTICE_SAID_MAX, true)))
        }
        Some("finishDictation") => {
            keys(v, &["event", "utterance"], &[]) && int(g("utterance"), 1.0, MAX_ID)
        }
        Some(kind @ ("partial" | "final")) => {
            let optional_keys: &[&str] = if kind == "final" {
                &[
                    "audioEndMsAgo",
                    "end",
                    "turnStartMsAgo",
                    "firstSoundMsAgo",
                    "firstSentMsAgo",
                    "firstPartialMsAgo",
                    "speech",
                ]
            } else {
                &[]
            };
            keys(
                v,
                &["event", "utterance", "revision", "text"],
                optional_keys,
            ) && ms("firstSentMsAgo", 120_000.0)
                && ms("firstPartialMsAgo", 120_000.0)
                && optional(g("speech"), speech_backend)
                && ms("turnStartMsAgo", 120_000.0)
                && ms("firstSoundMsAgo", 120_000.0)
                && ms("audioEndMsAgo", 60_000.0)
                && optional(g("end"), |x| one_of(UTTERANCE_ENDS, x))
                && int(g("utterance"), 1.0, MAX_ID)
                && int(g("revision"), 1.0, MAX_ID)
                && label_or_empty(g("text"), MAX_TEXT)
        }
        Some("quiet") => {
            keys(v, &["event", "utterance", "revision"], &[])
                && int(g("utterance"), 1.0, MAX_ID)
                && int(g("revision"), 1.0, MAX_ID)
        }
        Some("speechFallback") => {
            keys(v, &["event", "from", "reason"], &[])
                && speech_backend(g("from"))
                && one_of(SPEECH_FALLBACK_REASONS, g("reason"))
        }
        Some("speechKeyLost") => {
            keys(v, &["event", "reason"], &[]) && one_of(SPEECH_KEY_LOST_REASONS, g("reason"))
        }
        Some("mic") => {
            keys(v, &["event", "state"], &[]) && one_of(&["silent", "flowing"], g("state"))
        }
        Some("typed") => {
            keys(v, &["event", "text"], &[])
                && label(g("text"), MAX_TEXT)
                && !js_trim(string(g("text")).unwrap_or("")).is_empty()
        }
        Some("speaking" | "mute") => keys(v, &["event", "on"], &[]) && boolean(g("on")),
        Some("textWindow") => keys(v, &["event", "visible"], &[]) && boolean(g("visible")),
        Some("mode") => keys(v, &["event", "mode"], &[]) && one_of(MODES, g("mode")),
        Some("permissions") => {
            keys(v, &["event", "permissions"], &[]) && read_permissions(g("permissions"))
        }
        Some("takeover" | "idle") => keys(v, &["event"], &[]),
        Some("stop") => {
            keys(v, &["event", "reason"], &["released", "held"])
                && one_of(STOP_REASONS, g("reason"))
                && optional(g("released"), boolean)
                && optional(g("held"), held_list)
        }
        _ => false,
    }
}

/// `parseHelperMessage`: the type of one helper line, or `None` when it is refused.
pub fn message_type(line: &str, platform: Platform) -> Option<MessageType> {
    if !record_fits(line) {
        return None;
    }
    read_message(&serde_json::from_str::<Value>(line).ok()?, platform)
}

pub fn read_message(value: &Value, platform: Platform) -> Option<MessageType> {
    let Value::Object(v) = value else { return None };
    if v.contains_key("event") {
        return (!v.contains_key("id") && read_event(v)).then_some(MessageType::Event);
    }
    read_reply(v, platform).then_some(MessageType::Reply)
}

/// A newline-terminated record, or `None` when the message fails its own reader or the cap.
/// The helper writes nothing it would not read back.
pub fn encode(message: &Value, platform: Platform) -> Option<Vec<u8>> {
    read_message(message, platform)?;
    let mut bytes = serde_json::to_vec(message).ok()?;
    if bytes.len() >= MAX_RECORD_BYTES {
        return None;
    }
    bytes.push(b'\n');
    Some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primitives_match_the_desktop_reader() {
        assert!(!label(Some(&Value::from("a\u{00AD}b")), 10));
        assert!(label(Some(&Value::from("€".repeat(3))), 3));
        assert!(
            !label(Some(&Value::from("😀😀")), 3),
            "UTF-16 units, not chars"
        );
        assert_eq!(js_trim("\u{FEFF} a \u{0085}"), "a \u{0085}");
        assert!(int(Some(&serde_json::from_str("1.0").unwrap()), 1.0, 2.0));
        assert!(!int(Some(&serde_json::from_str("1.5").unwrap()), 1.0, 2.0));
        assert!(record_fits(&"a".repeat(MAX_RECORD_BYTES - 1)));
        assert!(!record_fits(&"a".repeat(MAX_RECORD_BYTES)));
        assert!(
            parse_request(
                r#"{"id":1,"op":"hello","version":1,"mode":"guide","x":null}"#,
                Platform::Windows
            )
            .is_none()
        );
        assert!(
            parse_request(
                r#"{"id":true,"op":"hello","version":1,"mode":"guide"}"#,
                Platform::Windows
            )
            .is_none()
        );
        assert_eq!(windows_app_id("a\u{1F600}.exe").as_deref(), Some("a--.exe"));
        assert_eq!(
            windows_app_id("Persi (Nightly).exe").as_deref(),
            Some("persi--nightly-.exe")
        );
    }
}
