//! Masking of protected windows in a captured frame (design D-06).
//!
//! Windows Graphics Capture has no process filter, so the helper blacks out every window of
//! Persi, of a protected app and of the helper itself, by its visible frame plus a margin. It
//! samples masked windows every few milliseconds and before and after each copy, retries while
//! the list is changing, and masks every place a window held around the frame's composition
//! time ([`covering`]), so a window that moved during the capture cannot leak. Windows that Windows
//! itself keeps out of capture (the helper's overlays) need no mask and get none.
//!
//! It serves no capability by itself: capture.rs uses it for `observe`.

use crate::displays::Rect;

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// Pixels added on every side of a masked window's visible frame, for resize borders and the
/// edge pixels of a scaled frame.
pub const MARGIN: i32 = 4;

/// What to mask. The helper builds it with [`Policy::helper`]; a test names its own windows.
#[derive(Clone, Debug, Default)]
pub struct Policy {
    /// Every window of these processes.
    pub pids: Vec<u32>,
    /// These windows, by HWND value.
    pub windows: Vec<isize>,
    /// Every window of Persi and of the protected apps (`WINDOWS_DENIED_APP_IDS` and
    /// `WINDOWS_PERSI_APP_IDS`), by app id.
    pub protected_apps: bool,
}

impl Policy {
    /// The helper's policy: its own windows, its parent's (Persi) and every protected app.
    pub fn helper(own_pid: u32, parent_pid: Option<u32>) -> Self {
        let mut pids = vec![own_pid];
        pids.extend(parent_pid);
        Policy {
            pids,
            windows: Vec::new(),
            protected_apps: true,
        }
    }

    /// True when a window of `pid` with app id `app` (if readable) is masked.
    pub fn masks(&self, hwnd: isize, pid: u32, app: Option<&str>) -> bool {
        self.windows.contains(&hwnd)
            || self.pids.contains(&pid)
            || (self.protected_apps && app.is_some_and(crate::protocol::is_denied_windows_app))
    }
}

/// True when two mask lists cover the same windows at the same places, in any order.
pub fn same(a: &[Rect], b: &[Rect]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut a = a.to_vec();
    let mut b = b.to_vec();
    let key = |r: &Rect| (r.left, r.top, r.right, r.bottom);
    a.sort_by_key(key);
    b.sort_by_key(key);
    a == b
}

/// How long the compositor may lag a window move, in 100 ns units (inferred: a few display
/// refreshes, with room for a busy machine).
pub const COMPOSE_LAG: i64 = 50 * 10_000;

/// The mask for a frame composed at `composed`, from timed mask lists (oldest first, times in
/// 100 ns units on the clock of `composed`): every list read since `composed - COMPOSE_LAG`, plus
/// the newest list read before then. The capturer samples masked windows every few
/// milliseconds, so a window that moved around the composition is masked at every place it held.
pub fn covering(history: &[(i64, Vec<Rect>)], composed: i64) -> Vec<Rect> {
    let since = composed.saturating_sub(COMPOSE_LAG);
    let first = history.iter().rposition(|(t, _)| *t <= since).unwrap_or(0);
    let mut out: Vec<Rect> = Vec::new();
    for (_, list) in &history[first..] {
        for r in list {
            if !out.contains(r) {
                out.push(*r);
            }
        }
    }
    out
}

/// Blacks out every rectangle in a BGRA buffer of `width` by `height` pixels whose top left pixel
/// is the physical pixel `origin`. Rectangles are physical pixels; each is grown by [`MARGIN`].
/// Returns the number of pixels blacked out.
pub fn apply(
    bgra: &mut [u8],
    width: u32,
    height: u32,
    stride: usize,
    origin: (i32, i32),
    rects: &[Rect],
) -> usize {
    let buffer = Rect::new(origin.0, origin.1, width as i32, height as i32);
    let mut count = 0;
    for r in rects {
        let clip = r.outset(MARGIN).intersect(&buffer);
        if clip.is_empty() {
            continue;
        }
        let x0 = (clip.left - origin.0) as usize;
        let x1 = (clip.right - origin.0) as usize;
        for y in (clip.top - origin.1) as usize..(clip.bottom - origin.1) as usize {
            let row = &mut bgra[y * stride + x0 * 4..y * stride + x1 * 4];
            for px in row.chunks_exact_mut(4) {
                px.copy_from_slice(&[0, 0, 0, 255]);
            }
            count += x1 - x0;
        }
    }
    count
}

#[cfg(windows)]
pub use self::win::*;

#[cfg(windows)]
mod win {
    use super::Policy;
    use crate::displays::Rect;
    use std::collections::HashMap;
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{
        DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowDisplayAffinity, GetWindowRect, GetWindowThreadProcessId, IsIconic,
        IsWindowVisible, WDA_EXCLUDEFROMCAPTURE,
    };
    use windows::core::{BOOL, PWSTR};

    /// A window's visible frame: DWM's extended frame bounds, which leave out the drop shadow,
    /// else its window rectangle.
    pub fn frame_bounds(hwnd: HWND) -> Option<Rect> {
        let mut r = RECT::default();
        // SAFETY: `r` is a RECT and the size passed is its size.
        let dwm = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                &mut r as *mut RECT as *mut _,
                size_of::<RECT>() as u32,
            )
        };
        // SAFETY: out pointer to a local.
        if dwm.is_err() && unsafe { GetWindowRect(hwnd, &mut r) }.is_err() {
            return None;
        }
        let rect = crate::displays::rect(&r);
        (!rect.is_empty()).then_some(rect)
    }

    /// True when the window is on screen: visible, not minimized and not cloaked (another virtual
    /// desktop, a suspended Store app).
    pub fn on_screen(hwnd: HWND) -> bool {
        // SAFETY: plain queries on a window handle; a stale handle reads as not visible.
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return false;
            }
            let mut cloaked: u32 = 0;
            let _ = DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut _,
                size_of::<u32>() as u32,
            );
            cloaked == 0
        }
    }

    /// The app id of a process (its exe file name, `protocol::windows_app_id`), or `None`.
    pub fn app_id(pid: u32) -> Option<String> {
        // SAFETY: the handle is closed below; the buffer outlives the call.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let read = QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            );
            let _ = CloseHandle(process);
            read.ok()?;
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            let name = path.rsplit(['\\', '/']).next()?;
            crate::protocol::windows_app_id(name)
        }
    }

    /// One top-level window on screen.
    #[derive(Clone, Debug)]
    pub struct Window {
        pub hwnd: isize,
        pub pid: u32,
        pub bounds: Rect,
    }

    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> BOOL {
        // SAFETY: `data` is the `Vec<HWND>` that `windows` passed in and outlives the call.
        let list = unsafe { &mut *(data.0 as *mut Vec<HWND>) };
        list.push(hwnd);
        BOOL(1)
    }

    /// Every top-level window on screen, front to back.
    pub fn windows() -> Vec<Window> {
        let mut handles: Vec<HWND> = Vec::new();
        // SAFETY: the callback only pushes into `handles`, which lives across the call.
        unsafe {
            let _ = EnumWindows(
                Some(collect),
                LPARAM(&mut handles as *mut Vec<HWND> as isize),
            );
        }
        handles
            .into_iter()
            .filter(|&h| on_screen(h))
            .filter_map(|h| {
                let mut pid = 0u32;
                // SAFETY: out pointer to a local.
                unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
                Some(Window {
                    hwnd: h.0 as isize,
                    pid,
                    bounds: frame_bounds(h)?,
                })
            })
            .collect()
    }

    /// True when Windows keeps the window out of every capture (`WDA_EXCLUDEFROMCAPTURE`), as
    /// it does the helper's own overlays: it never reaches a frame, so it needs no mask.
    pub fn excluded_from_capture(hwnd: isize) -> bool {
        let mut affinity = 0u32;
        // SAFETY: out pointer to a local; a stale handle fails and reads as not excluded.
        unsafe { GetWindowDisplayAffinity(HWND(hwnd as *mut _), &mut affinity) }.is_ok()
            && affinity == WDA_EXCLUDEFROMCAPTURE.0
    }

    /// Every on-screen window the policy masks, now. A window Windows already excludes from
    /// capture is left out, so the helper's own overlays never black out what they point at.
    pub fn protected_windows(policy: &Policy) -> Vec<Window> {
        let mut apps: HashMap<u32, Option<String>> = HashMap::new();
        windows()
            .into_iter()
            .filter(|w| !excluded_from_capture(w.hwnd))
            .filter(|w| {
                let app = if policy.protected_apps {
                    apps.entry(w.pid).or_insert_with(|| app_id(w.pid)).clone()
                } else {
                    None
                };
                policy.masks(w.hwnd, w.pid, app.as_deref())
            })
            .collect()
    }

    /// The visible frames of every window the policy masks, now.
    pub fn protected_rects(policy: &Policy) -> Vec<Rect> {
        protected_windows(policy)
            .into_iter()
            .map(|w| w.bounds)
            .collect()
    }

    /// The visible frames of these windows now, skipping any no longer on screen. Cheap enough
    /// to call every few milliseconds.
    pub fn bounds_of(hwnds: &[isize]) -> Vec<Rect> {
        hwnds
            .iter()
            .map(|&h| HWND(h as *mut _))
            .filter(|&h| on_screen(h))
            .filter_map(frame_bounds)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_compare_in_any_order() {
        let a = Rect::new(0, 0, 10, 10);
        let b = Rect::new(5, 5, 10, 10);
        assert!(same(&[a, b], &[b, a]));
        assert!(!same(&[a, b], &[a]));
        assert!(!same(&[a], &[Rect::new(0, 0, 10, 11)]));
    }

    #[test]
    fn a_frame_is_masked_wherever_a_window_was_while_it_was_composed() {
        let ms = |v: i64| v * 10_000;
        let (a, b, c, d) = (
            Rect::new(0, 0, 10, 10),
            Rect::new(20, 0, 10, 10),
            Rect::new(40, 0, 10, 10),
            Rect::new(60, 0, 10, 10),
        );
        let history = vec![
            (ms(0), vec![a]),
            (ms(500), vec![b]),
            (ms(990), vec![c]),
            (ms(1000), vec![d]),
        ];
        // Composed at 1000: the lag reaches back to 950, so b (the newest list before 950), c
        // and d.
        assert_eq!(covering(&history, ms(1000)), vec![b, c, d]);
        // Composed long after: only the newest list.
        assert_eq!(covering(&history, ms(2000)), vec![d]);
        // Composed before every list: all of them.
        let early = vec![(ms(200), vec![a]), (ms(250), vec![b])];
        assert_eq!(covering(&early, ms(210)), vec![a, b]);
        assert!(covering(&[], 0).is_empty());
    }

    #[test]
    fn the_policy_masks_by_window_process_and_app() {
        let p = Policy::helper(10, Some(20));
        assert!(p.masks(1, 10, None));
        assert!(p.masks(1, 20, None));
        assert!(p.masks(1, 30, Some("persi.exe")));
        assert!(p.masks(1, 30, Some("1password.exe")));
        assert!(!p.masks(1, 30, Some("notepad.exe")));
        assert!(!p.masks(1, 30, None));
        let only = Policy {
            windows: vec![7],
            ..Policy::default()
        };
        assert!(only.masks(7, 1, None));
        assert!(!only.masks(8, 1, Some("persi.exe")));
    }

    #[test]
    fn apply_blacks_out_with_the_margin_and_clips() {
        let (w, h) = (40u32, 30u32);
        let stride = w as usize * 4;
        let mut buf = vec![200u8; stride * h as usize];
        // The buffer's top left is physical (100, 50). A 10x10 window at (110, 60).
        let n = apply(
            &mut buf,
            w,
            h,
            stride,
            (100, 50),
            &[Rect::new(110, 60, 10, 10)],
        );
        let side = (10 + 2 * MARGIN) as usize;
        assert_eq!(n, side * side);
        let px = |x: usize, y: usize| &buf[y * stride + x * 4..y * stride + x * 4 + 4];
        assert_eq!(px(6, 6), [0, 0, 0, 255]);
        assert_eq!(px(23, 23), [0, 0, 0, 255]);
        assert_eq!(px(5, 6), [200, 200, 200, 200]);
        assert_eq!(px(24, 24), [200, 200, 200, 200]);
        // Partly off the buffer: clipped, no panic.
        let n = apply(
            &mut buf,
            w,
            h,
            stride,
            (100, 50),
            &[Rect::new(90, 40, 15, 15)],
        );
        assert_eq!(n, (5 + MARGIN as usize) * (5 + MARGIN as usize));
        assert_eq!(
            apply(&mut buf, w, h, stride, (100, 50), &[Rect::new(0, 0, 5, 5)]),
            0
        );
    }
}
