//! Display capture on a real Windows desktop (increment 1954, T-04, AC-03).
//!
//! Run on Windows with an interactive session:
//! `PERSI_JARVIS_DESKTOP_E2E=1 cargo test --test desktop_capture -- --ignored --test-threads=1`
//!
//! Each test fails, never passes, when the flag, the interactive session or a frame is missing
//! (D-14). The tests draw only their own scratch windows and never send input.

#![cfg(windows)]

use persi_live_control::capture::{self, Capturer, Frame};
use persi_live_control::displays::{self, Display, Rect};
use persi_live_control::mask::{self, Policy};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Dwm::DwmFlush;
use windows::Win32::Graphics::Gdi::CreateSolidBrush;
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppBGRA, IWICImagingFactory,
    WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnDemand,
};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSGetActiveConsoleSessionId};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_READOBJECTS, OpenInputDesktop,
};
use windows::Win32::System::Threading::GetCurrentProcessId;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, HWND_TOPMOST, MSG,
    PostMessageW, PostQuitMessage, RegisterClassW, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SetWindowPos,
    ShowWindow, TranslateMessage, WM_CLOSE, WM_DESTROY, WNDCLASSW, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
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

/// A solid topmost window the test owns, on its own thread with its own message loop.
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
    /// `rgb` as 0xRRGGBB.
    fn new(rect: Rect, rgb: u32) -> Scratch {
        static COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = COUNT.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = std::sync::mpsc::channel();
        let thread = std::thread::spawn(move || {
            // SAFETY: class and window creation with locals that outlive the calls; the message
            // loop runs until WM_DESTROY.
            unsafe {
                let instance = GetModuleHandleW(None).expect("module");
                let name: Vec<u16> = format!("PersiJarvisCaptureScratch{n}\0")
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
                let hwnd = CreateWindowExW(
                    WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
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

    fn handle(&self) -> HWND {
        HWND(self.hwnd as *mut _)
    }

    fn move_to(&self, rect: Rect) {
        // SAFETY: a window this test owns.
        unsafe {
            SetWindowPos(
                self.handle(),
                Some(HWND_TOPMOST),
                rect.left,
                rect.top,
                rect.width(),
                rect.height(),
                SWP_NOACTIVATE,
            )
        }
        .expect("move the scratch window");
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        // SAFETY: a window this test owns; its thread ends its loop on WM_DESTROY.
        let _ = unsafe { PostMessageW(Some(self.handle()), WM_CLOSE, WPARAM(0), LPARAM(0)) };
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// Waits for the compositor to show what was just drawn.
fn settle() {
    for _ in 0..3 {
        // SAFETY: no arguments.
        let _ = unsafe { DwmFlush() };
    }
}

fn primary() -> Display {
    let all = displays::list();
    for d in &all {
        println!(
            "display: {:?} work {:?} dpi {} primary {}",
            d.bounds, d.work, d.dpi, d.primary
        );
    }
    all.into_iter().next().expect("at least one display")
}

fn near(px: [u8; 4], rgb: u32, tolerance: i32) -> bool {
    let want = [
        (rgb & 0xff) as i32,
        ((rgb >> 8) & 0xff) as i32,
        ((rgb >> 16) & 0xff) as i32,
    ];
    (0..3).all(|i| (i32::from(px[i]) - want[i]).abs() <= tolerance)
}

/// Grabs frames until `ok` holds, for up to 3 s; fails the test when no frame does.
fn grab_until(c: &mut Capturer, what: &str, ok: impl Fn(&Frame) -> bool) -> Frame {
    let deadline = Instant::now() + Duration::from_secs(3);
    let mut last = None;
    while Instant::now() < deadline {
        let seq = c.seq();
        match c.grab() {
            Ok(f) if ok(&f) => return f,
            Ok(f) => last = Some(format!("frame {} did not show it", f.seq)),
            Err(e) => last = Some(e.to_string()),
        }
        let _ = c.grab_after(seq, Duration::from_millis(100));
    }
    panic!("no frame showed {what} within 3 s: {last:?}");
}

const MAGENTA: u32 = 0xE614A0;
const GREEN: u32 = 0x18C850;
const RED: u32 = 0xDC1E1E;
const BLUE: u32 = 0x1E50DC;

struct Decoded {
    width: u32,
    height: u32,
    bgra: Vec<u8>,
}

impl Decoded {
    fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        let i = (y * self.width + x) as usize * 4;
        [
            self.bgra[i],
            self.bgra[i + 1],
            self.bgra[i + 2],
            self.bgra[i + 3],
        ]
    }
}

/// Decodes a JPEG with WIC, so the test checks the bytes the desktop would get.
fn decode(jpeg: &[u8]) -> Decoded {
    assert_eq!(&jpeg[..2], &[0xff, 0xd8], "a JPEG starts with SOI");
    assert_eq!(
        &jpeg[jpeg.len() - 2..],
        &[0xff, 0xd9],
        "a JPEG ends with EOI"
    );
    capture::com_init();
    // SAFETY: WIC calls on objects created here; buffers outlive the calls.
    unsafe {
        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)
                .expect("WIC factory");
        let stream = factory.CreateStream().expect("stream");
        stream.InitializeFromMemory(jpeg).expect("stream memory");
        let decoder = factory
            .CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)
            .expect("decoder");
        let frame = decoder.GetFrame(0).expect("frame");
        let (mut w, mut h) = (0, 0);
        frame.GetSize(&mut w, &mut h).expect("size");
        let converter = factory.CreateFormatConverter().expect("converter");
        converter
            .Initialize(
                &frame,
                &GUID_WICPixelFormat32bppBGRA,
                WICBitmapDitherTypeNone,
                None,
                0.0,
                WICBitmapPaletteTypeCustom,
            )
            .expect("convert");
        let mut bgra = vec![0u8; (w * h * 4) as usize];
        converter
            .CopyPixels(std::ptr::null(), w * 4, &mut bgra)
            .expect("pixels");
        Decoded {
            width: w,
            height: h,
            bgra,
        }
    }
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
fn a_frame_shows_a_window_at_its_physical_pixels_without_the_cursor() {
    desktop();
    let display = primary();
    let b = display.bounds;
    let rect = Rect::new(b.left + 101, b.top + 77, 203, 151);
    let window = Scratch::new(rect, MAGENTA);
    let mut c = Capturer::new(display.clone(), Policy::default()).expect("start capture");
    println!(
        "capture: driver {}, first frame {:.1} ms",
        c.driver,
        ms(c.first_frame.expect("first frame"))
    );
    assert!(c.cursor_hidden(), "the cursor is drawn into frames");
    let cy = rect.top + rect.height() / 2;
    let cx = rect.left + rect.width() / 2;
    let f = grab_until(&mut c, "the scratch window", |f| {
        f.pixel(cx, cy).is_some_and(|p| near(p, MAGENTA, 2))
    });
    assert_eq!((f.width, f.height), (b.width() as u32, b.height() as u32));
    // The window's edges sit on its physical pixels, within 1 px.
    let row: Vec<i32> = (b.left..b.right)
        .filter(|&x| f.pixel(x, cy).is_some_and(|p| near(p, MAGENTA, 2)))
        .collect();
    let col: Vec<i32> = (b.top..b.bottom)
        .filter(|&y| f.pixel(cx, y).is_some_and(|p| near(p, MAGENTA, 2)))
        .collect();
    let (l, r) = (row[0], *row.last().unwrap());
    let (t, bt) = (col[0], *col.last().unwrap());
    println!("capture: window {rect:?}, seen x {l}..={r}, y {t}..={bt}");
    assert!((l - rect.left).abs() <= 1 && (r - (rect.right - 1)).abs() <= 1);
    assert!((t - rect.top).abs() <= 1 && (bt - (rect.bottom - 1)).abs() <= 1);
    assert_eq!(row.len() as i32, r - l + 1, "a gap inside the window row");

    // The JPEG keeps the display size when it is at most 1280 px, and is never upscaled.
    let (fw, fh) = display.frame_size();
    assert!(fw.max(fh) <= displays::MAX_FRAME_EDGE);
    assert!(fw <= f.width && fh <= f.height);
    let jpeg = capture::jpeg(&f, fw, fh).expect("encode");
    let d = decode(&jpeg);
    assert_eq!((d.width, d.height), (fw, fh));
    let map = display.frame_map();
    let (px, py) = map.to_frame(cx, cy).expect("on the display");
    assert!(near(d.pixel(px, py), MAGENTA, 24), "{:?}", d.pixel(px, py));
    // The frame pixel maps back to the physical pixel it shows, within 1 px.
    let (bx, by) = map.to_physical(f64::from(px), f64::from(py));
    assert!((bx - cx).abs() <= 1 && (by - cy).abs() <= 1);
    println!(
        "capture: frame {fw}x{fh}, jpeg {} bytes, {:.1} bits per pixel",
        jpeg.len(),
        jpeg.len() as f64 * 8.0 / f64::from(fw * fh)
    );
    drop(window);
}

#[test]
#[ignore = "needs a Windows desktop: PERSI_JARVIS_DESKTOP_E2E=1, --ignored"]
fn a_large_display_scales_to_1280_and_keeps_its_colours() {
    desktop();
    // The runner has one 1024x768 display, so the scale is checked on a synthetic 2560x1440
    // frame: left half red, right half blue, with a masked block.
    let (w, h) = (2560u32, 1440u32);
    let stride = w as usize * 4;
    let mut bgra = vec![0u8; stride * h as usize];
    for y in 0..h as usize {
        for x in 0..w as usize {
            let c = if x < 1280 { RED } else { BLUE };
            let i = y * stride + x * 4;
            bgra[i..i + 4].copy_from_slice(&[
                (c & 0xff) as u8,
                ((c >> 8) & 0xff) as u8,
                (c >> 16) as u8,
                255,
            ]);
        }
    }
    let n = mask::apply(
        &mut bgra,
        w,
        h,
        stride,
        (-2560, 0),
        &[Rect::new(-2560 + 200, 200, 400, 400)],
    );
    assert_eq!(n, (400 + 2 * mask::MARGIN as usize).pow(2));
    let (fw, fh) = displays::frame_size(w, h);
    assert_eq!((fw, fh), (1280, 720));
    let started = Instant::now();
    let jpeg = capture::jpeg_bgra(&bgra, w, h, stride, fw, fh).expect("encode");
    println!(
        "capture: 2560x1440 to 1280x720 jpeg in {:.1} ms, {} bytes",
        ms(started.elapsed()),
        jpeg.len()
    );
    let d = decode(&jpeg);
    assert_eq!((d.width, d.height), (1280, 720));
    assert!(near(d.pixel(320, 500), RED, 24), "{:?}", d.pixel(320, 500));
    assert!(near(d.pixel(960, 360), BLUE, 24), "{:?}", d.pixel(960, 360));
    // The masked block, 200..600 physical, is 100..300 in the frame.
    assert!(
        near(d.pixel(200, 200), 0x000000, 24),
        "{:?}",
        d.pixel(200, 200)
    );
}

#[test]
#[ignore = "needs a Windows desktop: PERSI_JARVIS_DESKTOP_E2E=1, --ignored"]
fn the_mask_blacks_out_protected_windows_and_keeps_the_rest() {
    desktop();
    let display = primary();
    let b = display.bounds;
    let open = Rect::new(b.left + 60, b.top + 60, 160, 120);
    let shut = Rect::new(b.left + 320, b.top + 60, 160, 120);
    let a = Scratch::new(open, GREEN);
    let p = Scratch::new(shut, RED);
    let centre = |r: Rect| (r.left + r.width() / 2, r.top + r.height() / 2);

    // By window: only the protected one is black, with its margin.
    let policy = Policy {
        windows: vec![p.hwnd],
        ..Policy::default()
    };
    let mut c = Capturer::new(display.clone(), policy).expect("start capture");
    let (ax, ay) = centre(open);
    let (px, py) = centre(shut);
    let f = grab_until(&mut c, "the open window", |f| {
        f.pixel(ax, ay).is_some_and(|q| near(q, GREEN, 2))
    });
    assert!(f.masked.contains(&shut), "{:?} not in {:?}", shut, f.masked);
    for (x, y) in [
        (px, py),
        (shut.left, shut.top),
        (shut.right - 1, shut.bottom - 1),
        (shut.left - mask::MARGIN, py),
    ] {
        assert_eq!(f.pixel(x, y), Some([0, 0, 0, 255]), "at {x},{y}");
    }
    let reds = f
        .bgra
        .chunks_exact(4)
        .filter(|q| near([q[0], q[1], q[2], q[3]], RED, 12))
        .count();
    assert_eq!(reds, 0, "protected pixels leaked");
    drop(c);

    // By process: both windows of this process are black.
    let mut c = Capturer::new(
        display.clone(),
        Policy {
            // SAFETY: no arguments.
            pids: vec![unsafe { GetCurrentProcessId() }],
            ..Policy::default()
        },
    )
    .expect("start capture");
    let f = grab_until(&mut c, "both windows masked", |f| {
        f.pixel(ax, ay) == Some([0, 0, 0, 255]) && f.pixel(px, py) == Some([0, 0, 0, 255])
    });
    assert!(f.masked.contains(&open) && f.masked.contains(&shut));
    drop(c);

    // The helper policy masks protected apps by name; this test binary is not one.
    let mut c = Capturer::new(display, Policy::helper(0, None)).expect("start capture");
    let f = grab_until(&mut c, "the open window under the helper policy", |f| {
        f.pixel(ax, ay).is_some_and(|q| near(q, GREEN, 2))
    });
    assert!(!f.masked.contains(&open));
    drop((a, p));
}

/// Sweeps `window` back and forth along a 600 px track in 12 px steps, one every 8 ms, until
/// `stop`, so no place repeats within any 100 ms span.
fn sweep(window: isize, start: Rect, stop: Arc<AtomicBool>) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let (mut step, mut dir) = (0i32, 1i32);
        while !stop.load(Ordering::SeqCst) {
            let x = start.left + step * 12;
            // SAFETY: a window this test owns.
            let _ = unsafe {
                SetWindowPos(
                    HWND(window as *mut _),
                    Some(HWND_TOPMOST),
                    x,
                    start.top,
                    start.width(),
                    start.height(),
                    SWP_NOACTIVATE,
                )
            };
            step += dir;
            if step == 50 || step == 0 {
                dir = -dir;
            }
            std::thread::sleep(Duration::from_millis(8));
        }
    })
}

fn red_pixels(f: &Frame) -> usize {
    f.bgra
        .chunks_exact(4)
        .filter(|q| near([q[0], q[1], q[2], q[3]], RED, 12))
        .count()
}

#[test]
#[ignore = "needs a Windows desktop: PERSI_JARVIS_DESKTOP_E2E=1, --ignored"]
fn a_moving_protected_window_never_leaks_into_a_frame() {
    desktop();
    let display = primary();
    let b = display.bounds;
    let here = Rect::new(b.left + 40, b.top + 300, 140, 100);
    let p = Scratch::new(here, RED);
    let stop = Arc::new(AtomicBool::new(false));
    let mover = sweep(p.hwnd, here, stop.clone());
    let policy = Policy {
        windows: vec![p.hwnd],
        ..Policy::default()
    };

    // Control: with no mask the moving window shows, so a leak would be seen. A naive mask, the
    // window's place read once after the copy, shows how often a frame lags its window.
    let mut c = Capturer::new(display.clone(), Policy::default()).expect("start capture");
    let (mut seen, mut naive) = (0, 0);
    for _ in 0..30 {
        let seq = c.seq();
        if let Ok(mut f) = c.grab_after(seq, Duration::from_millis(200)) {
            seen += usize::from(red_pixels(&f) > 0);
            let now = mask::protected_rects(&policy);
            mask::apply(
                &mut f.bgra,
                f.width,
                f.height,
                f.stride,
                (f.bounds.left, f.bounds.top),
                &now,
            );
            naive += usize::from(red_pixels(&f) > 0);
        }
    }
    assert!(seen > 0, "the control never saw the moving window");
    drop(c);

    let mut c = Capturer::new(display, policy).expect("start capture");
    let (mut used, mut dropped) = (0, 0);
    for _ in 0..60 {
        let seq = c.seq();
        match c.grab_after(seq, Duration::from_millis(200)) {
            Ok(f) => {
                used += 1;
                assert_eq!(red_pixels(&f), 0, "frame {} leaked the window", f.seq);
            }
            Err(capture::CaptureError::Unstable) => dropped += 1,
            Err(e) => panic!("capture failed: {e}"),
        }
    }
    stop.store(true, Ordering::SeqCst);
    let _ = mover.join();
    println!(
        "capture: window sweeping 12 px every 8 ms: unmasked frames showed it in {seen} of 30, \
         a naive mask leaked in {naive} of 30; the helper mask used {used}, dropped {dropped}, \
         leaked 0"
    );
    assert!(used > 0, "every frame was dropped");
    p.move_to(here);
}

#[test]
#[ignore = "needs a Windows desktop: PERSI_JARVIS_DESKTOP_E2E=1, --ignored"]
fn capture_latency_per_frame() {
    desktop();
    let display = primary();
    let b = display.bounds;
    let one = Rect::new(b.left + 40, b.top + 40, 120, 90);
    let two = Rect::new(b.left + 400, b.top + 240, 120, 90);
    let w = Scratch::new(one, BLUE);
    let started = Instant::now();
    // The protected-app lookup runs on every frame, as in the helper; nothing here is masked.
    let policy = Policy {
        protected_apps: true,
        ..Policy::default()
    };
    let mut c = Capturer::new(display.clone(), policy).expect("start capture");
    let start_ms = ms(started.elapsed());
    let (fw, fh) = display.frame_size();
    let (mut change, mut grab, mut encode, mut total, mut age) =
        (vec![], vec![], vec![], vec![], vec![]);
    for i in 0..30 {
        // A change on screen to the masked frame in memory.
        let to = if i % 2 == 0 { two } else { one };
        let seq = c.seq();
        let t0 = Instant::now();
        w.move_to(to);
        let (cx, cy) = (to.left + 60, to.top + 45);
        let f = loop {
            let f = c
                .grab_after(seq, Duration::from_secs(2))
                .expect("a frame after the move");
            if f.pixel(cx, cy).is_some_and(|p| near(p, BLUE, 2)) {
                break f;
            }
            assert!(
                t0.elapsed() < Duration::from_secs(2),
                "the move never showed"
            );
        };
        change.push(ms(t0.elapsed()));
        drop(f);
        // A grab of the screen as it is, then the JPEG the reply carries.
        let t1 = Instant::now();
        let f = c.grab().expect("grab");
        let t2 = Instant::now();
        // The frame's composition time is on the performance counter, like `now_100ns`.
        let a = (capture::now_100ns() - f.composed) as f64 / 10_000.0;
        assert!(
            (0.0..2000.0).contains(&a),
            "a frame composed {a} ms ago: the clocks disagree"
        );
        age.push(a);
        let jpeg = capture::jpeg(&f, fw, fh).expect("encode");
        let t3 = Instant::now();
        assert!(jpeg.len() > 1000);
        grab.push(ms(t2 - t1));
        encode.push(ms(t3 - t2));
        total.push(ms(t3 - t1));
    }
    let (cm, cp) = stats(change);
    let (gm, gp) = stats(grab);
    let (em, ep) = stats(encode);
    let (tm, tp) = stats(total);
    let (am, ap) = stats(age);
    println!(
        "capture timing ({} driver, {}x{} source, {fw}x{fh} frame, n=30, debug build): start \
         {start_ms:.1} ms; change to masked frame median {cm:.1} p95 {cp:.1} ms; grab median \
         {gm:.1} p95 {gp:.1} ms; jpeg median {em:.1} p95 {ep:.1} ms; grab plus jpeg median \
         {tm:.1} p95 {tp:.1} ms; frame age at grab median {am:.1} p95 {ap:.1} ms",
        c.driver,
        b.width(),
        b.height()
    );
    drop(w);
}
