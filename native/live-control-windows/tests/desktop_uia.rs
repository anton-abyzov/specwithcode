//! T-06 on a real Windows desktop: read the elements of a scratch window this test creates through
//! UI Automation, keep its password field out of them, and use one element each way: press a
//! checkbox and a button, type into a field, focus it.
//!
//! It needs an interactive desktop, so it is ignored by a plain `cargo test`. The CI step runs it
//! with `PERSI_JARVIS_DESKTOP_E2E=1` and `--ignored`, and it fails, never passes, when the flag,
//! the interactive session or the input desktop is missing (increment 1954, D-14). It posts no
//! input at all: every step goes through UI Automation patterns on its own window.
#![cfg(windows)]

use persi_live_control::protocol::{Platform, encode};
use persi_live_control::uia::{Element, MAX_ELEMENTS, MAX_NAME, Table, Uia};
use serde_json::{Value, json};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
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
use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
use windows::Win32::UI::WindowsAndMessaging::{
    BS_AUTOCHECKBOX, BS_PUSHBUTTON, CreateWindowExW, DefWindowProcW, DispatchMessageW,
    ES_AUTOHSCROLL, ES_PASSWORD, GUITHREADINFO, GetGUIThreadInfo, GetMessageW, GetWindowRect,
    HMENU, MSG, PostMessageW, PostQuitMessage, RegisterClassW, SendMessageW, SetWindowTextW,
    TranslateMessage, WINDOW_EX_STYLE, WINDOW_STYLE, WM_APP, WM_CLOSE, WM_COMMAND, WM_DESTROY,
    WM_GETTEXT, WM_GETTEXTLENGTH, WNDCLASSW, WS_BORDER, WS_CHILD, WS_EX_TOPMOST,
    WS_OVERLAPPEDWINDOW, WS_TABSTOP, WS_VISIBLE,
};
use windows::core::{PCWSTR, w};

const FLAG: &str = "PERSI_JARVIS_DESKTOP_E2E";
const BM_GETCHECK: u32 = 0x00F0;
const BST_CHECKED: isize = 1;
const BN_CLICKED: usize = 0;
const COUNT_ID: usize = 101;
const FOCUS_PASSWORD: u32 = WM_APP + 1;
const SECRET: &str = "hunter2-never-listed";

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
        println!(
            "desktop: session {session}, active console session {}",
            WTSGetActiveConsoleSessionId()
        );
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
        assert_eq!(String::from_utf16_lossy(&name[..end]), "Default");
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
}

#[derive(Clone, Copy)]
struct Scratch {
    window: HWND,
    count: HWND,
    check: HWND,
    field: HWND,
    password: HWND,
    thread: u32,
}

// SAFETY: window handles are plain identifiers, usable from any thread for these calls.
unsafe impl Send for Scratch {}

thread_local! {
    static PRESSES: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    static PASSWORD: std::cell::Cell<isize> = const { std::cell::Cell::new(0) };
}

unsafe extern "system" fn scratch_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: standard window procedure work on this thread's own windows.
    unsafe {
        match msg {
            WM_COMMAND if w.0 & 0xffff == COUNT_ID && (w.0 >> 16) == BN_CLICKED => {
                let n = PRESSES.with(|p| {
                    p.set(p.get() + 1);
                    p.get()
                });
                let label: Vec<u16> = format!("Pressed {n}").encode_utf16().chain([0]).collect();
                let _ = SetWindowTextW(HWND(l.0 as *mut _), PCWSTR(label.as_ptr()));
                LRESULT(0)
            }
            FOCUS_PASSWORD => {
                let _ = SetFocus(Some(HWND(PASSWORD.with(|p| p.get()) as *mut _)));
                LRESULT(0)
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, w, l),
        }
    }
}

fn child(
    parent: HWND,
    class: PCWSTR,
    text: PCWSTR,
    style: u32,
    rect: (i32, i32, i32, i32),
    id: usize,
) -> HWND {
    // SAFETY: creates one child control of the scratch window on its thread.
    unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class,
            text,
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | WINDOW_STYLE(style),
            rect.0,
            rect.1,
            rect.2,
            rect.3,
            Some(parent),
            Some(HMENU(id as *mut _)),
            Some(GetModuleHandleW(None).unwrap().into()),
            None,
        )
        .unwrap()
    }
}

/// A topmost window with a button, a checkbox, a text field and a password field.
fn scratch() -> Scratch {
    let (send, recv) = mpsc::channel();
    std::thread::spawn(move || {
        // SAFETY: window creation and the message loop on this thread.
        unsafe {
            let module = GetModuleHandleW(None).unwrap();
            let class = WNDCLASSW {
                lpfnWndProc: Some(scratch_proc),
                hInstance: module.into(),
                lpszClassName: w!("PersiJarvisUiaScratch"),
                ..Default::default()
            };
            RegisterClassW(&class);
            let window = CreateWindowExW(
                WS_EX_TOPMOST,
                w!("PersiJarvisUiaScratch"),
                w!("Persi Jarvis elements test"),
                WS_OVERLAPPEDWINDOW | WS_VISIBLE,
                160,
                160,
                520,
                300,
                None,
                None,
                Some(module.into()),
                None,
            )
            .unwrap();
            let count = child(
                window,
                w!("BUTTON"),
                w!("Count"),
                BS_PUSHBUTTON as u32,
                (20, 20, 160, 32),
                COUNT_ID,
            );
            let check = child(
                window,
                w!("BUTTON"),
                w!("Remember"),
                BS_AUTOCHECKBOX as u32,
                (20, 70, 200, 28),
                102,
            );
            let field = child(
                window,
                w!("EDIT"),
                w!(""),
                (WS_BORDER.0) | ES_AUTOHSCROLL as u32,
                (20, 120, 300, 26),
                103,
            );
            let password = child(
                window,
                w!("EDIT"),
                w!(""),
                WS_BORDER.0 | (ES_PASSWORD | ES_AUTOHSCROLL) as u32,
                (20, 170, 300, 26),
                104,
            );
            let secret: Vec<u16> = SECRET.encode_utf16().chain([0]).collect();
            let _ = SetWindowTextW(password, PCWSTR(secret.as_ptr()));
            PASSWORD.with(|p| p.set(password.0 as isize));
            send.send(Scratch {
                window,
                count,
                check,
                field,
                password,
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

fn text(hwnd: HWND) -> String {
    // SAFETY: cross-thread text reads from a window whose thread pumps messages.
    unsafe {
        let len = SendMessageW(hwnd, WM_GETTEXTLENGTH, None, None).0 as usize;
        let mut buf = vec![0u16; len + 1];
        let got = SendMessageW(
            hwnd,
            WM_GETTEXT,
            Some(WPARAM(buf.len())),
            Some(LPARAM(buf.as_mut_ptr() as isize)),
        )
        .0 as usize;
        String::from_utf16_lossy(&buf[..got])
    }
}

fn rect(hwnd: HWND) -> RECT {
    let mut r = RECT::default();
    // SAFETY: a plain geometry read.
    unsafe { GetWindowRect(hwnd, &mut r) }.unwrap();
    r
}

fn find<'a>(table: &'a Table, role: &str, name: Option<&str>) -> &'a Element {
    let found: Vec<&Element> = table
        .elements
        .iter()
        .filter(|e| e.role == role && name.is_none_or(|n| e.name == n))
        .collect();
    assert_eq!(
        found.len(),
        1,
        "one {role} {name:?} in {:?}",
        table.elements
    );
    found[0]
}

fn timed(
    f: impl FnOnce() -> (&'static str, Option<&'static str>),
) -> (&'static str, Option<&'static str>, f64) {
    let started = Instant::now();
    let (outcome, reason) = f();
    (outcome, reason, started.elapsed().as_secs_f64() * 1000.0)
}

#[test]
#[ignore = "needs an interactive desktop: set PERSI_JARVIS_DESKTOP_E2E=1 and run with --ignored"]
fn reads_and_uses_one_element_of_a_scratch_window() {
    require_desktop();
    let s = scratch();
    std::thread::sleep(Duration::from_millis(300));
    let uia = Uia::new().expect("a UI Automation client");

    let started = Instant::now();
    let table = uia.elements(s.window).expect("read the scratch window");
    let read_ms = started.elapsed().as_secs_f64() * 1000.0;
    println!(
        "timing: element read of the scratch window {read_ms:.1} ms, {} elements",
        table.elements.len()
    );
    for e in &table.elements {
        println!(
            "element: {} {:?} {}x{} at {},{}",
            e.role, e.name, e.width, e.height, e.left, e.top
        );
    }
    assert!(!table.elements.is_empty() && table.elements.len() <= MAX_ELEMENTS);

    // The password field and its value are never listed.
    let fields: Vec<&Element> = table
        .elements
        .iter()
        .filter(|e| e.role == "AXTextField")
        .collect();
    assert_eq!(
        fields.len(),
        1,
        "only the plain field is listed: {:?}",
        table.elements
    );
    assert!(table.elements.iter().all(|e| !e.name.contains(SECRET)));
    let field = fields[0];
    let wire: Vec<Value> = table
        .elements
        .iter()
        .map(|e| e.json(&|x, y| (f64::from(x), f64::from(y))))
        .collect();
    assert!(!serde_json::to_string(&wire).unwrap().contains(SECRET));
    for e in &table.elements {
        assert!(e.name.encode_utf16().count() <= MAX_NAME);
    }
    // Rectangles are physical pixels of the controls themselves.
    let count = find(&table, "AXButton", Some("Count"));
    let r = rect(s.count);
    assert!(
        (count.left - r.left).abs() <= 1
            && (count.top - r.top).abs() <= 1
            && (count.width - (r.right - r.left)).abs() <= 1
            && (count.height - (r.bottom - r.top)).abs() <= 1,
        "UI Automation says {count:?}, the window is {r:?}"
    );
    let check = find(&table, "AXCheckBox", Some("Remember"));

    // pressElement on a checkbox: Toggle, then the state reads checked.
    let (outcome, reason, check_ms) = timed(|| uia.press(&table, check.n));
    assert_eq!((outcome, reason), ("done", None));
    // SAFETY: a cross-thread state read.
    let state = unsafe { SendMessageW(s.check, BM_GETCHECK, None, None).0 };
    assert_eq!(state, BST_CHECKED);
    println!("timing: pressElement checkbox act to done {check_ms:.1} ms");

    // pressElement on a button: Invoke, then its label reads the change.
    let (outcome, reason, invoke_ms) = timed(|| uia.press(&table, count.n));
    assert_eq!((outcome, reason), ("done", None));
    assert_eq!(text(s.count), "Pressed 1");
    println!("timing: pressElement button act to done {invoke_ms:.1} ms");

    // typeElement: the Value pattern, read back.
    let (outcome, reason, type_ms) = timed(|| uia.type_into(&table, field.n, "Hello from Persi"));
    assert_eq!((outcome, reason), ("done", None));
    assert_eq!(text(s.field), "Hello from Persi");
    let (outcome, _, _) = timed(|| uia.type_into(&table, field.n, " é \u{1F600}"));
    assert_eq!(outcome, "done");
    assert_eq!(text(s.field), "Hello from Persi é \u{1F600}");
    println!("timing: typeElement act to done {type_ms:.1} ms");
    let (outcome, reason, _) = timed(|| uia.type_into(&table, field.n, "a\tb"));
    assert_eq!((outcome, reason), ("refused", Some("focus_key_in_text")));

    // focusElement: the focus reads back on the field.
    let (outcome, reason, focus_ms) = timed(|| uia.focus(&table, field.n));
    assert_eq!((outcome, reason), ("done", None));
    let mut info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    // SAFETY: reads the scratch thread's focus.
    unsafe { GetGUIThreadInfo(s.thread, &mut info) }.unwrap();
    assert_eq!(info.hwndFocus, s.field);
    println!("timing: focusElement act to done {focus_ms:.1} ms");
    let focused = uia.focused().expect("a focused element");
    assert_eq!(focused.role, "AXTextField");
    assert!(focused.is_text_field && !focused.is_secure);

    // A focused password field is reported secure, with no name, and stays out of the list.
    // SAFETY: asks the scratch thread to focus its own password field.
    unsafe { PostMessageW(Some(s.window), FOCUS_PASSWORD, WPARAM(0), LPARAM(0)) }.unwrap();
    let deadline = Instant::now() + Duration::from_secs(2);
    let secure = loop {
        let f = uia.focused();
        if f.as_ref().is_some_and(|f| f.is_secure) || Instant::now() > deadline {
            break f;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let secure = secure.expect("a focused element");
    assert!(
        secure.is_secure && secure.is_text_field && secure.name.is_empty(),
        "{secure:?}"
    );
    assert!(!secure.json().to_string().contains(SECRET));
    let again = uia.elements(s.window).unwrap();
    assert!(
        again
            .elements
            .iter()
            .all(|e| e.role != "AXTextField" || e.n == field.n)
    );
    assert_eq!(
        text(s.password),
        SECRET,
        "the test's own read, never the helper's"
    );

    // A reply built from these outcomes reads as the desktop reads it.
    for (outcome, reason) in [
        ("done", None),
        ("refused", Some("secure_field")),
        ("unknown_effect", Some("uncertain_effect")),
    ] {
        let mut reply = json!({"id": 2, "op": "act", "outcome": outcome, "t": 1.0});
        if let Some(reason) = reason {
            reply["reason"] = reason.into();
        }
        assert!(encode(&reply, Platform::Windows).is_some(), "{reply}");
    }

    drop(table);
    drop(again);
    // SAFETY: asks the scratch thread to close its window, which ends its loop.
    unsafe {
        let _ = PostMessageW(Some(s.window), WM_CLOSE, WPARAM(0), LPARAM(0));
    }
}
