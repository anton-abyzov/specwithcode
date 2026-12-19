//! Displays, their scale and the frame space of protocol coordinates (design section 4).
//!
//! The helper runs Per-Monitor V2 aware, so every rectangle here is in physical pixels of the
//! virtual screen. A frame is one monitor scaled down so its long edge is at most 1280 px, never
//! up. The pure rules build on every OS; reading the monitors is Windows only.
//!
//! It serves no capability by itself: `observe` belongs to capture.rs, which dispatch does not
//! route yet.

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// The longest edge of a frame, as on the Mac.
pub const MAX_FRAME_EDGE: u32 = 1280;

/// A rectangle in physical pixels of the virtual screen, right and bottom exclusive.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn new(left: i32, top: i32, width: i32, height: i32) -> Self {
        Rect {
            left,
            top,
            right: left.saturating_add(width.max(0)),
            bottom: top.saturating_add(height.max(0)),
        }
    }
    pub fn width(&self) -> i32 {
        (self.right - self.left).max(0)
    }
    pub fn height(&self) -> i32 {
        (self.bottom - self.top).max(0)
    }
    pub fn is_empty(&self) -> bool {
        self.width() == 0 || self.height() == 0
    }
    pub fn intersect(&self, other: &Rect) -> Rect {
        let r = Rect {
            left: self.left.max(other.left),
            top: self.top.max(other.top),
            right: self.right.min(other.right),
            bottom: self.bottom.min(other.bottom),
        };
        if r.right <= r.left || r.bottom <= r.top {
            Rect::default()
        } else {
            r
        }
    }
    pub fn area(&self) -> i64 {
        i64::from(self.width()) * i64::from(self.height())
    }
    pub fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }
    /// Grown by `by` pixels on every side.
    pub fn outset(&self, by: i32) -> Rect {
        Rect {
            left: self.left.saturating_sub(by),
            top: self.top.saturating_sub(by),
            right: self.right.saturating_add(by),
            bottom: self.bottom.saturating_add(by),
        }
    }
}

/// One monitor as the helper sees it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Display {
    /// The HMONITOR value. Stable while the monitor stays connected.
    pub handle: isize,
    /// The whole monitor in physical pixels.
    pub bounds: Rect,
    /// The part not covered by the taskbar.
    pub work: Rect,
    /// Effective DPI, 96 at 100 percent.
    pub dpi: u32,
    pub primary: bool,
}

impl Display {
    /// The size of this display's frame.
    pub fn frame_size(&self) -> (u32, u32) {
        frame_size(self.bounds.width() as u32, self.bounds.height() as u32)
    }
    /// The mapping between this display's frame pixels and physical pixels.
    pub fn frame_map(&self) -> FrameMap {
        let (w, h) = self.frame_size();
        FrameMap::new(self.bounds, w, h)
    }
    /// The scale factor of the display, 1.0 at 96 DPI.
    pub fn scale(&self) -> f64 {
        f64::from(self.dpi.max(1)) / 96.0
    }
}

/// The frame size of a source of `width` by `height` pixels: the long edge at most
/// [`MAX_FRAME_EDGE`], the aspect kept, never upscaled, never below 1 px.
pub fn frame_size(width: u32, height: u32) -> (u32, u32) {
    let long = width.max(height);
    if long <= MAX_FRAME_EDGE || long == 0 {
        return (width.max(1), height.max(1));
    }
    let k = f64::from(MAX_FRAME_EDGE) / f64::from(long);
    let w = (f64::from(width) * k).round().max(1.0) as u32;
    let h = (f64::from(height) * k).round().max(1.0) as u32;
    (w.min(MAX_FRAME_EDGE), h.min(MAX_FRAME_EDGE))
}

/// Frame pixels to physical pixels and back for one display (design section 4, rule 3):
/// `phys.x = left + px / sx`, with `sx = frameWidth / monitorWidth`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FrameMap {
    pub bounds: Rect,
    pub frame_width: u32,
    pub frame_height: u32,
    pub sx: f64,
    pub sy: f64,
}

impl FrameMap {
    pub fn new(bounds: Rect, frame_width: u32, frame_height: u32) -> Self {
        let sx = f64::from(frame_width) / f64::from(bounds.width().max(1));
        let sy = f64::from(frame_height) / f64::from(bounds.height().max(1));
        FrameMap {
            bounds,
            frame_width,
            frame_height,
            sx,
            sy,
        }
    }
    /// The physical pixel a frame pixel stands for: the centre of the frame pixel, floored.
    pub fn to_physical(&self, px: f64, py: f64) -> (i32, i32) {
        let x = f64::from(self.bounds.left) + (px + 0.5) / self.sx;
        let y = f64::from(self.bounds.top) + (py + 0.5) / self.sy;
        (
            (x.floor() as i32).clamp(self.bounds.left, self.bounds.right - 1),
            (y.floor() as i32).clamp(self.bounds.top, self.bounds.bottom - 1),
        )
    }
    /// The frame pixel that holds a physical pixel, or `None` when it is off this display.
    pub fn to_frame(&self, x: i32, y: i32) -> Option<(u32, u32)> {
        if !self.bounds.contains(x, y) {
            return None;
        }
        let fx = (f64::from(x - self.bounds.left) + 0.5) * self.sx;
        let fy = (f64::from(y - self.bounds.top) + 0.5) * self.sy;
        Some((
            (fx.floor() as u32).min(self.frame_width - 1),
            (fy.floor() as u32).min(self.frame_height - 1),
        ))
    }
    /// A physical rectangle in frame pixels, clipped to the frame; outward rounded so a mask
    /// never shrinks.
    pub fn rect_to_frame(&self, r: &Rect) -> Option<(u32, u32, u32, u32)> {
        let clip = r.intersect(&self.bounds);
        if clip.is_empty() {
            return None;
        }
        let l = (f64::from(clip.left - self.bounds.left) * self.sx).floor();
        let t = (f64::from(clip.top - self.bounds.top) * self.sy).floor();
        let rr = (f64::from(clip.right - self.bounds.left) * self.sx).ceil();
        let b = (f64::from(clip.bottom - self.bounds.top) * self.sy).ceil();
        let l = (l.max(0.0) as u32).min(self.frame_width);
        let t = (t.max(0.0) as u32).min(self.frame_height);
        let rr = (rr.max(0.0) as u32).min(self.frame_width);
        let b = (b.max(0.0) as u32).min(self.frame_height);
        (rr > l && b > t).then_some((l, t, rr - l, b - t))
    }
}

/// The display a session looks at (design section 4, rule 7): the pointer's display, unless the
/// front window covers more of another display.
pub fn choose(displays: &[Display], pointer: (i32, i32), front: Option<Rect>) -> Option<&Display> {
    let by_pointer = displays
        .iter()
        .find(|d| d.bounds.contains(pointer.0, pointer.1))
        .or_else(|| displays.iter().find(|d| d.primary))
        .or(displays.first())?;
    let Some(front) = front else {
        return Some(by_pointer);
    };
    let here = front.intersect(&by_pointer.bounds).area();
    let best = displays
        .iter()
        .max_by_key(|d| front.intersect(&d.bounds).area())
        .filter(|d| front.intersect(&d.bounds).area() > here);
    Some(best.unwrap_or(by_pointer))
}

#[cfg(windows)]
pub use self::win::*;

#[cfg(windows)]
mod win {
    use super::{Display, Rect};
    use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
    };
    use windows::Win32::UI::HiDpi::{
        DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForMonitor, GetThreadDpiAwarenessContext,
        IsValidDpiAwarenessContext, MDT_EFFECTIVE_DPI, SetProcessDpiAwarenessContext,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetForegroundWindow, MONITORINFOF_PRIMARY,
    };
    use windows::core::BOOL;

    pub(crate) fn rect(r: &RECT) -> Rect {
        Rect {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
        }
    }

    /// Makes the process Per-Monitor V2 aware when nothing has yet. The helper's manifest already
    /// does that; a test binary has no manifest, so its tests call this first. True when the
    /// calling thread now reads physical pixels.
    pub fn per_monitor_aware() -> bool {
        // SAFETY: plain Win32 calls with constant arguments.
        unsafe {
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let now = GetThreadDpiAwarenessContext();
            IsValidDpiAwarenessContext(now).as_bool()
                && windows::Win32::UI::HiDpi::AreDpiAwarenessContextsEqual(
                    now,
                    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
                )
                .as_bool()
        }
    }

    unsafe extern "system" fn collect(
        monitor: HMONITOR,
        _: HDC,
        _: *mut RECT,
        data: LPARAM,
    ) -> BOOL {
        // SAFETY: `data` is the `Vec<HMONITOR>` that `list` passed in and outlives the call.
        let list = unsafe { &mut *(data.0 as *mut Vec<HMONITOR>) };
        list.push(monitor);
        BOOL(1)
    }

    /// One monitor by its handle, or `None` when it is gone.
    pub fn describe(monitor: HMONITOR) -> Option<Display> {
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        // SAFETY: `info` is a valid MONITORINFO with its size set.
        if !unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
            return None;
        }
        let (mut dx, mut dy) = (96u32, 96u32);
        // SAFETY: out pointers to locals.
        let dpi = match unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dx, &mut dy) } {
            Ok(()) => dx,
            Err(_) => 96,
        };
        Some(Display {
            handle: monitor.0 as isize,
            bounds: rect(&info.rcMonitor),
            work: rect(&info.rcWork),
            dpi,
            primary: info.dwFlags & MONITORINFOF_PRIMARY != 0,
        })
    }

    /// Every connected monitor, primary first.
    pub fn list() -> Vec<Display> {
        let mut monitors: Vec<HMONITOR> = Vec::new();
        // SAFETY: the callback only pushes into `monitors`, which lives across the call.
        unsafe {
            let _ = EnumDisplayMonitors(
                None,
                None,
                Some(collect),
                LPARAM(&mut monitors as *mut Vec<HMONITOR> as isize),
            );
        }
        let mut out: Vec<Display> = monitors.into_iter().filter_map(describe).collect();
        out.sort_by_key(|d| (!d.primary, d.bounds.left, d.bounds.top));
        out
    }

    /// The pointer in physical pixels.
    pub fn pointer() -> Option<(i32, i32)> {
        let mut p = POINT::default();
        // SAFETY: out pointer to a local.
        unsafe { GetCursorPos(&mut p) }.ok()?;
        Some((p.x, p.y))
    }

    /// The front window's visible frame, if there is a front window.
    pub fn front_window() -> Option<Rect> {
        // SAFETY: no arguments.
        let hwnd: HWND = unsafe { GetForegroundWindow() };
        if hwnd.is_invalid() {
            return None;
        }
        crate::mask::frame_bounds(hwnd)
    }

    /// The display a session looks at now (rule 7).
    pub fn current() -> Option<Display> {
        let all = list();
        let pointer = pointer().unwrap_or((0, 0));
        super::choose(&all, pointer, front_window()).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_keep_aspect_and_never_upscale() {
        assert_eq!(frame_size(1024, 768), (1024, 768));
        assert_eq!(frame_size(1280, 720), (1280, 720));
        assert_eq!(frame_size(2560, 1440), (1280, 720));
        assert_eq!(frame_size(3840, 2160), (1280, 720));
        assert_eq!(frame_size(1440, 2560), (720, 1280));
        assert_eq!(frame_size(3440, 1440), (1280, 536));
        assert_eq!(frame_size(0, 0), (1, 1));
    }

    #[test]
    fn frame_pixels_map_to_the_intended_physical_pixel() {
        // A 150 percent 2560x1440 monitor to the right of a 1920x1080 one.
        let bounds = Rect::new(1920, -180, 2560, 1440);
        let map = FrameMap::new(bounds, 1280, 720);
        assert_eq!(map.to_physical(0.0, 0.0), (1921, -179));
        assert_eq!(map.to_physical(1279.0, 719.0), (4479, 1259));
        // Every physical pixel round-trips within 1 px (one frame pixel is 2 physical pixels).
        for &(x, y) in &[(1920, -180), (2000, 500), (4479, 1259), (3201, 7)] {
            let (fx, fy) = map.to_frame(x, y).unwrap();
            let (px, py) = map.to_physical(f64::from(fx), f64::from(fy));
            assert!(
                (px - x).abs() <= 1 && (py - y).abs() <= 1,
                "{x},{y} -> {px},{py}"
            );
        }
        assert_eq!(map.to_frame(1919, 0), None);
        // At 1:1 the mapping is exact.
        let one = FrameMap::new(Rect::new(0, 0, 1024, 768), 1024, 768);
        for &(x, y) in &[(0, 0), (511, 300), (1023, 767)] {
            assert_eq!(one.to_frame(x, y), Some((x as u32, y as u32)));
            assert_eq!(one.to_physical(f64::from(x), f64::from(y)), (x, y));
        }
    }

    #[test]
    fn masks_round_outward() {
        let map = FrameMap::new(Rect::new(0, 0, 2560, 1440), 1280, 720);
        assert_eq!(
            map.rect_to_frame(&Rect::new(101, 101, 3, 3)),
            Some((50, 50, 2, 2))
        );
        assert_eq!(map.rect_to_frame(&Rect::new(-50, -50, 40, 40)), None);
        assert_eq!(
            map.rect_to_frame(&Rect::new(2500, 1400, 200, 200)),
            Some((1250, 700, 30, 20))
        );
    }

    #[test]
    fn the_front_window_can_pick_another_display() {
        let a = Display {
            handle: 1,
            bounds: Rect::new(0, 0, 1920, 1080),
            work: Rect::new(0, 0, 1920, 1040),
            dpi: 96,
            primary: true,
        };
        let b = Display {
            handle: 2,
            bounds: Rect::new(1920, 0, 2560, 1440),
            work: Rect::new(1920, 0, 2560, 1400),
            dpi: 144,
            primary: false,
        };
        let all = [a, b];
        assert_eq!(choose(&all, (10, 10), None).unwrap().handle, 1);
        assert_eq!(choose(&all, (2000, 10), None).unwrap().handle, 2);
        let mostly_b = Rect::new(1800, 100, 1000, 600);
        assert_eq!(choose(&all, (10, 10), Some(mostly_b)).unwrap().handle, 2);
        let mostly_a = Rect::new(100, 100, 1000, 600);
        assert_eq!(choose(&all, (2000, 10), Some(mostly_a)).unwrap().handle, 1);
        // Off every display, the primary.
        assert_eq!(choose(&all, (-5000, 0), None).unwrap().handle, 1);
    }
}
