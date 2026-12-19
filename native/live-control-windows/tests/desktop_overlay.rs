//! The Persi mark, ink and pill on a real Windows desktop, hidden from capture (increment 1954,
//! T-07, AC-07).
//!
//! Run on Windows with an interactive session:
//! `PERSI_JARVIS_DESKTOP_E2E=1 cargo test --test desktop_overlay -- --ignored --test-threads=1`
//!
//! Each test fails, never passes, when the flag, the interactive session or a frame is missing
//! (D-14). The tests draw only their own windows. They send no input: the pill's buttons are
//! clicked by posting the button message to the pill window itself.

#![cfg(windows)]

use persi_live_control::capture::{self, Capturer, Frame};
use persi_live_control::displays::{self, Display, Rect};
use persi_live_control::mask::{self, Policy};
use persi_live_control::overlay::{
    self, EXCLUDE_FROM_CAPTURE, Kind, Overlay, OverlayEvent, ink::Ink, pill,
};
use serde_json::json;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Dwm::DwmFlush;
use windows::Win32::Graphics::Gdi::CreateSolidBrush;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSGetActiveConsoleSessionId};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_READOBJECTS, OpenInputDesktop,
};
use windows::Win32::System::Threading::GetCurrentProcessId;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetForegroundWindow, GetMessageW, LWA_ALPHA,
    MSG, PostMessageW, PostQuitMessage, RegisterClassW, SW_SHOWNOACTIVATE,
    SetLayeredWindowAttributes, SetWindowDisplayAffinity, ShowWindow, TranslateMessage,
    WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WINDOW_EX_STYLE, WM_CLOSE, WM_DESTROY, WM_LBUTTONUP,
    WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    WS_POPUP,
};
use windows::core::PCWSTR;

/// Fails unless the flag is set, the process has an interactive session and input desktop, the
/// process reads physical pixels and Windows Graphics Capture exists.
fn desktop() {
    assert_eq!(
        std::env::var("PERSI_JARVIS_DESKTOP_E2E").as_deref(),
        Ok("1"),
        "set PERSI_JARVIS_DESKTOP_E2E=1 on a Windows desktop to run this test"
    );
    let mut session = 0u32;
    // SAFETY: out pointer to a local.
    unsafe { ProcessIdToSessionId(GetCurrentProcessId(), &mut session) }
        .expect("the session of this process");
    // SAFETY: no arguments.
    let console = unsafe { WTSGetActiveConsoleSessionId() };
    println!("desktop: session {session}, console session {console}");
    assert_ne!(session, 0, "session 0 has no interactive desktop");
    // SAFETY: the handle is closed at once.
    let input = unsafe { OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS) }
        .expect("this session has no input desktop");
    // SAFETY: a handle from OpenInputDesktop.
    unsafe { CloseDesktop(input) }.expect("close the input desktop");
    assert!(displays::per_monitor_aware(), "not Per-Monitor V2 aware");
    assert!(capture::supported(), "no Windows Graphics Capture here");
}

/// A solid topmost window the test owns, on its own thread. `layered` makes it a layered window
/// like the overlays, but without their capture exclusion: the positive control.
struct Scratch {
    hwnd: isize,
    thread: Option<std::thread::JoinHandle<()>>,
}

unsafe extern "system" fn scratch_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if msg == WM_DESTROY {
        // SAFETY: called on the window's own thread.
        unsafe { PostQuitMessage(0) };
        return LRESULT(0);
    }
    // SAFETY: the default procedure for every other message.
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}

impl Scratch {
    fn new(rect: Rect, rgb: u32, layered: bool) -> Scratch {
        static COUNT: AtomicU32 = AtomicU32::new(0);
        let n = COUNT.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = std::sync::mpsc::channel();
        let thread = std::thread::spawn(move || {
            // SAFETY: class and window creation with locals that outlive the calls; the message
            // loop runs until WM_DESTROY.
            unsafe {
                let instance = GetModuleHandleW(None).expect("module");
                let name: Vec<u16> = format!("PersiJarvisOverlayScratch{n}\0")
                    .encode_utf16()
                    .collect();
                let bgr = ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff);
                let class = WNDCLASSW {
                    lpfnWndProc: Some(scratch_proc),
                    hInstance: instance.into(),
                    lpszClassName: PCWSTR(name.as_ptr()),
                    hbrBackground: CreateSolidBrush(COLORREF(bgr)),
                    ..Default::default()
                };
                assert_ne!(RegisterClassW(&class), 0, "register the scratch class");
                let mut ex = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                if layered {
                    ex |= WS_EX_LAYERED;
                }
                let hwnd = CreateWindowExW(
                    ex,
                    PCWSTR(name.as_ptr()),
                    PCWSTR(name.as_ptr()),
                    WS_POPUP,
                    rect.left,
                    rect.top,
                    rect.width(),
                    rect.height(),
                    None,
                    None,
                    Some(instance.into()),
                    None,
                )
                .expect("create the scratch window");
                if layered {
                    SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA)
                        .expect("make it opaque");
                }
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                tx.send(hwnd.0 as isize).expect("send the handle");
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        });
        let hwnd = rx.recv().expect("the scratch window");
        settle();
        Scratch {
            hwnd,
            thread: Some(thread),
        }
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        // SAFETY: a window this test owns; its thread ends its loop on WM_DESTROY.
        let _ = unsafe {
            PostMessageW(
                Some(HWND(self.hwnd as *mut _)),
                WM_CLOSE,
                WPARAM(0),
                LPARAM(0),
            )
        };
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

fn settle() {
    for _ in 0..3 {
        // SAFETY: no arguments.
        let _ = unsafe { DwmFlush() };
    }
}

fn primary() -> Display {
    displays::list()
        .into_iter()
        .next()
        .expect("at least one display")
}

fn near(px: [u8; 4], rgb: u32, tolerance: i32) -> bool {
    let want = [
        (rgb & 0xff) as i32,
        ((rgb >> 8) & 0xff) as i32,
        ((rgb >> 16) & 0xff) as i32,
    ];
    (0..3).all(|i| (i32::from(px[i]) - want[i]).abs() <= tolerance)
}

const TEAL: u32 = 0x208080;
const ORANGE: u32 = 0xF08020;

/// A fresh frame of the screen as it is now, with nothing masked: only the windows' own
/// capture exclusion can keep them out.
fn frame(display: &Display) -> Frame {
    frame_with(display, Policy::default())
}

/// A fresh frame with `policy` masking.
fn frame_with(display: &Display, policy: Policy) -> Frame {
    settle();
    let mut c = Capturer::new(display.clone(), policy).expect("start capture");
    let seq = c.seq();
    // A frame composed after every overlay was up, or the first one when nothing changed.
    c.grab_after(seq, Duration::from_millis(300))
        .or_else(|_| c.grab())
        .expect("a frame")
}

/// Pixels in `rect` that are not the background (the control window aside).
fn foreign(f: &Frame, rect: Rect, except: Rect) -> usize {
    let r = rect.intersect(&f.bounds);
    let mut n = 0;
    for y in r.top..r.bottom {
        for x in r.left..r.right {
            if except.contains(x, y) {
                continue;
            }
            if !near(f.pixel(x, y).expect("on the frame"), TEAL, 3) {
                n += 1;
            }
        }
    }
    n
}

fn wire(v: serde_json::Value) -> Ink {
    Ink::from_wire(&v).expect("a valid ink request")
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

fn stats(mut v: Vec<f64>) -> (f64, f64) {
    v.sort_by(|a, b| a.total_cmp(b));
    let median = v[v.len() / 2];
    let p95 = v[((v.len() as f64 * 0.95).ceil() as usize).min(v.len()) - 1];
    (median, p95)
}

#[test]
#[ignore = "needs a Windows desktop: PERSI_JARVIS_DESKTOP_E2E=1, --ignored"]
fn the_mark_ink_and_pill_show_on_screen_and_never_in_a_frame() {
    desktop();
    let display = primary();
    let b = display.bounds;
    let background = Scratch::new(b, TEAL, false);
    // Positive control: a layered topmost window without the exclusion shows in the frame.
    let control_rect = Rect::new(b.left + 20, b.top + 20, 60, 40);
    let control = Scratch::new(control_rect, ORANGE, true);
    // SAFETY: no arguments.
    let front = unsafe { GetForegroundWindow() };

    let o = Overlay::start().expect("start the overlays");
    let map = display.frame_map();
    let pill_shown = o.pill(&display, "working", None).expect("pill");
    let target = (b.left + 520, b.top + 300);
    let flight = o.fly(&display, target, false).expect("fly");
    assert!(flight.landed, "the mark did not land");
    let marks = [
        wire(
            json!({"shape": "highlight", "geometry": {"x": 300, "y": 120, "w": 160, "h": 60},
            "label": "Save"}),
        ),
        wire(json!({"shape": "point", "geometry": {"x": 700, "y": 200}, "label": "Here"})),
        wire(
            json!({"shape": "circle", "geometry": {"x": 200, "y": 400, "r": 50},
            "colour": "red"}),
        ),
        wire(
            json!({"shape": "arrow", "geometry": {"x1": 600, "y1": 500, "x2": 760, "y2": 420},
            "colour": "blue"}),
        ),
    ];
    let mut inks = Vec::new();
    for m in &marks {
        inks.push(o.ink(&display, &map, m).expect("ink").expect("drawn"));
    }
    println!(
        "overlay: pill {:.1} ms, mark shown {:.1} ms and landed after {:.1} ms, ink {:?} ms",
        ms(pill_shown.took),
        ms(flight.shown),
        ms(flight.took),
        inks.iter()
            .map(|i| (ms(i.took) * 10.0).round() / 10.0)
            .collect::<Vec<_>>()
    );

    // Every overlay is up, topmost, excluded from capture and never activated.
    let windows = o.windows();
    assert_eq!(windows.len(), 1 + marks.len() + 1, "{windows:?}");
    for w in &windows {
        assert!(w.visible, "{w:?} is not visible");
        assert_eq!(w.affinity, EXCLUDE_FROM_CAPTURE, "{w:?} would be captured");
        let ex = WINDOW_EX_STYLE(w.ex_style);
        for want in [
            WS_EX_LAYERED,
            WS_EX_TOPMOST,
            WS_EX_NOACTIVATE,
            WS_EX_TOOLWINDOW,
        ] {
            assert!(ex.contains(want), "{w:?} lacks {want:?}");
        }
        let through = ex.contains(WS_EX_TRANSPARENT);
        assert_eq!(
            through,
            w.kind != Kind::Pill,
            "{w:?}: clicks pass through only mark and ink"
        );
        assert!(!w.rect.is_empty());
    }
    let mark_rect = windows.iter().find(|w| w.kind == Kind::Mark).unwrap().rect;
    assert_eq!(mark_rect, flight.rect, "the mark parked where it said");
    assert!(
        mark_rect.right <= target.0,
        "the mark parks on the left of its target"
    );
    // SAFETY: no arguments.
    assert_eq!(
        unsafe { GetForegroundWindow() },
        front,
        "an overlay took the foreground"
    );

    // The frame shows the background and the control, and no overlay pixel.
    let f = frame(&display);
    let (cx, cy) = (control_rect.left + 30, control_rect.top + 20);
    assert!(
        near(f.pixel(cx, cy).unwrap(), ORANGE, 3),
        "the control window is missing from the frame: {:?}",
        f.pixel(cx, cy)
    );
    let mut checked = 0;
    for w in &windows {
        let n = foreign(&f, w.rect, control_rect);
        assert_eq!(n, 0, "{:?} left {n} pixels in the frame", w.kind);
        checked += w.rect.intersect(&f.bounds).area();
    }
    println!(
        "overlay: {} windows, {checked} pixels under them checked, none in the frame",
        windows.len()
    );

    // The mask leaves the overlays alone: Windows already keeps them out, so a mask naming them
    // must not black out what they point at.
    let hwnds: Vec<isize> = windows.iter().map(|w| w.hwnd).collect();
    let named = Policy {
        windows: hwnds.clone(),
        ..Policy::default()
    };
    assert!(mask::protected_rects(&named).is_empty());
    assert!(
        !mask::protected_rects(&Policy {
            windows: vec![control.hwnd],
            ..Policy::default()
        })
        .is_empty()
    );
    let f = frame_with(&display, named);
    assert!(f.masked.is_empty(), "{:?}", f.masked);
    for w in &windows {
        assert_eq!(
            foreign(&f, w.rect, control_rect),
            0,
            "{:?} was masked black",
            w.kind
        );
    }

    // Positive control on the overlays' own drawing: with the exclusion lifted, the pill and the
    // highlight do show in a frame. Then it is put back.
    let pill_w = windows.iter().find(|w| w.kind == Kind::Pill).unwrap();
    let ink_w = windows.iter().find(|w| w.hwnd == inks[0].hwnd).unwrap();
    for w in [pill_w, ink_w] {
        // SAFETY: a window of this process.
        unsafe { SetWindowDisplayAffinity(HWND(w.hwnd as *mut _), WDA_NONE) }
            .expect("lift the exclusion");
    }
    let f = frame(&display);
    let pill_px = foreign(&f, pill_w.rect, control_rect);
    let ink_px = foreign(&f, ink_w.rect, control_rect);
    println!(
        "overlay: with the exclusion lifted, the pill shows {pill_px} of {} pixels and the \
         highlight {ink_px} of {}",
        pill_w.rect.area(),
        ink_w.rect.area()
    );
    assert!(
        pill_px as i64 > pill_w.rect.area() / 2,
        "the pill drew too little"
    );
    assert!(ink_px > 200, "the highlight drew too little");
    for w in [pill_w, ink_w] {
        // SAFETY: a window of this process.
        unsafe { SetWindowDisplayAffinity(HWND(w.hwnd as *mut _), WDA_EXCLUDEFROMCAPTURE) }
            .expect("restore the exclusion");
        assert_eq!(overlay::affinity(w.hwnd), EXCLUDE_FROM_CAPTURE);
    }
    let f = frame(&display);
    assert_eq!(
        foreign(&f, pill_w.rect, control_rect),
        0,
        "the pill stayed in frames"
    );
    drop(o);
    settle();
    drop((control, background));
}

#[test]
#[ignore = "needs a Windows desktop: PERSI_JARVIS_DESKTOP_E2E=1, --ignored"]
fn the_pill_buttons_send_stop_and_microphone() {
    desktop();
    let display = primary();
    let o = Overlay::start().expect("start the overlays");
    let shown = o.pill(&display, "listening", None).expect("pill");
    let (_, layout) = pill::render("listening", None, display.scale(), &overlay::gdi_text);
    assert_eq!(
        (shown.rect.width() as u32, shown.rect.height() as u32),
        (layout.width, layout.height)
    );
    // Bottom centre of the work area.
    let w = display.work;
    assert!(shown.rect.bottom < w.bottom && shown.rect.top > w.top);
    let mid = shown.rect.left + shown.rect.width() / 2;
    assert!((mid - (w.left + w.width() / 2)).abs() <= 1);
    let click = |x: f64, y: f64| {
        let lparam = ((y as i32 & 0xffff) << 16) | (x as i32 & 0xffff);
        // SAFETY: posts a button message to the helper's own pill window; no input is sent.
        unsafe {
            PostMessageW(
                Some(HWND(shown.hwnd as *mut _)),
                WM_LBUTTONUP,
                WPARAM(0),
                LPARAM(lparam as isize),
            )
        }
        .expect("post the click");
    };
    let (sl, st, sw, sh) = layout.stop;
    click(sl + sw / 2.0, st + sh / 2.0);
    assert_eq!(
        o.events().recv_timeout(Duration::from_secs(1)),
        Ok(OverlayEvent::Stop)
    );
    let (mx, my, _) = layout.mic;
    click(mx, my);
    assert_eq!(
        o.events().recv_timeout(Duration::from_secs(1)),
        Ok(OverlayEvent::Microphone)
    );
    // A click on the words is no button.
    click(layout.text_x + 2.0, f64::from(layout.height) / 2.0);
    assert!(o.events().recv_timeout(Duration::from_millis(300)).is_err());
    o.hide_pill();
    assert!(o.windows().is_empty(), "the pill is still up");
}

#[test]
#[ignore = "needs a Windows desktop: PERSI_JARVIS_DESKTOP_E2E=1, --ignored"]
fn ink_fades_after_six_seconds_unless_it_stays() {
    desktop();
    let display = primary();
    let map = display.frame_map();
    let o = Overlay::start().expect("start the overlays");
    let brief = o
        .ink(
            &display,
            &map,
            &wire(json!({"shape": "point", "geometry": {"x": 100, "y": 100}})),
        )
        .expect("ink")
        .expect("drawn");
    let kept = o
        .ink(
            &display,
            &map,
            &wire(
                json!({"shape": "path", "geometry": {"strokes": [[{"x": 300, "y": 300},
                {"x": 400, "y": 340}, {"x": 420, "y": 420}]]}, "colour": "green", "width": 6,
                "stay": true}),
            ),
        )
        .expect("ink")
        .expect("drawn");
    let born = Instant::now();
    let alpha = |hwnd: isize| {
        o.windows()
            .into_iter()
            .find(|w| w.hwnd == hwnd)
            .map(|w| w.alpha)
    };
    std::thread::sleep(Duration::from_millis(5500).saturating_sub(born.elapsed()));
    assert_eq!(alpha(brief.hwnd), Some(255), "faded before 6 s");
    std::thread::sleep(Duration::from_millis(6200).saturating_sub(born.elapsed()));
    let mid = alpha(brief.hwnd);
    assert!(mid.is_some_and(|a| a < 255), "not fading at 6.2 s: {mid:?}");
    std::thread::sleep(Duration::from_millis(7000).saturating_sub(born.elapsed()));
    assert_eq!(alpha(brief.hwnd), None, "still up after 6.4 s");
    assert_eq!(alpha(kept.hwnd), Some(255), "a mark with stay faded");
    o.clear_ink();
    assert!(o.windows().is_empty(), "clear left ink up");
}

#[test]
#[ignore = "needs a Windows desktop: PERSI_JARVIS_DESKTOP_E2E=1, --ignored"]
fn overlay_show_time() {
    desktop();
    let display = primary();
    let b = display.bounds;
    let map = display.frame_map();
    let o = Overlay::start().expect("start the overlays");
    let (mut pills, mut inks, mut shown, mut landed) = (vec![], vec![], vec![], vec![]);
    let states = ["listening", "thinking", "working", "waiting", "done"];
    for i in 0..20 {
        pills.push(ms(o
            .pill(&display, states[i % states.len()], None)
            .expect("pill")
            .took));
        let x = 100 + (i as i32 * 37) % 800;
        inks.push(ms(o
            .ink(
                &display,
                &map,
                &wire(json!({"shape": "highlight",
                    "geometry": {"x": x, "y": 200, "w": 120, "h": 40}})),
            )
            .expect("ink")
            .expect("drawn")
            .took));
        let to = if i % 2 == 0 {
            (b.left + 800, b.top + 500)
        } else {
            (b.left + 200, b.top + 200)
        };
        let f = o.fly(&display, to, i % 3 == 0).expect("fly");
        assert!(f.landed);
        shown.push(ms(f.shown));
        landed.push(ms(f.took));
    }
    let (pm, pp) = stats(pills);
    let (im, ip) = stats(inks);
    let (sm, sp) = stats(shown);
    let (lm, lp) = stats(landed);
    println!(
        "overlay timing (n=20, call to composed on screen): pill median {pm:.1} p95 {pp:.1} ms; \
         ink median {im:.1} p95 {ip:.1} ms; mark shown median {sm:.1} p95 {sp:.1} ms; \
         flight landed median {lm:.1} p95 {lp:.1} ms"
    );
    assert!(lp < 1000.0, "a flight took longer than 0.75 s plus a frame");
}
