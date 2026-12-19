//! Windows drawn over the screen (design section 8). Each one stays out of capture and never
//! takes focus.
//!
//! Every overlay is a layered window with per-pixel alpha (`UpdateLayeredWindow`), topmost,
//! with `WDA_EXCLUDEFROMCAPTURE`, so it shows on the monitor and nowhere else: not in the
//! model's frames and not in the person's screen recordings. A window whose affinity cannot be
//! set and read back is destroyed before it is shown. The mark and the ink also pass clicks
//! through (`WS_EX_TRANSPARENT`); the pill takes clicks on its own shape only.
//!
//! The drawing is plain Rust on a premultiplied BGRA [`Canvas`], so it builds and is tested on
//! every OS. Text comes from GDI on Windows. The windows live on one thread with its own message
//! loop, driven by [`Overlay`].

pub mod ink;
pub mod mark;
pub mod panels;
pub mod pill;
pub mod text_window;

/// `WDA_EXCLUDEFROMCAPTURE`: shown only on a monitor, absent from every capture.
pub const EXCLUDE_FROM_CAPTURE: u32 = 0x11;

/// Coverage of one line of text, one byte per pixel.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TextMask {
    pub width: u32,
    pub height: u32,
    pub coverage: Vec<u8>,
}

/// Lays out one line of text at a pixel height, or `None` where there is no text engine.
pub type TextFn<'a> = &'a dyn Fn(&str, u32, bool) -> Option<TextMask>;

/// A premultiplied BGRA image, top row first.
#[derive(Clone, Debug)]
pub struct Canvas {
    pub width: u32,
    pub height: u32,
    pub px: Vec<u8>,
}

/// `rgb` as 0xRRGGBB.
fn channels(rgb: u32) -> [f32; 3] {
    [
        (rgb & 0xff) as f32,
        ((rgb >> 8) & 0xff) as f32,
        ((rgb >> 16) & 0xff) as f32,
    ]
}

impl Canvas {
    pub fn new(width: u32, height: u32) -> Canvas {
        Canvas {
            width: width.max(1),
            height: height.max(1),
            px: vec![0; width.max(1) as usize * height.max(1) as usize * 4],
        }
    }

    /// Paints `rgb` at `alpha` (0 to 1) over one pixel.
    pub fn blend(&mut self, x: i32, y: i32, rgb: u32, alpha: f32) {
        if x < 0 || y < 0 || x >= self.width as i32 || y >= self.height as i32 || alpha <= 0.0 {
            return;
        }
        let a = alpha.min(1.0);
        let i = (y as usize * self.width as usize + x as usize) * 4;
        let c = channels(rgb);
        for (k, ch) in c.iter().enumerate() {
            let dst = f32::from(self.px[i + k]);
            self.px[i + k] = (ch * a + dst * (1.0 - a)).round() as u8;
        }
        let da = f32::from(self.px[i + 3]);
        self.px[i + 3] = (255.0 * a + da * (1.0 - a)).round() as u8;
    }

    /// Paints wherever `coverage(x, y)` at the pixel centre is above 0, inside `bounds`
    /// (left, top, right, bottom, in canvas pixels).
    pub fn fill(
        &mut self,
        bounds: (f32, f32, f32, f32),
        rgb: u32,
        alpha: f32,
        coverage: impl Fn(f32, f32) -> f32,
    ) {
        let x0 = bounds.0.floor().max(0.0) as i32;
        let y0 = bounds.1.floor().max(0.0) as i32;
        let x1 = (bounds.2.ceil() as i32).min(self.width as i32);
        let y1 = (bounds.3.ceil() as i32).min(self.height as i32);
        for y in y0..y1 {
            for x in x0..x1 {
                let c = coverage(x as f32 + 0.5, y as f32 + 0.5).clamp(0.0, 1.0);
                if c > 0.0 {
                    self.blend(x, y, rgb, c * alpha);
                }
            }
        }
    }

    /// A filled disc.
    pub fn disc(&mut self, cx: f32, cy: f32, r: f32, rgb: u32, alpha: f32) {
        self.fill(
            (cx - r - 1.0, cy - r - 1.0, cx + r + 1.0, cy + r + 1.0),
            rgb,
            alpha,
            |x, y| r - ((x - cx).hypot(y - cy)) + 0.5,
        );
    }

    /// A ring of `width` centred on radius `r`.
    pub fn ring(&mut self, cx: f32, cy: f32, r: f32, width: f32, rgb: u32, alpha: f32) {
        let o = r + width;
        self.fill(
            (cx - o - 1.0, cy - o - 1.0, cx + o + 1.0, cy + o + 1.0),
            rgb,
            alpha,
            |x, y| width / 2.0 - ((x - cx).hypot(y - cy) - r).abs() + 0.5,
        );
    }

    /// A straight line of `width` with round ends.
    #[allow(clippy::too_many_arguments)]
    pub fn line(&mut self, a: (f32, f32), b: (f32, f32), width: f32, rgb: u32, alpha: f32) {
        let h = width / 2.0;
        let bounds = (
            a.0.min(b.0) - h - 1.0,
            a.1.min(b.1) - h - 1.0,
            a.0.max(b.0) + h + 1.0,
            a.1.max(b.1) + h + 1.0,
        );
        self.fill(bounds, rgb, alpha, |x, y| {
            h - segment_distance((x, y), a, b) + 0.5
        });
    }

    /// Connected lines with round joins, drawn as one coverage so joins are not doubled.
    pub fn polyline(&mut self, points: &[(f32, f32)], width: f32, rgb: u32, alpha: f32) {
        if points.is_empty() {
            return;
        }
        if points.len() == 1 {
            self.disc(points[0].0, points[0].1, width / 2.0, rgb, alpha);
            return;
        }
        let h = width / 2.0;
        let (mut l, mut t, mut r, mut b) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
        for p in points {
            l = l.min(p.0);
            t = t.min(p.1);
            r = r.max(p.0);
            b = b.max(p.1);
        }
        self.fill(
            (l - h - 1.0, t - h - 1.0, r + h + 1.0, b + h + 1.0),
            rgb,
            alpha,
            |x, y| {
                let d = points
                    .windows(2)
                    .map(|s| segment_distance((x, y), s[0], s[1]))
                    .fold(f32::MAX, f32::min);
                h - d + 0.5
            },
        );
    }

    /// A rounded rectangle, filled.
    #[allow(clippy::too_many_arguments)]
    pub fn round_rect(
        &mut self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        radius: f32,
        rgb: u32,
        alpha: f32,
    ) {
        self.fill(
            (x - 1.0, y - 1.0, x + w + 1.0, y + h + 1.0),
            rgb,
            alpha,
            |px, py| 0.5 - round_rect_distance((px, py), (x, y, w, h), radius),
        );
    }

    /// A rounded rectangle's outline of `width`, centred on its edge.
    #[allow(clippy::too_many_arguments)]
    pub fn round_rect_outline(
        &mut self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        radius: f32,
        width: f32,
        rgb: u32,
        alpha: f32,
    ) {
        let o = width;
        self.fill(
            (x - o - 1.0, y - o - 1.0, x + w + o + 1.0, y + h + o + 1.0),
            rgb,
            alpha,
            |px, py| width / 2.0 - round_rect_distance((px, py), (x, y, w, h), radius).abs() + 0.5,
        );
    }

    /// Closed outlines filled with the nonzero rule, 4 by 4 samples a pixel.
    pub fn polygons(&mut self, rings: &[Vec<(f32, f32)>], rgb: u32, alpha: f32) {
        let (mut l, mut t, mut r, mut b) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
        for p in rings.iter().flatten() {
            l = l.min(p.0);
            t = t.min(p.1);
            r = r.max(p.0);
            b = b.max(p.1);
        }
        if l > r {
            return;
        }
        self.fill((l, t, r + 1.0, b + 1.0), rgb, alpha, |x, y| {
            let mut hits = 0;
            for sy in 0..4 {
                for sx in 0..4 {
                    let px = x - 0.5 + (sx as f32 + 0.5) / 4.0;
                    let py = y - 0.5 + (sy as f32 + 0.5) / 4.0;
                    if winding(rings, px, py) != 0 {
                        hits += 1;
                    }
                }
            }
            hits as f32 / 16.0
        });
    }

    /// One line of text with its top left at `x`, `y`.
    pub fn text(&mut self, x: i32, y: i32, mask: &TextMask, rgb: u32, alpha: f32) {
        for my in 0..mask.height as i32 {
            for mx in 0..mask.width as i32 {
                let c = mask.coverage[(my as u32 * mask.width + mx as u32) as usize];
                if c > 0 {
                    self.blend(x + mx, y + my, rgb, f32::from(c) / 255.0 * alpha);
                }
            }
        }
    }

    /// Pixels with any alpha.
    pub fn painted(&self) -> usize {
        self.px.chunks_exact(4).filter(|p| p[3] > 0).count()
    }

    /// The premultiplied BGRA value at a pixel.
    pub fn at(&self, x: u32, y: u32) -> [u8; 4] {
        let i = (y as usize * self.width as usize + x as usize) * 4;
        [self.px[i], self.px[i + 1], self.px[i + 2], self.px[i + 3]]
    }
}

fn segment_distance(p: (f32, f32), a: (f32, f32), b: (f32, f32)) -> f32 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len2 = dx * dx + dy * dy;
    let t = if len2 == 0.0 {
        0.0
    } else {
        (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len2).clamp(0.0, 1.0)
    };
    (p.0 - (a.0 + t * dx)).hypot(p.1 - (a.1 + t * dy))
}

/// Signed distance to a rounded rectangle: negative inside.
fn round_rect_distance(p: (f32, f32), rect: (f32, f32, f32, f32), radius: f32) -> f32 {
    let (x, y, w, h) = rect;
    let r = radius.min(w / 2.0).min(h / 2.0).max(0.0);
    let (cx, cy) = (x + w / 2.0, y + h / 2.0);
    let qx = (p.0 - cx).abs() - (w / 2.0 - r);
    let qy = (p.1 - cy).abs() - (h / 2.0 - r);
    qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r
}

fn winding(rings: &[Vec<(f32, f32)>], x: f32, y: f32) -> i32 {
    let mut w = 0;
    for ring in rings {
        let n = ring.len();
        for i in 0..n {
            let (a, b) = (ring[i], ring[(i + 1) % n]);
            if a.1 <= y {
                if b.1 > y && cross(a, b, (x, y)) > 0.0 {
                    w += 1;
                }
            } else if b.1 <= y && cross(a, b, (x, y)) < 0.0 {
                w -= 1;
            }
        }
    }
    w
}

fn cross(a: (f32, f32), b: (f32, f32), p: (f32, f32)) -> f32 {
    (b.0 - a.0) * (p.1 - a.1) - (p.0 - a.0) * (b.1 - a.1)
}

#[cfg(windows)]
mod win {
    use super::{Canvas, EXCLUDE_FROM_CAPTURE, TextMask, ink, mark, pill};
    use crate::displays::{Display, FrameMap, Rect};
    use std::cell::{Cell, RefCell};
    use std::collections::VecDeque;
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
    use windows::Win32::Graphics::Dwm::DwmFlush;
    use windows::Win32::Graphics::Gdi::{
        AC_SRC_ALPHA, AC_SRC_OVER, ANTIALIASED_QUALITY, BI_RGB, BITMAPINFO, BITMAPINFOHEADER,
        BLENDFUNCTION, CLIP_DEFAULT_PRECIS, CreateCompatibleDC, CreateDIBSection, CreateFontW,
        DEFAULT_CHARSET, DIB_RGB_COLORS, DeleteDC, DeleteObject, FW_NORMAL, FW_SEMIBOLD, GdiFlush,
        GetDC, GetTextExtentPoint32W, HDC, OUT_DEFAULT_PRECIS, ReleaseDC, SelectObject, SetBkMode,
        SetTextColor, TRANSPARENT, TextOutW,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GWL_EXSTYLE, GetMessageW,
        GetWindowDisplayAffinity, GetWindowLongPtrW, GetWindowRect, HWND_TOPMOST, IDC_ARROW,
        IsWindowVisible, KillTimer, LoadCursorW, MA_NOACTIVATE, MSG, PM_NOREMOVE, PeekMessageW,
        PostThreadMessageW, RegisterClassW, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, SWP_NOZORDER, SetTimer, SetWindowDisplayAffinity, SetWindowPos, ShowWindow,
        TranslateMessage, ULW_ALPHA, UpdateLayeredWindow, WDA_EXCLUDEFROMCAPTURE, WM_APP,
        WM_LBUTTONUP, WM_MOUSEACTIVATE, WM_TIMER, WM_USER, WNDCLASSW, WS_EX_LAYERED,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
    };
    use windows::core::{PCWSTR, w};

    const CLASS: PCWSTR = w!("PersiJarvisOverlay");
    const WM_RUN: u32 = WM_APP + 1;
    const WM_END: u32 = WM_APP + 2;
    /// The animation step: one display refresh at 60 Hz.
    const STEP_MS: u32 = 16;

    /// One line of text in Segoe UI, `px` pixels high, as coverage.
    pub fn gdi_text(text: &str, px: u32, bold: bool) -> Option<TextMask> {
        if text.is_empty() || px == 0 {
            return None;
        }
        let wide: Vec<u16> = text.encode_utf16().collect();
        // SAFETY: GDI objects made here are selected out and deleted before return; the DIB's
        // bits are read only while it is alive.
        unsafe {
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            ReleaseDC(None, screen);
            let weight = if bold { FW_SEMIBOLD } else { FW_NORMAL };
            let font = CreateFontW(
                -(px as i32),
                0,
                0,
                0,
                weight.0 as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                ANTIALIASED_QUALITY,
                0,
                w!("Segoe UI"),
            );
            let old_font = SelectObject(dc, font.into());
            let mut size = SIZE::default();
            let _ = GetTextExtentPoint32W(dc, &wide, &mut size);
            let (w, h) = (size.cx.max(1) as u32 + 2, size.cy.max(1) as u32);
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w as i32,
                    biHeight: -(h as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            let out = match CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(dib) => {
                    let old = SelectObject(dc, dib.into());
                    SetBkMode(dc, TRANSPARENT);
                    SetTextColor(dc, COLORREF(0x00FF_FFFF));
                    let _ = TextOutW(dc, 1, 0, &wide);
                    let _ = GdiFlush();
                    let px = std::slice::from_raw_parts(bits as *const u8, (w * h * 4) as usize);
                    let coverage = px.chunks_exact(4).map(|p| p[1]).collect();
                    SelectObject(dc, old);
                    let _ = DeleteObject(dib.into());
                    Some(TextMask {
                        width: w,
                        height: h,
                        coverage,
                    })
                }
                Err(_) => None,
            };
            SelectObject(dc, old_font);
            let _ = DeleteObject(font.into());
            let _ = DeleteDC(dc);
            out
        }
    }

    /// What the person did on an overlay.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub enum OverlayEvent {
        /// The pill's Stop button.
        Stop,
        /// The pill's microphone button.
        Microphone,
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub enum Kind {
        Mark,
        Ink,
        Pill,
    }

    /// One overlay window as Windows reports it.
    #[derive(Clone, Debug)]
    pub struct WindowInfo {
        pub hwnd: isize,
        pub kind: Kind,
        pub rect: Rect,
        pub visible: bool,
        /// `GetWindowDisplayAffinity`; [`EXCLUDE_FROM_CAPTURE`] for every overlay.
        pub affinity: u32,
        pub ex_style: u32,
        /// The constant alpha the window is shown at; it drops during a fade.
        pub alpha: u8,
    }

    /// An overlay put on screen.
    #[derive(Clone, Copy, Debug)]
    pub struct Shown {
        pub hwnd: isize,
        pub rect: Rect,
        /// From the call to the compositor showing it.
        pub took: Duration,
    }

    /// A finished flight of the mark.
    #[derive(Clone, Copy, Debug)]
    pub struct Flight {
        pub hwnd: isize,
        /// From the call until the mark was on screen.
        pub shown: Duration,
        /// From the call until it landed or gave way.
        pub took: Duration,
        /// False when a newer flight or `hide_mark` cut it short.
        pub landed: bool,
        /// Where it parked.
        pub rect: Rect,
    }

    enum Cmd {
        Fly(
            Display,
            (i32, i32),
            bool,
            Instant,
            Sender<Result<Flight, String>>,
        ),
        Ink(
            Display,
            FrameMap,
            ink::Ink,
            Instant,
            Sender<Result<Option<Shown>, String>>,
        ),
        Pill(
            Display,
            String,
            Option<String>,
            Instant,
            Sender<Result<Shown, String>>,
        ),
        HidePill,
        HideMark,
        ClearInk,
        Windows(Sender<Vec<WindowInfo>>),
    }

    thread_local! {
        static EVENTS: RefCell<Option<Sender<OverlayEvent>>> = const { RefCell::new(None) };
        static PILL: Cell<Option<(isize, pill::Layout)>> = const { Cell::new(None) };
    }

    unsafe extern "system" fn overlay_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
            WM_LBUTTONUP => {
                if let Some((h, layout)) = PILL.with(Cell::get)
                    && h == hwnd.0 as isize
                {
                    let x = f64::from((lparam.0 & 0xffff) as u16 as i16);
                    let y = f64::from(((lparam.0 >> 16) & 0xffff) as u16 as i16);
                    let event = match layout.hit(x, y) {
                        pill::Hit::Stop => Some(OverlayEvent::Stop),
                        pill::Hit::Microphone => Some(OverlayEvent::Microphone),
                        pill::Hit::Body => None,
                    };
                    if let Some(e) = event {
                        EVENTS.with(|s| {
                            if let Some(tx) = s.borrow().as_ref() {
                                let _ = tx.send(e);
                            }
                        });
                    }
                }
                LRESULT(0)
            }
            // SAFETY: the default procedure for every other message.
            _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
        }
    }

    fn register() {
        // SAFETY: a class with a static name and procedure; registering twice in one process
        // fails harmlessly with "class already exists".
        unsafe {
            let Ok(instance) = GetModuleHandleW(None) else {
                return;
            };
            let class = WNDCLASSW {
                lpfnWndProc: Some(overlay_proc),
                hInstance: instance.into(),
                lpszClassName: CLASS,
                hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
                ..Default::default()
            };
            RegisterClassW(&class);
        }
    }

    /// The display affinity of a window.
    pub fn affinity(hwnd: isize) -> u32 {
        let mut a = 0u32;
        // SAFETY: out pointer to a local.
        let _ = unsafe { GetWindowDisplayAffinity(HWND(hwnd as *mut _), &mut a) };
        a
    }

    /// A hidden overlay window, excluded from capture before it is ever shown.
    fn create(click_through: bool) -> Result<HWND, String> {
        let mut ex = WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
        if click_through {
            ex |= WS_EX_TRANSPARENT;
        }
        // SAFETY: the class is registered on this thread's process; the window is destroyed
        // here when its affinity does not hold.
        unsafe {
            let instance = GetModuleHandleW(None).map_err(|e| e.message())?;
            let hwnd = CreateWindowExW(
                ex,
                CLASS,
                w!(""),
                WS_POPUP,
                0,
                0,
                1,
                1,
                None,
                None,
                Some(instance.into()),
                None,
            )
            .map_err(|e| format!("could not make an overlay window: {}", e.message()))?;
            if SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE).is_err()
                || affinity(hwnd.0 as isize) != EXCLUDE_FROM_CAPTURE
            {
                let _ = DestroyWindow(hwnd);
                return Err("this Windows cannot keep overlays out of capture".into());
            }
            Ok(hwnd)
        }
    }

    /// Puts a canvas on screen at a physical point, topmost, without activating.
    fn present(hwnd: HWND, canvas: &Canvas, x: i32, y: i32, alpha: u8) -> Result<(), String> {
        // SAFETY: GDI objects made here are released before return; the DIB is filled before
        // UpdateLayeredWindow reads it.
        unsafe {
            let screen: HDC = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: canvas.width as i32,
                    biHeight: -(canvas.height as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            let result = match CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0)
            {
                Ok(dib) => {
                    std::ptr::copy_nonoverlapping(
                        canvas.px.as_ptr(),
                        bits as *mut u8,
                        canvas.px.len(),
                    );
                    let old = SelectObject(dc, dib.into());
                    let size = SIZE {
                        cx: canvas.width as i32,
                        cy: canvas.height as i32,
                    };
                    let from = POINT { x: 0, y: 0 };
                    let to = POINT { x, y };
                    let blend = BLENDFUNCTION {
                        BlendOp: AC_SRC_OVER as u8,
                        BlendFlags: 0,
                        SourceConstantAlpha: alpha,
                        AlphaFormat: AC_SRC_ALPHA as u8,
                    };
                    let r = UpdateLayeredWindow(
                        hwnd,
                        Some(screen),
                        Some(&to),
                        Some(&size),
                        Some(dc),
                        Some(&from),
                        COLORREF(0),
                        Some(&blend),
                        ULW_ALPHA,
                    )
                    .map_err(|e| format!("could not draw an overlay: {}", e.message()));
                    SelectObject(dc, old);
                    let _ = DeleteObject(dib.into());
                    r
                }
                Err(e) => Err(format!("could not draw an overlay: {}", e.message())),
            };
            let _ = DeleteDC(dc);
            ReleaseDC(None, screen);
            result?;
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
        Ok(())
    }

    /// Changes only a shown window's constant alpha.
    fn set_alpha(hwnd: HWND, alpha: u8) {
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: alpha,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        // SAFETY: a window of this thread; null source keeps its current pixels.
        let _ = unsafe {
            UpdateLayeredWindow(
                hwnd,
                None,
                None,
                None,
                None,
                None,
                COLORREF(0),
                Some(&blend),
                ULW_ALPHA,
            )
        };
    }

    fn move_to(hwnd: HWND, x: i32, y: i32) {
        // SAFETY: a window of this thread.
        let _ = unsafe {
            SetWindowPos(
                hwnd,
                None,
                x,
                y,
                0,
                0,
                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            )
        };
    }

    fn destroy(hwnd: HWND) {
        // SAFETY: a window of this thread.
        let _ = unsafe { DestroyWindow(hwnd) };
    }

    /// Waits for the compositor to put the last change on screen.
    fn composed() {
        // SAFETY: no arguments.
        let _ = unsafe { DwmFlush() };
    }

    struct Flying {
        from: (f64, f64),
        to: (f64, f64),
        start: Instant,
        length: Duration,
        asked: Instant,
        shown: Duration,
        reply: Sender<Result<Flight, String>>,
    }

    struct MarkWindow {
        hwnd: HWND,
        size: i32,
        scale: f64,
        active: bool,
        at: (f64, f64),
        flying: Option<Flying>,
    }

    struct InkWindow {
        hwnd: HWND,
        born: Instant,
        stay: bool,
        alpha: u8,
    }

    #[derive(Default)]
    struct State {
        mark: Option<MarkWindow>,
        inks: VecDeque<InkWindow>,
        pill: Option<(HWND, Rect)>,
        timer: usize,
    }

    impl State {
        fn run(&mut self, cmd: Cmd) {
            match cmd {
                Cmd::Fly(display, to, active, asked, reply) => {
                    self.fly(display, to, active, asked, reply)
                }
                Cmd::Ink(display, map, ink, asked, reply) => {
                    let _ = reply.send(self.ink(&display, &map, &ink, asked));
                }
                Cmd::Pill(display, state, label, asked, reply) => {
                    let _ = reply.send(self.pill(&display, &state, label.as_deref(), asked));
                }
                Cmd::HidePill => {
                    if let Some((h, _)) = self.pill.take() {
                        PILL.with(|p| p.set(None));
                        destroy(h);
                    }
                }
                Cmd::HideMark => {
                    if let Some(mut m) = self.mark.take() {
                        if let Some(f) = m.flying.take() {
                            let _ = f.reply.send(Ok(Self::flight(&m, &f, false)));
                        }
                        destroy(m.hwnd);
                    }
                }
                Cmd::ClearInk => {
                    for i in self.inks.drain(..) {
                        destroy(i.hwnd);
                    }
                }
                Cmd::Windows(reply) => {
                    let _ = reply.send(self.windows());
                }
            }
            self.schedule();
        }

        fn flight(m: &MarkWindow, f: &Flying, landed: bool) -> Flight {
            Flight {
                hwnd: m.hwnd.0 as isize,
                shown: f.shown,
                took: f.asked.elapsed(),
                landed,
                rect: Rect::new(f.to.0 as i32, f.to.1 as i32, m.size, m.size),
            }
        }

        fn fly(
            &mut self,
            display: Display,
            to: (i32, i32),
            active: bool,
            asked: Instant,
            reply: Sender<Result<Flight, String>>,
        ) {
            let scale = display.scale();
            let size = mark::size(scale) as i32;
            let gap = (mark::GAP * scale).round() as i32;
            let park = mark::park(to, size, gap, display.bounds);
            let park = (f64::from(park.0), f64::from(park.1));
            let fresh = self
                .mark
                .as_ref()
                .is_none_or(|m| m.size != size || m.active != active);
            if fresh {
                if let Some(mut old) = self.mark.take() {
                    if let Some(f) = old.flying.take() {
                        let _ = f.reply.send(Ok(Self::flight(&old, &f, false)));
                    }
                    destroy(old.hwnd);
                }
                let hwnd = match create(true) {
                    Ok(h) => h,
                    Err(e) => {
                        let _ = reply.send(Err(e));
                        return;
                    }
                };
                // A new mark starts beside the pointer.
                let from = crate::displays::pointer()
                    .map(|p| mark::park(p, size, gap, display.bounds))
                    .map_or(park, |p| (f64::from(p.0), f64::from(p.1)));
                let canvas = mark::render(size as u32, active, mark::Look::Pointer);
                if let Err(e) = present(hwnd, &canvas, from.0 as i32, from.1 as i32, 255) {
                    destroy(hwnd);
                    let _ = reply.send(Err(e));
                    return;
                }
                self.mark = Some(MarkWindow {
                    hwnd,
                    size,
                    scale,
                    active,
                    at: from,
                    flying: None,
                });
            }
            let Some(m) = self.mark.as_mut() else {
                return;
            };
            if let Some(f) = m.flying.take() {
                let _ = f.reply.send(Ok(Self::flight(m, &f, false)));
            }
            composed();
            let shown = asked.elapsed();
            let distance = (park.0 - m.at.0).hypot(park.1 - m.at.1);
            let flying = Flying {
                from: m.at,
                to: park,
                start: Instant::now(),
                length: mark::flight(distance, scale),
                asked,
                shown,
                reply,
            };
            if distance < 1.0 {
                move_to(m.hwnd, park.0 as i32, park.1 as i32);
                m.at = park;
                let _ = flying.reply.send(Ok(Self::flight(m, &flying, true)));
            } else {
                m.flying = Some(flying);
            }
        }

        fn ink(
            &mut self,
            display: &Display,
            map: &FrameMap,
            ink: &ink::Ink,
            asked: Instant,
        ) -> Result<Option<Shown>, String> {
            if ink.shape == ink::Shape::Clear {
                for i in self.inks.drain(..) {
                    destroy(i.hwnd);
                }
                return Ok(None);
            }
            let Some(drawn) = ink::render(ink, map, display.scale(), &gdi_text) else {
                return Ok(None);
            };
            let hwnd = create(true)?;
            if let Err(e) = present(hwnd, &drawn.canvas, drawn.rect.left, drawn.rect.top, 255) {
                destroy(hwnd);
                return Err(e);
            }
            self.inks.push_back(InkWindow {
                hwnd,
                born: Instant::now(),
                stay: ink.stay,
                alpha: 255,
            });
            while self.inks.len() > ink::MAX_MARKS {
                if let Some(old) = self.inks.pop_front() {
                    destroy(old.hwnd);
                }
            }
            composed();
            Ok(Some(Shown {
                hwnd: hwnd.0 as isize,
                rect: drawn.rect,
                took: asked.elapsed(),
            }))
        }

        fn pill(
            &mut self,
            display: &Display,
            state: &str,
            label: Option<&str>,
            asked: Instant,
        ) -> Result<Shown, String> {
            let scale = display.scale();
            let (canvas, layout) = pill::render(state, label, scale, &gdi_text);
            let work = display.work;
            let x = work.left + (work.width() - canvas.width as i32) / 2;
            let y = work.bottom - canvas.height as i32 - (pill::MARGIN * scale).round() as i32;
            let hwnd = match self.pill {
                Some((h, _)) => h,
                None => create(false)?,
            };
            if let Err(e) = present(hwnd, &canvas, x, y, 255) {
                if self.pill.is_none() {
                    destroy(hwnd);
                }
                return Err(e);
            }
            let rect = Rect::new(x, y, canvas.width as i32, canvas.height as i32);
            self.pill = Some((hwnd, rect));
            PILL.with(|p| p.set(Some((hwnd.0 as isize, layout))));
            composed();
            Ok(Shown {
                hwnd: hwnd.0 as isize,
                rect,
                took: asked.elapsed(),
            })
        }

        fn windows(&self) -> Vec<WindowInfo> {
            let info = |hwnd: HWND, kind: Kind, alpha: u8| {
                let mut r = RECT::default();
                // SAFETY: windows of this thread; out pointers to locals.
                unsafe {
                    let _ = GetWindowRect(hwnd, &mut r);
                    WindowInfo {
                        hwnd: hwnd.0 as isize,
                        kind,
                        rect: crate::displays::rect(&r),
                        visible: IsWindowVisible(hwnd).as_bool(),
                        affinity: affinity(hwnd.0 as isize),
                        ex_style: GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32,
                        alpha,
                    }
                }
            };
            let mut out = Vec::new();
            if let Some(m) = &self.mark {
                out.push(info(m.hwnd, Kind::Mark, 255));
            }
            for i in &self.inks {
                out.push(info(i.hwnd, Kind::Ink, i.alpha));
            }
            if let Some((h, _)) = self.pill {
                out.push(info(h, Kind::Pill, 255));
            }
            out
        }

        /// Runs the animation step while something moves or waits to fade.
        fn schedule(&mut self) {
            let busy =
                self.mark.as_ref().is_some_and(|m| m.flying.is_some()) || !self.inks.is_empty();
            // SAFETY: a thread timer of this thread.
            unsafe {
                if busy && self.timer == 0 {
                    self.timer = SetTimer(None, 0, STEP_MS, None);
                } else if !busy && self.timer != 0 {
                    let _ = KillTimer(None, self.timer);
                    self.timer = 0;
                }
            }
        }

        fn tick(&mut self) {
            let now = Instant::now();
            if let Some(m) = self.mark.as_mut()
                && let Some(f) = &m.flying
            {
                let p = (now - f.start).as_secs_f64() / f.length.as_secs_f64();
                let at = mark::position(f.from, f.to, p, m.scale);
                move_to(m.hwnd, at.0.round() as i32, at.1.round() as i32);
                m.at = at;
                if p >= 1.0 {
                    let f = m.flying.take().expect("flying");
                    m.at = f.to;
                    composed();
                    let _ = f.reply.send(Ok(Self::flight(m, &f, true)));
                }
            }
            let mut keep = VecDeque::new();
            for mut i in self.inks.drain(..) {
                let age = now - i.born;
                let (gone, alpha) = if i.stay {
                    (age >= ink::STAY_AT_MOST, 255)
                } else if age < ink::FADE_AFTER {
                    (false, 255)
                } else {
                    let f = (age - ink::FADE_AFTER).as_secs_f64() / ink::FADE.as_secs_f64();
                    (f >= 1.0, (255.0 * (1.0 - f.min(1.0))).round() as u8)
                };
                if gone {
                    destroy(i.hwnd);
                    continue;
                }
                if alpha != i.alpha {
                    set_alpha(i.hwnd, alpha);
                    i.alpha = alpha;
                }
                keep.push_back(i);
            }
            self.inks = keep;
            self.schedule();
        }

        fn end(&mut self) {
            self.run(Cmd::HideMark);
            self.run(Cmd::HidePill);
            self.run(Cmd::ClearInk);
        }
    }

    /// The overlays: their own thread, windows and message loop.
    pub struct Overlay {
        tx: Sender<Cmd>,
        thread_id: u32,
        thread: Option<std::thread::JoinHandle<()>>,
        events: Receiver<OverlayEvent>,
    }

    impl Overlay {
        /// Starts the overlay thread. Nothing shows until a call asks for it.
        pub fn start() -> Result<Overlay, String> {
            let (tx, rx) = mpsc::channel::<Cmd>();
            let (event_tx, events) = mpsc::channel();
            let (ready_tx, ready_rx) = mpsc::channel();
            let thread = std::thread::Builder::new()
                .name("persi-overlay".into())
                .spawn(move || {
                    let mut msg = MSG::default();
                    // SAFETY: the message loop of this thread; every window it makes lives
                    // and dies here.
                    unsafe {
                        // Makes this thread's message queue before anyone posts to it.
                        let _ = PeekMessageW(&mut msg, None, WM_USER, WM_USER, PM_NOREMOVE);
                        register();
                        EVENTS.with(|e| *e.borrow_mut() = Some(event_tx));
                        let _ = ready_tx.send(GetCurrentThreadId());
                        let mut state = State::default();
                        loop {
                            let got = GetMessageW(&mut msg, None, 0, 0);
                            if got.0 <= 0 {
                                break;
                            }
                            if msg.hwnd.is_invalid() {
                                match msg.message {
                                    WM_RUN => {
                                        while let Ok(cmd) = rx.try_recv() {
                                            state.run(cmd);
                                        }
                                        continue;
                                    }
                                    WM_TIMER => {
                                        state.tick();
                                        continue;
                                    }
                                    WM_END => break,
                                    _ => {}
                                }
                            }
                            let _ = TranslateMessage(&msg);
                            DispatchMessageW(&msg);
                        }
                        state.end();
                    }
                })
                .map_err(|e| e.to_string())?;
            let thread_id = ready_rx
                .recv_timeout(Duration::from_secs(5))
                .map_err(|_| "the overlay thread did not start".to_string())?;
            Ok(Overlay {
                tx,
                thread_id,
                thread: Some(thread),
                events,
            })
        }

        fn send(&self, cmd: Cmd) {
            if self.tx.send(cmd).is_ok() {
                // SAFETY: posts to the overlay thread's queue, made before `start` returned.
                let _ = unsafe { PostThreadMessageW(self.thread_id, WM_RUN, WPARAM(0), LPARAM(0)) };
            }
        }

        fn wait<T>(rx: Receiver<Result<T, String>>, limit: Duration) -> Result<T, String> {
            rx.recv_timeout(limit)
                .map_err(|_| "the overlay did not answer".to_string())?
        }

        /// Flies the mark to park beside a physical point on `display`; returns when it landed.
        pub fn fly(
            &self,
            display: &Display,
            to: (i32, i32),
            active: bool,
        ) -> Result<Flight, String> {
            let (reply, rx) = mpsc::channel();
            self.send(Cmd::Fly(display.clone(), to, active, Instant::now(), reply));
            Self::wait(rx, Duration::from_secs(3))
        }

        /// Draws one ink mark of the observation `map` describes. `None` for `clear` or a mark
        /// wholly off the display.
        pub fn ink(
            &self,
            display: &Display,
            map: &FrameMap,
            ink: &ink::Ink,
        ) -> Result<Option<Shown>, String> {
            let (reply, rx) = mpsc::channel();
            self.send(Cmd::Ink(
                display.clone(),
                *map,
                ink.clone(),
                Instant::now(),
                reply,
            ));
            Self::wait(rx, Duration::from_secs(3))
        }

        /// Shows or updates the pill for a `state`, with its optional label.
        pub fn pill(
            &self,
            display: &Display,
            state: &str,
            label: Option<&str>,
        ) -> Result<Shown, String> {
            let (reply, rx) = mpsc::channel();
            self.send(Cmd::Pill(
                display.clone(),
                state.to_string(),
                label.map(str::to_string),
                Instant::now(),
                reply,
            ));
            Self::wait(rx, Duration::from_secs(3))
        }

        pub fn hide_pill(&self) {
            self.send(Cmd::HidePill);
        }

        pub fn hide_mark(&self) {
            self.send(Cmd::HideMark);
        }

        pub fn clear_ink(&self) {
            self.send(Cmd::ClearInk);
        }

        /// Every overlay window now.
        pub fn windows(&self) -> Vec<WindowInfo> {
            let (reply, rx) = mpsc::channel();
            self.send(Cmd::Windows(reply));
            rx.recv_timeout(Duration::from_secs(3)).unwrap_or_default()
        }

        /// Clicks on the pill's buttons.
        pub fn events(&self) -> &Receiver<OverlayEvent> {
            &self.events
        }
    }

    impl Drop for Overlay {
        fn drop(&mut self) {
            // SAFETY: posts to the overlay thread's queue.
            let _ = unsafe { PostThreadMessageW(self.thread_id, WM_END, WPARAM(0), LPARAM(0)) };
            if let Some(t) = self.thread.take() {
                let _ = t.join();
            }
        }
    }
}
#[cfg(windows)]
pub use self::win::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes_paint_inside_and_leave_the_rest_clear() {
        let mut c = Canvas::new(40, 40);
        c.disc(20.0, 20.0, 8.0, 0xFF0000, 1.0);
        assert_eq!(c.at(20, 20), [0, 0, 255, 255]);
        assert_eq!(c.at(2, 2), [0, 0, 0, 0]);
        let mut r = Canvas::new(40, 40);
        r.ring(20.0, 20.0, 12.0, 2.0, 0x00FF00, 1.0);
        assert_eq!(r.at(20, 20)[3], 0, "a ring is hollow");
        assert!(r.at(32, 20)[3] > 200);
        let mut p = Canvas::new(20, 20);
        // A clockwise square with a counter-clockwise hole: nonzero leaves the hole empty.
        let outer = vec![(2.0, 2.0), (18.0, 2.0), (18.0, 18.0), (2.0, 18.0)];
        let hole = vec![(6.0, 6.0), (6.0, 14.0), (14.0, 14.0), (14.0, 6.0)];
        p.polygons(&[outer, hole], 0x0000FF, 1.0);
        assert_eq!(p.at(4, 4)[3], 255);
        assert_eq!(p.at(10, 10)[3], 0);
        // Half coverage is premultiplied.
        let mut h = Canvas::new(4, 4);
        h.blend(1, 1, 0xFFFFFF, 0.5);
        assert_eq!(h.at(1, 1), [128, 128, 128, 128]);
        let mut rr = Canvas::new(30, 20);
        rr.round_rect(2.0, 2.0, 26.0, 16.0, 8.0, 0x123456, 1.0);
        assert_eq!(rr.at(15, 10)[3], 255);
        assert_eq!(rr.at(2, 2)[3], 0, "the corner is round");
    }
}
