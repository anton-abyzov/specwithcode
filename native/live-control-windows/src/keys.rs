//! Protocol key names to Windows virtual keys, and the plan `type` posts.
//!
//! The names are the canonical keys of `protocol::read_command` (`is_canonical_key`): the
//! modifiers, the named keys and one printable ASCII character. `cmd` has no Windows key and is
//! refused with `no_cmd_key`; the planner uses `ctrl` there. A character key goes through the
//! keyboard layout of the window in front (`VkKeyScanExW`), and only when that layout cannot type
//! it, through the US positions, as the macOS helper falls back to its ANSI table.
//!
//! The pure parts build and test on every OS; the layout read is Windows only.

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// LIVE_AGENT_TYPING_RUN_UNITS: `type` posts runs of at most this many UTF-16 units.
pub const RUN_UNITS: usize = 16;
/// The worst-case typing cost, as `typingBudgetMs` in packages/shared/src/liveAgent/limits.ts and
/// `AgentTyping` in the macOS helper count it: the first run, each later run, each line break and
/// the final hook wait.
pub const FIRST_RUN_MS: u64 = 508;
pub const RUN_MS: u64 = 400 + 60 + 200 + 300 + 8;
pub const BREAK_MS: u64 = 400 + 60 + 200 + 300 + 20 + 400 + 300;
pub const TAIL_MS: u64 = 400;
/// LIVE_AGENT_MAX_TYPING_MS: longer text is refused before any of it posts.
pub const MAX_TYPING_MS: u64 = 60_000;

pub const VK_BACK: u16 = 0x08;
pub const VK_TAB: u16 = 0x09;
pub const VK_RETURN: u16 = 0x0D;
pub const VK_SHIFT: u16 = 0x10;
pub const VK_CONTROL: u16 = 0x11;
pub const VK_MENU: u16 = 0x12;
pub const VK_ESCAPE: u16 = 0x1B;
pub const VK_SPACE: u16 = 0x20;

/// Why a key list cannot be pressed on Windows. Each is an act refusal reason.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyRefusal {
    /// `cmd` stands for the Command key, which a PC does not have.
    NoCmdKey,
    /// `fn`, a second main key, or a character the layout and the US positions cannot type.
    UnknownKey,
}

impl KeyRefusal {
    pub fn reason(self) -> &'static str {
        match self {
            KeyRefusal::NoCmdKey => "no_cmd_key",
            KeyRefusal::UnknownKey => "unknown_key",
        }
    }
}

/// One virtual key, and whether SendInput must mark it extended (arrows and the navigation
/// block sit outside the main key area, so their scan codes carry the E0 prefix).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Key {
    pub vk: u16,
    pub extended: bool,
}

/// One stroke: the modifiers pressed in order, the main key pressed and released, then the
/// modifiers released last first.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Stroke {
    pub modifiers: Vec<Key>,
    pub key: Key,
}

const fn plain(vk: u16) -> Key {
    Key {
        vk,
        extended: false,
    }
}

const fn extended(vk: u16) -> Key {
    Key { vk, extended: true }
}

/// The named keys. `delete` is Backspace, as on the Mac, where that key is labelled delete.
pub fn named(name: &str) -> Option<Key> {
    Some(match name {
        "return" | "enter" => plain(VK_RETURN),
        "tab" => plain(VK_TAB),
        "space" => plain(VK_SPACE),
        "escape" => plain(VK_ESCAPE),
        "delete" | "backspace" => plain(VK_BACK),
        "pageup" => extended(0x21),
        "pagedown" => extended(0x22),
        "end" => extended(0x23),
        "home" => extended(0x24),
        "left" => extended(0x25),
        "up" => extended(0x26),
        "right" => extended(0x27),
        "down" => extended(0x28),
        "f1" | "f2" | "f3" | "f4" | "f5" | "f6" | "f7" | "f8" | "f9" | "f10" | "f11" | "f12" => {
            let n: u16 = name[1..].parse().ok()?;
            plain(0x70 + n - 1)
        }
        _ => return None,
    })
}

/// A modifier name to its key, or the refusal for one a PC lacks.
pub fn modifier(name: &str) -> Option<Result<Key, KeyRefusal>> {
    Some(match name {
        "ctrl" => Ok(plain(VK_CONTROL)),
        "alt" => Ok(plain(VK_MENU)),
        "shift" => Ok(plain(VK_SHIFT)),
        "cmd" => Err(KeyRefusal::NoCmdKey),
        "fn" => Err(KeyRefusal::UnknownKey),
        _ => return None,
    })
}

/// The US position of an unshifted printable character, used only when the layout in front
/// cannot type it.
pub fn us_position(ch: char) -> Option<Key> {
    let vk = match ch {
        'a'..='z' => 0x41 + (ch as u16 - 'a' as u16),
        '0'..='9' => 0x30 + (ch as u16 - '0' as u16),
        ';' => 0xBA,
        '=' => 0xBB,
        ',' => 0xBC,
        '-' => 0xBD,
        '.' => 0xBE,
        '/' => 0xBF,
        '`' => 0xC0,
        '[' => 0xDB,
        '\\' => 0xDC,
        ']' => 0xDD,
        '\'' => 0xDE,
        _ => return None,
    };
    Some(plain(vk))
}

/// What a keyboard layout says about one character: its virtual key and the shift state it
/// needs, in the bits `VkKeyScanExW` returns (1 Shift, 2 Ctrl, 4 Alt).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LayoutKey {
    pub vk: u16,
    pub shift_state: u8,
}

/// Canonical keys (modifiers first, at most one main key) to one stroke. `layout` reads the
/// layout in front; a character that needs AltGr (Ctrl and Alt) there is typed from its US
/// position instead, because a chord with AltGr held would be another chord.
pub fn chord(
    keys: &[&str],
    layout: &dyn Fn(char) -> Option<LayoutKey>,
) -> Result<Stroke, KeyRefusal> {
    let mut modifiers: Vec<Key> = Vec::new();
    let mut main: Option<&str> = None;
    for &name in keys {
        match modifier(name) {
            Some(Ok(key)) => {
                if !modifiers.contains(&key) {
                    modifiers.push(key);
                }
            }
            Some(Err(refusal)) => return Err(refusal),
            None => {
                if main.is_some() {
                    return Err(KeyRefusal::UnknownKey);
                }
                main = Some(name);
            }
        }
    }
    let Some(main) = main else {
        // A lone modifier, or modifiers only: press and release the last one.
        let key = modifiers.pop().ok_or(KeyRefusal::UnknownKey)?;
        return Ok(Stroke { modifiers, key });
    };
    if let Some(key) = named(main) {
        return Ok(Stroke { modifiers, key });
    }
    let mut chars = main.chars();
    let (Some(ch), None) = (chars.next(), chars.next()) else {
        return Err(KeyRefusal::UnknownKey);
    };
    if let Some(found) = layout(ch).filter(|k| k.shift_state & 0b110 == 0) {
        let shift = plain(VK_SHIFT);
        if found.shift_state & 1 == 1 && !modifiers.contains(&shift) {
            modifiers.push(shift);
        }
        return Ok(Stroke {
            modifiers,
            key: plain(found.vk),
        });
    }
    us_position(ch)
        .map(|key| Stroke { modifiers, key })
        .ok_or(KeyRefusal::UnknownKey)
}

/// One part of the text `type` posts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Segment {
    /// At most `RUN_UNITS` UTF-16 units, posted as Unicode packets.
    Run(Vec<u16>),
    /// A line break (LF, CR LF or a bare CR), posted as Return.
    Return,
    /// A Tab. Typed text with a Tab is refused before the plan runs (`focus_key_in_text`).
    Tab,
}

/// The runs, line breaks and Tabs `type` posts, in order. A run never splits a surrogate pair.
pub fn plan(text: &str) -> Vec<Segment> {
    let mut segments = Vec::new();
    let mut run: Vec<u16> = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\r' || ch == '\n' || ch == '\t' {
            if ch == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            if !run.is_empty() {
                segments.push(Segment::Run(std::mem::take(&mut run)));
            }
            segments.push(if ch == '\t' {
                Segment::Tab
            } else {
                Segment::Return
            });
            continue;
        }
        let mut units = [0u16; 2];
        let units = ch.encode_utf16(&mut units);
        if !run.is_empty() && run.len() + units.len() > RUN_UNITS {
            segments.push(Segment::Run(std::mem::take(&mut run)));
        }
        run.extend_from_slice(units);
    }
    if !run.is_empty() {
        segments.push(Segment::Run(run));
    }
    segments
}

/// The worst-case time a plan takes, by the desktop's own formula for the act deadline.
/// Splitting on characters packs runs at least as tightly as the desktop's grapheme split, so this
/// never exceeds the deadline the desktop set for the same text.
pub fn typing_budget_ms(segments: &[Segment]) -> u64 {
    let mut ms = 0;
    let mut sent = false;
    for segment in segments {
        ms += match segment {
            Segment::Run(_) if !sent => FIRST_RUN_MS,
            Segment::Run(_) => RUN_MS,
            Segment::Return | Segment::Tab => BREAK_MS,
        };
        sent = true;
    }
    ms + TAIL_MS
}

/// Reads the keyboard layout of the window in front, as the person would type into it.
#[cfg(windows)]
pub fn foreground_layout() -> impl Fn(char) -> Option<LayoutKey> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyboardLayout, VkKeyScanExW};
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    // SAFETY: plain reads of the window in front and its thread's layout; a null window gives
    // thread 0, which is this thread's layout.
    let layout = unsafe {
        let thread = GetWindowThreadProcessId(GetForegroundWindow(), None);
        GetKeyboardLayout(thread)
    };
    move |ch: char| {
        let mut units = [0u16; 2];
        let units = ch.encode_utf16(&mut units);
        if units.len() != 1 {
            return None;
        }
        // SAFETY: VkKeyScanExW only reads its arguments.
        let found = unsafe { VkKeyScanExW(units[0], layout) };
        if found == -1 {
            return None;
        }
        let found = found as u16;
        Some(LayoutKey {
            vk: found & 0xff,
            shift_state: (found >> 8) as u8,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn no_layout(_: char) -> Option<LayoutKey> {
        None
    }

    #[test]
    fn chords_use_windows_keys() {
        let ctrl_a = chord(&["ctrl", "a"], &no_layout).unwrap();
        assert_eq!(ctrl_a.modifiers, [plain(VK_CONTROL)]);
        assert_eq!(ctrl_a.key, plain(0x41));
        assert_eq!(
            chord(&["cmd", "c"], &no_layout),
            Err(KeyRefusal::NoCmdKey),
            "a PC has no Command key"
        );
        assert_eq!(
            chord(&["fn", "f1"], &no_layout),
            Err(KeyRefusal::UnknownKey)
        );
        assert_eq!(chord(&["a", "b"], &no_layout), Err(KeyRefusal::UnknownKey));
        assert_eq!(chord(&["left"], &no_layout).unwrap().key, extended(0x25));
        assert_eq!(chord(&["f12"], &no_layout).unwrap().key, plain(0x7B));
        let lone = chord(&["shift"], &no_layout).unwrap();
        assert!(lone.modifiers.is_empty());
        assert_eq!(lone.key, plain(VK_SHIFT));
        // The layout wins, and a shifted character adds Shift once.
        let azerty = |ch: char| {
            (ch == '1').then_some(LayoutKey {
                vk: 0x31,
                shift_state: 1,
            })
        };
        let one = chord(&["shift", "1"], &azerty).unwrap();
        assert_eq!(one.modifiers, [plain(VK_SHIFT)]);
        // A character behind AltGr falls back to its US position.
        let altgr = |_: char| {
            Some(LayoutKey {
                vk: 0x51,
                shift_state: 6,
            })
        };
        assert_eq!(chord(&["ctrl", "["], &altgr).unwrap().key, plain(0xDB));
    }

    #[test]
    fn plans_runs_like_the_mac_helper() {
        let units = |s: &str| s.encode_utf16().collect::<Vec<_>>();
        assert_eq!(
            plan("ab\r\ncd\ref\ng\t"),
            [
                Segment::Run(units("ab")),
                Segment::Return,
                Segment::Run(units("cd")),
                Segment::Return,
                Segment::Run(units("ef")),
                Segment::Return,
                Segment::Run(units("g")),
                Segment::Tab,
            ]
        );
        // 15 units, then an emoji of two units goes to the next run whole.
        let text = format!("{}\u{1F600}", "a".repeat(15));
        let runs = plan(&text);
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[1], Segment::Run(units("\u{1F600}")));
        assert_eq!(plan(&"x".repeat(33)).len(), 3);
        assert!(plan("").is_empty());
    }

    #[test]
    fn costs_typing_with_the_desktop_formula() {
        assert_eq!(typing_budget_ms(&plan("hi")), FIRST_RUN_MS + TAIL_MS);
        assert_eq!(
            typing_budget_ms(&plan(&format!("{}\n", "x".repeat(17)))),
            FIRST_RUN_MS + RUN_MS + BREAK_MS + TAIL_MS
        );
        assert!(typing_budget_ms(&plan(&"x".repeat(16 * 70))) > MAX_TYPING_MS);
    }
}
