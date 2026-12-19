//! T-05 on a real Windows desktop: move, click, scroll, type and press in a scratch window this
//! test creates, the hook acknowledgement of every step, takeover and idle, cancel mid-text, and
//! the release of every held key and button.
//!
//! It needs an interactive desktop, so it is ignored by a plain `cargo test`. The CI step runs it
//! with `PERSI_JARVIS_DESKTOP_E2E=1` and `--ignored`, and it fails, never passes, when the flag,
//! the interactive session or the input desktop is missing (increment 1954, D-14). Every event it
//! posts lands inside its own topmost window, which it checks before each step.
//!
//! A physical Escape cannot be made on CI: every SendInput event is injected, and only a
//! physical Escape counts toward a stop. The test proves the other half: injected Escape pauses
//! work and never stops it. The double Escape rule itself is covered by the unit tests of
//! hooks.rs.
#![cfg(windows)]

use persi_live_control::hooks::{self, Event, Hooks};
use persi_live_control::input::{Button, Held, Input};
use persi_live_control::keys;
use persi_live_control::protocol::{Platform, encode};
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::ClientToScreen;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSGetActiveConsoleSessionId};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_READOBJECTS, GetUserObjectInformationW,
    OpenInputDesktop, UOI_NAME,
};
use windows::Win32::System::Threading::{GetCurrentProcessId, GetCurrentThreadId};
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP,
    MOUSEEVENTF_MOVE, MOUSEINPUT, SendInput, VIRTUAL_KEY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, CreateWindowExW, DefWindowProcW, DispatchMessageW, ES_AUTOVSCROLL,
    ES_MULTILINE, GUITHREADINFO, GetClientRect, GetForegroundWindow, GetGUIThreadInfo, GetMessageW,
    GetWindowRect, MSG, PM_NOREMOVE, PeekMessageW, PostMessageW, PostQuitMessage,
    PostThreadMessageW, RegisterClassW, SendMessageW, SetForegroundWindow, SetWindowsHookExW,
    TranslateMessage, UnhookWindowsHookEx, WH_KEYBOARD_LL, WINDOW_EX_STYLE, WINDOW_STYLE, WM_CLOSE,
    WM_DESTROY, WM_GETTEXT, WM_GETTEXTLENGTH, WM_QUIT, WM_SETTEXT, WNDCLASSW, WS_CHILD,
    WS_EX_TOPMOST, WS_OVERLAPPEDWINDOW, WS_VISIBLE, WS_VSCROLL, WindowFromPoint,
};
use windows::core::{PCWSTR, w};

const FLAG: &str = "PERSI_JARVIS_DESKTOP_E2E";
/// The edit control message that reads its first visible line (Win32_UI_Controls is not a
/// feature of this crate).
const EM_GETFIRSTVISIBLELINE: u32 = 0x00CE;

/// Fails the test, never skips it, when this run cannot prove anything on a desktop.
fn require_desktop() {
    assert_eq!(
        std::env::var(FLAG).as_deref(),
        Ok("1"),
        "{FLAG}=1 is required: this test drives a real desktop and must not pass without one"
    );
    let mut session = 0u32;
    // SAFETY: plain reads of this process's session and the input desktop's name.
    unsafe {
        ProcessIdToSessionId(GetCurrentProcessId(), &mut session).expect("read the session id");
        let console = WTSGetActiveConsoleSessionId();
        println!("desktop: session {session}, active console session {console}");
        assert_ne!(session, 0, "session 0 has no interactive desktop");
        let desk = OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS)
            .expect("the input desktop must open: no interactive desktop");
        let mut name = [0u16; 64];
        let mut needed = 0u32;
        let read = GetUserObjectInformationW(
            windows::Win32::Foundation::HANDLE(desk.0),
            UOI_NAME,
            Some(name.as_mut_ptr() as *mut _),
            (name.len() * 2) as u32,
            Some(&mut needed),
        );
        let _ = CloseDesktop(desk);
        read.expect("read the input desktop's name");
        let end = name.iter().position(|&c| c == 0).unwrap_or(name.len());
        let name = String::from_utf16_lossy(&name[..end]);
        println!("desktop: input desktop {name}");
        assert_eq!(name, "Default", "input must go to the Default desktop");
        // The helper's manifest declares Per-Monitor V2; the test binary has no manifest.
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
}

#[derive(Clone, Copy)]
struct Scratch {
    window: HWND,
    edit: HWND,
    thread: u32,
}

// SAFETY: window handles are plain identifiers, usable from any thread for these calls.
unsafe impl Send for Scratch {}

unsafe extern "system" fn scratch_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if msg == WM_DESTROY {
        // SAFETY: ends this thread's message loop.
        unsafe { PostQuitMessage(0) };
        return LRESULT(0);
    }
    // SAFETY: default handling.
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}

/// A topmost window with one multi-line edit filling it, on its own thread with a message loop.
fn scratch() -> Scratch {
    let (send, recv) = mpsc::channel();
    std::thread::spawn(move || {
        // SAFETY: window creation and the message loop on this thread.
        unsafe {
            let module = GetModuleHandleW(None).unwrap();
            let class = WNDCLASSW {
                lpfnWndProc: Some(scratch_proc),
                hInstance: module.into(),
                lpszClassName: w!("PersiJarvisInputScratch"),
                ..Default::default()
            };
            RegisterClassW(&class);
            let window = CreateWindowExW(
                WS_EX_TOPMOST,
                w!("PersiJarvisInputScratch"),
                w!("Persi Jarvis input test"),
                WS_OVERLAPPEDWINDOW | WS_VISIBLE,
                120,
                120,
                640,
                420,
                None,
                None,
                Some(module.into()),
                None,
            )
            .unwrap();
            let mut client = RECT::default();
            GetClientRect(window, &mut client).unwrap();
            let edit = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("EDIT"),
                w!(""),
                WS_CHILD
                    | WS_VISIBLE
                    | WS_VSCROLL
                    | WINDOW_STYLE((ES_MULTILINE | ES_AUTOVSCROLL) as u32),
                0,
                0,
                client.right,
                client.bottom,
                Some(window),
                None,
                Some(module.into()),
                None,
            )
            .unwrap();
            let _ = SetForegroundWindow(window);
            send.send(Scratch {
                window,
                edit,
                thread: GetCurrentThreadId(),
            })
            .unwrap();
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    });
    recv.recv_timeout(Duration::from_secs(10)).unwrap()
}

impl Scratch {
    fn text(&self) -> String {
        // SAFETY: cross-thread text reads from a window whose thread pumps messages.
        unsafe {
            let len = SendMessageW(self.edit, WM_GETTEXTLENGTH, None, None).0 as usize;
            let mut buf = vec![0u16; len + 1];
            let got = SendMessageW(
                self.edit,
                WM_GETTEXT,
                Some(WPARAM(buf.len())),
                Some(LPARAM(buf.as_mut_ptr() as isize)),
            )
            .0 as usize;
            String::from_utf16_lossy(&buf[..got])
        }
    }

    fn set_text(&self, text: &str) {
        let wide: Vec<u16> = text.encode_utf16().chain([0]).collect();
        // SAFETY: the buffer outlives the synchronous send.
        unsafe {
            SendMessageW(
                self.edit,
                WM_SETTEXT,
                None,
                Some(LPARAM(PCWSTR(wide.as_ptr()).0 as isize)),
            );
        }
    }

    fn first_line(&self) -> isize {
        // SAFETY: a cross-thread read.
        unsafe { SendMessageW(self.edit, EM_GETFIRSTVISIBLELINE, None, None).0 }
    }

    fn focus(&self) -> HWND {
        let mut info = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        // SAFETY: reads the scratch thread's focus.
        unsafe { GetGUIThreadInfo(self.thread, &mut info) }.unwrap();
        info.hwndFocus
    }

    /// A point of the edit's client area, in physical screen pixels, `fx` and `fy` of the way in.
    fn point(&self, fx: f64, fy: f64) -> (i32, i32) {
        let mut client = RECT::default();
        let mut origin = POINT::default();
        // SAFETY: plain geometry reads.
        unsafe {
            GetClientRect(self.edit, &mut client).unwrap();
            let _ = ClientToScreen(self.edit, &mut origin);
        }
        (
            origin.x + (f64::from(client.right) * fx) as i32,
            origin.y + (f64::from(client.bottom) * fy) as i32,
        )
    }

    fn caption(&self) -> (i32, i32) {
        let mut rect = RECT::default();
        // SAFETY: a plain geometry read.
        unsafe { GetWindowRect(self.window, &mut rect) }.unwrap();
        ((rect.left + rect.right) / 2, rect.top + 12)
    }

    /// Every event the test posts must land in this window.
    fn assert_owns(&self, p: (i32, i32)) {
        // SAFETY: plain reads.
        let (at, front) = unsafe {
            (
                WindowFromPoint(POINT { x: p.0, y: p.1 }),
                GetForegroundWindow(),
            )
        };
        assert!(
            at == self.window || at == self.edit,
            "{p:?} is not in the scratch window"
        );
        assert_eq!(front, self.window, "the scratch window must be in front");
    }

    fn close(&self) {
        // SAFETY: asks the scratch thread to close its window, which ends its loop.
        unsafe {
            let _ = PostMessageW(Some(self.window), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
    }
}

/// The physical pixel is the frame pixel in this test: no capture, no scale.
fn identity(x: f64, y: f64) -> Option<(i32, i32)> {
    Some((x.floor() as i32, y.floor() as i32))
}

fn at(p: (i32, i32)) -> (i64, i64) {
    (i64::from(p.0), i64::from(p.1))
}

struct Timings {
    name: &'static str,
    ack_ms: Vec<f64>,
    act_ms: Vec<f64>,
}

impl Timings {
    fn new(name: &'static str) -> Self {
        Timings {
            name,
            ack_ms: Vec::new(),
            act_ms: Vec::new(),
        }
    }

    fn print(&self) {
        let stats = |v: &[f64]| {
            let mut v = v.to_vec();
            v.sort_by(f64::total_cmp);
            let median = v.get(v.len() / 2).copied().unwrap_or(f64::NAN);
            let max = v.last().copied().unwrap_or(f64::NAN);
            (v.len(), median, max)
        };
        let (n, ack_median, ack_max) = stats(&self.ack_ms);
        let (_, act_median, act_max) = stats(&self.act_ms);
        println!(
            "timing: {} n={n} hook ack (post to ack) median {ack_median:.1} ms max {ack_max:.1} ms; act to done median {act_median:.1} ms max {act_max:.1} ms",
            self.name
        );
    }
}

/// Runs one act, checks its reply reads as the desktop reads it, and records its times.
fn act(input: &Input, command: Value, timings: Option<&mut Timings>) -> Value {
    let started = Instant::now();
    let reply = input.act(&command, &identity);
    let wall = started.elapsed().as_secs_f64() * 1000.0;
    let json = reply.json(1);
    assert!(
        encode(&json, Platform::Windows).is_some(),
        "the desktop would refuse {json}"
    );
    if let (Some(timings), "done") = (timings, reply.outcome) {
        let (Some(post), Some(ack)) = (reply.post_t, reply.ack_t) else {
            panic!("a done step must carry postT and ackT: {json}");
        };
        timings.ack_ms.push(ack - post);
        timings.act_ms.push(wall);
    }
    json
}

fn untagged(events: &[INPUT]) {
    // SAFETY: fully built INPUT records.
    let sent = unsafe { SendInput(events, std::mem::size_of::<INPUT>() as i32) };
    assert_eq!(sent as usize, events.len(), "SendInput was blocked");
}

fn untagged_move(dx: i32, dy: i32) {
    untagged(&[INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx,
                dy,
                dwFlags: MOUSEEVENTF_MOVE,
                ..Default::default()
            },
        },
    }]);
}

fn untagged_key(vk: u16) {
    let key = |flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(vk),
                dwFlags: flags,
                ..Default::default()
            },
        },
    };
    untagged(&[key(KEYBD_EVENT_FLAGS(0)), key(KEYEVENTF_KEYUP)]);
}

static BARE_CALLS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

unsafe extern "system" fn bare_proc(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    BARE_CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    // SAFETY: passes the event on.
    unsafe { CallNextHookEx(None, code, w, l) }
}

/// Diagnosis only: a second keyboard hook with nothing in it, on its own thread, while the test
/// posts one untagged key. Returns how often it was called.
fn bare_keyboard_hook_calls() -> u64 {
    let (send, recv) = mpsc::channel();
    let thread = std::thread::spawn(move || {
        // SAFETY: one hook and a short message loop on this thread.
        unsafe {
            let mut msg = MSG::default();
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            let hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(bare_proc), None, 0);
            send.send((GetCurrentThreadId(), hook.is_ok())).unwrap();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                DispatchMessageW(&msg);
            }
            if let Ok(hook) = hook {
                let _ = UnhookWindowsHookEx(hook);
            }
        }
    });
    let (id, installed) = recv.recv().unwrap();
    println!("hooks: bare keyboard hook installed {installed}");
    std::thread::sleep(Duration::from_millis(100));
    untagged_key(keys::VK_SHIFT);
    std::thread::sleep(Duration::from_millis(300));
    // SAFETY: ends the diagnosis thread's loop.
    unsafe {
        let _ = PostThreadMessageW(id, WM_QUIT, WPARAM(0), LPARAM(0));
    }
    let _ = thread.join();
    BARE_CALLS.swap(0, std::sync::atomic::Ordering::Relaxed)
}

fn next_event(events: &Receiver<Event>, within: Duration) -> Option<Event> {
    events.recv_timeout(within).ok()
}

fn drain(events: &Receiver<Event>) {
    while events.try_recv().is_ok() {}
}

/// Waits until the hooks report quiet again after the test's own untagged input.
fn wait_quiet(hooks: &Hooks) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !hooks.quiet() {
        assert!(Instant::now() < deadline, "the hooks never went quiet");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn wait_until(what: &str, check: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_millis(1000);
    while !check() {
        assert!(Instant::now() < deadline, "{what} never happened");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
#[ignore = "needs an interactive desktop: set PERSI_JARVIS_DESKTOP_E2E=1 and run with --ignored"]
fn acts_in_a_scratch_window_with_the_takeover_rule() {
    require_desktop();
    let s = scratch();
    // Diagnosis: whether this desktop calls a keyboard hook at all before the helper registers
    // its own hooks and Raw Input.
    std::thread::sleep(Duration::from_millis(300));
    println!(
        "hooks: before install, a bare keyboard hook saw {} calls for one key",
        bare_keyboard_hook_calls()
    );
    {
        // Diagnosis: the helper's hooks without the Raw Input channel.
        let (plain, _events) = Hooks::install_with(false).expect("both low level hooks install");
        std::thread::sleep(Duration::from_millis(100));
        untagged_key(keys::VK_SHIFT);
        std::thread::sleep(Duration::from_millis(300));
        println!(
            "hooks: without Raw Input {:?} (keyboard, mouse, tagged, raw calls), raw {}",
            plain.calls(),
            plain.raw_input()
        );
    }
    println!(
        "hooks: after those hooks, a bare keyboard hook saw {} calls for one key",
        bare_keyboard_hook_calls()
    );
    let (hooks, events) = Hooks::install().expect("both low level hooks install");
    let hooks = Arc::new(hooks);
    println!("hooks: raw input escape channel {}", hooks.raw_input());
    let input = Arc::new(Input::new(hooks.clone()));
    input.set_field_reader(Box::new(persi_live_control::uia::focused_text_len));
    let mut moves = Timings::new("move");
    let mut clicks = Timings::new("click");
    let mut typing = Timings::new("type run");
    let mut presses = Timings::new("press");

    // Bring the scratch window in front with a click on its own title bar if Windows refused.
    std::thread::sleep(Duration::from_millis(300));
    if unsafe { GetForegroundWindow() } != s.window {
        let (x, y) = s.caption();
        let reply = act(
            &input,
            json!({"verb":"click","x":x,"y":y,"button":"left","count":1}),
            None,
        );
        assert_eq!(reply["outcome"], "done", "{reply}");
        wait_until("the scratch window in front", || unsafe {
            GetForegroundWindow() == s.window
        });
    }

    // First one key and one move, with the hooks' counts, so a missed acknowledgement says
    // which hook stayed silent.
    let reply = act(&input, json!({"verb":"press","keys":["end"]}), None);
    println!(
        "hooks: after a key {:?} (keyboard, mouse, tagged, raw calls), reply {reply}",
        hooks.calls()
    );
    let first = s.point(0.5, 0.5);
    s.assert_owns(first);
    let (x, y) = at(first);
    let moved = act(&input, json!({"verb":"move","x":x,"y":y}), None);
    println!(
        "hooks: after a move {:?} (keyboard, mouse, tagged, raw calls), reply {moved}",
        hooks.calls()
    );
    let again = act(&input, json!({"verb":"press","keys":["end"]}), None);
    println!(
        "hooks: after a second key {:?} (keyboard, mouse, tagged, raw calls), reply {again}",
        hooks.calls()
    );
    untagged_key(keys::VK_SHIFT);
    std::thread::sleep(Duration::from_millis(100));
    println!(
        "hooks: after an untagged key {:?} (keyboard, mouse, tagged, raw calls)",
        hooks.calls()
    );
    println!(
        "hooks: keyboard procedure entries {}; a second, bare keyboard hook saw {}",
        Hooks::keyboard_entries(),
        bare_keyboard_hook_calls()
    );
    wait_quiet(&hooks);
    assert_eq!(moved["outcome"], "done", "{moved}");
    assert_eq!(again["outcome"], "done", "{again}");
    assert_eq!(reply["outcome"], "done", "{reply}");

    // Move: 24 points inside the edit, each read back within 1 px.
    for i in 0..24 {
        let p = s.point(
            0.1 + 0.8 * f64::from(i % 6) / 5.0,
            0.2 + 0.6 * f64::from(i / 6) / 3.0,
        );
        s.assert_owns(p);
        let (x, y) = at(p);
        let reply = act(&input, json!({"verb":"move","x":x,"y":y}), Some(&mut moves));
        assert_eq!(reply["outcome"], "done", "{reply}");
        let now = persi_live_control::input::cursor().unwrap();
        assert!(
            (now.0 - p.0).abs() <= 1 && (now.1 - p.1).abs() <= 1,
            "pointer at {now:?}, wanted {p:?}"
        );
    }

    // Click: focuses the edit.
    for _ in 0..3 {
        let p = s.point(0.5, 0.5);
        s.assert_owns(p);
        let (x, y) = at(p);
        let reply = act(
            &input,
            json!({"verb":"click","x":x,"y":y,"button":"left","count":1}),
            Some(&mut clicks),
        );
        assert_eq!(reply["outcome"], "done", "{reply}");
    }
    wait_until("focus in the edit", || s.focus() == s.edit);

    // Type: Unicode text, a surrogate pair and a line break, run by run.
    s.set_text("");
    let text = "Persi Jarvis types é, ü, 日本 and \u{1F600}\nline two";
    s.assert_owns(s.point(0.5, 0.5));
    // Several runs in one act: postT is the first run and ackT the last, so it is timed apart.
    let started = Instant::now();
    let reply = act(&input, json!({"verb":"type","text":text}), None);
    println!(
        "timing: type of {} UTF-16 units in {} runs, act to done {:.1} ms",
        text.encode_utf16().count(),
        keys::plan(text).len(),
        started.elapsed().as_secs_f64() * 1000.0
    );
    assert_eq!(reply["outcome"], "done", "{reply}");
    wait_until("the typed text", || s.text() == text.replace('\n', "\r\n"));
    // Each run on its own, for the per-run times.
    for word in [
        "alpha ", "beta ", "gamma ", "delta ", "epsilon ", "zeta ", "eta ", "theta ",
    ] {
        let reply = act(
            &input,
            json!({"verb":"type","text":word}),
            Some(&mut typing),
        );
        assert_eq!(reply["outcome"], "done", "{reply}");
    }

    // Press: End, Backspace, then Shift+Home and Backspace clear the line.
    s.set_text("abc");
    for (keys, want) in [
        (json!(["end"]), "abc"),
        (json!(["backspace"]), "ab"),
        (json!(["shift", "home"]), "ab"),
        (json!(["backspace"]), ""),
    ] {
        s.assert_owns(s.point(0.5, 0.5));
        let reply = act(
            &input,
            json!({"verb":"press","keys":keys}),
            Some(&mut presses),
        );
        assert_eq!(reply["outcome"], "done", "{reply}");
        wait_until("the pressed key's effect", || s.text() == want);
    }
    // A PC has no Command key, and a Tab in typed text moves focus nobody judged.
    let reply = act(&input, json!({"verb":"press","keys":["cmd","c"]}), None);
    assert_eq!(
        (reply["outcome"].as_str(), reply["reason"].as_str()),
        (Some("refused"), Some("no_cmd_key"))
    );
    let reply = act(&input, json!({"verb":"type","text":"a\tb"}), None);
    assert_eq!(
        (reply["outcome"].as_str(), reply["reason"].as_str()),
        (Some("refused"), Some("focus_key_in_text"))
    );

    // Scroll: down 480 px moves the first visible line, and back up returns it.
    let lines: Vec<String> = (1..=200).map(|n| format!("line {n}")).collect();
    s.set_text(&lines.join("\r\n"));
    let before = s.first_line();
    let p = s.point(0.5, 0.5);
    s.assert_owns(p);
    let (x, y) = at(p);
    let reply = act(
        &input,
        json!({"verb":"scroll","x":x,"y":y,"dx":0,"dy":480}),
        None,
    );
    assert_eq!(reply["outcome"], "done", "{reply}");
    wait_until("the edit scrolled down", || s.first_line() > before);
    let down = s.first_line();
    let reply = act(
        &input,
        json!({"verb":"scroll","x":x,"y":y,"dx":0,"dy":-480}),
        None,
    );
    assert_eq!(reply["outcome"], "done", "{reply}");
    wait_until("the edit scrolled up", || s.first_line() < down);
    println!("scroll: 480 px moved the edit by {} lines", down - before);

    // Takeover: untagged input of another program pauses work; work resumes after 1.5 s quiet.
    drain(&events);
    hooks.set_working(
        true,
        persi_live_control::input::cursor().map(|(x, y)| (f64::from(x), f64::from(y))),
    );
    let posted = Instant::now();
    untagged_move(100, 0);
    let seen = next_event(&events, Duration::from_millis(400));
    let confirm_ms = posted.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(
        seen,
        Some(Event::Takeover),
        "the hook did not report the takeover"
    );
    println!("timing: takeover hook confirmation {confirm_ms:.1} ms");
    let p = s.point(0.4, 0.4);
    let (x, y) = at(p);
    let reply = act(&input, json!({"verb":"move","x":x,"y":y}), None);
    assert_eq!(
        (reply["outcome"].as_str(), reply["reason"].as_str()),
        (Some("refused"), Some("paused"))
    );
    let idle = next_event(&events, Duration::from_millis(2500));
    let idle_ms = posted.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(idle, Some(Event::Idle), "work never resumed");
    println!("timing: takeover to idle {idle_ms:.1} ms (rule 1500 ms of quiet)");
    assert!(
        (1450.0..2300.0).contains(&idle_ms),
        "idle came after {idle_ms} ms"
    );
    let reply = act(&input, json!({"verb":"move","x":x,"y":y}), None);
    assert_eq!(reply["outcome"], "done", "{reply}");

    // An injected Escape pauses but never stops: only a physical one counts.
    drain(&events);
    s.assert_owns(p);
    untagged_key(keys::VK_ESCAPE);
    untagged_key(keys::VK_ESCAPE);
    let mut seen = Vec::new();
    while let Some(e) = next_event(&events, Duration::from_millis(500)) {
        seen.push(e);
    }
    assert!(
        seen.contains(&Event::Takeover),
        "injected Escape must pause: {seen:?}"
    );
    assert!(
        !seen
            .iter()
            .any(|e| matches!(e, Event::Stop(_) | Event::Escape)),
        "injected Escape must not count toward a stop: {seen:?}"
    );
    let _ = next_event(&events, Duration::from_millis(2500));
    wait_quiet(&hooks);
    hooks.set_working(false, None);

    // Hold Shift and the left button, then cancel: both read up again and nothing is held.
    s.assert_owns(p);
    assert!(input.hold_key(keys::Key {
        vk: keys::VK_SHIFT,
        extended: false
    }));
    assert!(input.hold_button(Button::Left));
    let shift = Held::Key {
        vk: keys::VK_SHIFT,
        extended: false,
    };
    let left = Held::Button(Button::Left);
    assert!(
        Input::reads_down(shift) && Input::reads_down(left),
        "the holds did not take"
    );
    assert_eq!(input.held(), ["button:left", "key:16"]);
    let started = Instant::now();
    let released = input.cancel();
    println!(
        "timing: release of 2 held inputs {:.1} ms",
        started.elapsed().as_secs_f64() * 1000.0
    );
    assert!(released.released, "{released:?}");
    assert!(input.held().is_empty());
    assert!(!Input::reads_down(shift) && !Input::reads_down(left));
    assert!(encode(&released.json(9), Platform::Windows).is_some());

    // Cancel mid-text: typing stops between runs and says the effect is uncertain.
    wait_quiet(&hooks);
    s.set_text("");
    let p = s.point(0.5, 0.5);
    s.assert_owns(p);
    let long = "0123456789abcdef".repeat(30);
    let typer = {
        let input = input.clone();
        let long = long.clone();
        std::thread::spawn(move || input.act(&json!({"verb":"type","text":long}), &identity))
    };
    std::thread::sleep(Duration::from_millis(250));
    let started = Instant::now();
    let cancelled = input.cancel();
    let cancel_ms = started.elapsed().as_secs_f64() * 1000.0;
    let reply = typer.join().unwrap();
    println!("timing: cancel during type {cancel_ms:.1} ms");
    assert!(cancelled.stopped && cancelled.released, "{cancelled:?}");
    assert_eq!(
        (reply.outcome, reply.reason.as_deref()),
        ("unknown_effect", Some("cancelled"))
    );
    std::thread::sleep(Duration::from_millis(100));
    let typed = s.text().len();
    assert!(
        typed > 0 && typed < long.len(),
        "typed {typed} of {}",
        long.len()
    );

    // A stop ends the session: held input is released and no act posts again.
    assert!(input.hold_key(keys::Key {
        vk: keys::VK_SHIFT,
        extended: false
    }));
    let stop = input.stop();
    assert!(stop.released && !Input::reads_down(shift), "{stop:?}");
    assert!(encode(&stop.stop_event("escape"), Platform::Windows).is_some());
    let reply = act(&input, json!({"verb":"move","x":x,"y":y}), None);
    assert_eq!(reply["outcome"], "stopped");

    for t in [&moves, &clicks, &typing, &presses] {
        t.print();
        assert!(
            t.ack_ms.iter().all(|&ms| (0.0..=400.0).contains(&ms)),
            "{}: an acknowledgement outside 0 to 400 ms: {:?}",
            t.name,
            t.ack_ms
        );
    }
    assert_eq!(hooks::tagged(hooks::tag(1)), Some(1));
    drop(input);
    s.close();
}
