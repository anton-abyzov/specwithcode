//! Display capture for `observe` (design section 5.1): Windows Graphics Capture of one monitor
//! with the cursor left out, a Direct3D 11 readback, the exclusion mask, then a scaled JPEG with
//! the long edge at most 1280 px, never upscaled.
//!
//! A [`Capturer`] keeps one capture session per display. Windows delivers a frame only when the
//! screen changed, so the newest delivered frame is the screen now. The mask list is read when
//! each frame arrives and before and after each copy. [`Capturer::grab`] retries while the list
//! read before and after differ, then masks every place a window held while the frame was
//! composed (`mask::covering`).
//!
//! Not routed by dispatch yet, so it serves no capability: hello must list only what is served.

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// Standard base64 with padding, for the `frame.jpeg` field.
pub fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            chunk.get(1).copied().unwrap_or(0),
            chunk.get(2).copied().unwrap_or(0),
        ];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

/// The `frame` object of an `observe` reply.
pub fn frame_value(jpeg: &[u8], width: u32, height: u32) -> serde_json::Value {
    serde_json::json!({"jpeg": base64(jpeg), "width": width, "height": height})
}

/// For each output position, the source positions it averages and their weights (a box filter
/// that covers the source exactly once).
fn box_weights(src: u32, dst: u32) -> Vec<Vec<(usize, f32)>> {
    let k = f64::from(src) / f64::from(dst.max(1));
    (0..dst)
        .map(|d| {
            let (a, b) = (f64::from(d) * k, f64::from(d + 1) * k);
            let mut out = Vec::new();
            let mut s = a.floor();
            while s < b {
                let w = (b.min(s + 1.0) - a.max(s)) / k;
                if w > 0.0 && (s as u32) < src {
                    out.push((s as usize, w as f32));
                }
                s += 1.0;
            }
            out
        })
        .collect()
}

/// Scales a BGRA image to `dw` by `dh` by area averaging, the right filter for shrinking a
/// screen. Returns tightly packed BGRA with opaque alpha. Never upscales: a larger target is
/// the caller's mistake and is clamped to the source size.
pub fn downscale(bgra: &[u8], w: u32, h: u32, stride: usize, dw: u32, dh: u32) -> Vec<u8> {
    let (dw, dh) = (dw.clamp(1, w.max(1)), dh.clamp(1, h.max(1)));
    let xs = box_weights(w, dw);
    let ys = box_weights(h, dh);
    // Columns first, into floats, then rows.
    let mut tmp = vec![0f32; dw as usize * h as usize * 3];
    for y in 0..h as usize {
        let row = &bgra[y * stride..y * stride + w as usize * 4];
        for (dx, taps) in xs.iter().enumerate() {
            let mut acc = [0f32; 3];
            for &(sx, wt) in taps {
                for c in 0..3 {
                    acc[c] += f32::from(row[sx * 4 + c]) * wt;
                }
            }
            tmp[(y * dw as usize + dx) * 3..][..3].copy_from_slice(&acc);
        }
    }
    let mut out = vec![255u8; dw as usize * dh as usize * 4];
    for (dy, taps) in ys.iter().enumerate() {
        for dx in 0..dw as usize {
            let mut acc = [0f32; 3];
            for &(sy, wt) in taps {
                let i = (sy * dw as usize + dx) * 3;
                for c in 0..3 {
                    acc[c] += tmp[i + c] * wt;
                }
            }
            let o = (dy * dw as usize + dx) * 4;
            for c in 0..3 {
                out[o + c] = acc[c].round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    out
}

/// Why a frame could not be had.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CaptureError {
    /// This Windows has no Windows Graphics Capture.
    Unsupported,
    /// The display is gone, or its size changed: pick it again.
    DisplayChanged,
    /// No frame arrived in time.
    Timeout,
    /// A masked window kept moving while the frame was taken.
    Unstable,
    /// A Windows call failed.
    Api(String),
}

impl std::fmt::Display for CaptureError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CaptureError::Unsupported => write!(f, "screen capture is not supported here"),
            CaptureError::DisplayChanged => write!(f, "the display changed"),
            CaptureError::Timeout => write!(f, "no frame arrived in time"),
            CaptureError::Unstable => write!(f, "a protected window moved during capture"),
            CaptureError::Api(e) => write!(f, "{e}"),
        }
    }
}

/// A captured display at its source size: BGRA rows, masked.
#[derive(Clone, Debug)]
pub struct Frame {
    pub bgra: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub stride: usize,
    /// The display's physical rectangle, so pixel (0, 0) is `bounds.left, bounds.top`.
    pub bounds: crate::displays::Rect,
    /// The masked rectangles, physical.
    pub masked: Vec<crate::displays::Rect>,
    /// Pixels blacked out.
    pub masked_pixels: usize,
    /// When Windows delivered it.
    pub arrived: std::time::Instant,
    /// Delivery number in this session, from 1.
    pub seq: u64,
    /// When the compositor made it, in 100 ns units of the performance counter (`now_100ns`).
    pub composed: i64,
}

impl Frame {
    /// The BGRA value of a physical pixel, or `None` off this frame.
    pub fn pixel(&self, x: i32, y: i32) -> Option<[u8; 4]> {
        if !self.bounds.contains(x, y) {
            return None;
        }
        let i = (y - self.bounds.top) as usize * self.stride + (x - self.bounds.left) as usize * 4;
        Some([
            self.bgra[i],
            self.bgra[i + 1],
            self.bgra[i + 2],
            self.bgra[i + 3],
        ])
    }
}

#[cfg(windows)]
pub use self::win::*;

#[cfg(windows)]
mod win {
    use super::{CaptureError, Frame};
    use crate::displays::{Display, Rect};
    use crate::mask::{self, Policy};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Condvar, Mutex};
    use std::time::{Duration, Instant};
    use windows::Foundation::TypedEventHandler;
    use windows::Graphics::Capture::{
        Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem,
        GraphicsCaptureSession,
    };
    use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
    use windows::Graphics::DirectX::DirectXPixelFormat;
    use windows::Win32::Foundation::HMODULE;
    use windows::Win32::Graphics::Direct3D::{
        D3D_DRIVER_TYPE, D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP,
    };
    use windows::Win32::Graphics::Direct3D11::{
        D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ,
        D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
    };
    use windows::Win32::Graphics::Dxgi::IDXGIDevice;
    use windows::Win32::Graphics::Gdi::HMONITOR;
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_ContainerFormatJpeg, GUID_WICPixelFormat24bppBGR,
        GUID_WICPixelFormat32bppBGRA, IWICBitmapEncoder, IWICBitmapFrameEncode, IWICImagingFactory,
        WICBitmapDitherTypeNone, WICBitmapEncoderNoCache, WICBitmapPaletteTypeCustom,
    };
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoIncrementMTAUsage,
        CoInitializeEx, STREAM_SEEK_CUR,
    };
    use windows::Win32::System::WinRT::Direct3D11::{
        CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
    };
    use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
    use windows::core::{GUID, HRESULT, IInspectable, Interface};

    fn api(e: windows::core::Error) -> CaptureError {
        CaptureError::Api(format!("{:#010x}", e.code().0))
    }

    /// Joins the calling thread to the multithreaded apartment. Harmless when it already is.
    ///
    /// It also keeps the process's multithreaded apartment alive for good. The Windows crate
    /// caches activation factories process-wide; without this, a thread that joined the
    /// apartment and then ended can take the apartment down with it, and the next use of a cached
    /// factory from another thread reads freed memory.
    pub fn com_init() {
        static KEEP: std::sync::Once = std::sync::Once::new();
        // SAFETY: no pointers; the cookie is never released, so the apartment lives as long as
        // the process.
        KEEP.call_once(|| {
            let _ = unsafe { CoIncrementMTAUsage() };
        });
        // SAFETY: no pointers; a thread already in an apartment just gets a status back.
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    }

    /// True when Windows Graphics Capture exists here.
    pub fn supported() -> bool {
        com_init();
        GraphicsCaptureSession::IsSupported().unwrap_or(false)
    }

    /// A Direct3D 11 device that can read frames back: the GPU, else WARP (no GPU on a hosted
    /// runner).
    fn device() -> Result<(ID3D11Device, ID3D11DeviceContext, &'static str), CaptureError> {
        let mut last = None;
        for (kind, name) in [
            (D3D_DRIVER_TYPE_HARDWARE, "hardware"),
            (D3D_DRIVER_TYPE_WARP, "warp"),
        ] {
            match create(kind) {
                Ok((d, c)) => return Ok((d, c, name)),
                Err(e) => last = Some(e),
            }
        }
        Err(api(last.expect("two attempts")))
    }

    fn create(kind: D3D_DRIVER_TYPE) -> windows::core::Result<(ID3D11Device, ID3D11DeviceContext)> {
        let mut device = None;
        let mut context = None;
        // SAFETY: out pointers to locals.
        unsafe {
            D3D11CreateDevice(
                None,
                kind,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
        }
        Ok((
            device.ok_or_else(|| windows::core::Error::from(HRESULT(-1)))?,
            context.ok_or_else(|| windows::core::Error::from(HRESULT(-1)))?,
        ))
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn QueryPerformanceCounter(count: *mut i64) -> i32;
        fn QueryPerformanceFrequency(frequency: *mut i64) -> i32;
    }

    /// The performance counter in 100 ns units: the clock of a frame's `SystemRelativeTime`.
    pub fn now_100ns() -> i64 {
        let (mut count, mut frequency) = (0i64, 0i64);
        // SAFETY: out pointers to locals; both calls always succeed on Windows XP and later.
        unsafe {
            QueryPerformanceCounter(&mut count);
            QueryPerformanceFrequency(&mut frequency);
        }
        (i128::from(count) * 10_000_000 / i128::from(frequency.max(1))) as i64
    }

    struct Arrived {
        frame: Direct3D11CaptureFrame,
        seq: u64,
        at: Instant,
        composed: i64,
    }

    /// Mask lists older than this (100 ns units) are dropped, except the newest of them.
    const HISTORY: i64 = 2 * 10_000_000;
    /// How often the sampler reads the masked windows' places, and how often it looks for new
    /// masked windows.
    const SAMPLE: Duration = Duration::from_millis(4);
    const REFRESH: Duration = Duration::from_millis(250);

    #[derive(Default)]
    struct Latest {
        arrived: Option<Arrived>,
        seq: u64,
        /// Set when the capturer is dropped: later deliveries are closed at once.
        closed: bool,
        /// Mask lists from the time they were read (100 ns units), oldest first; a list is kept
        /// only when it differs from the one before.
        history: std::collections::VecDeque<(i64, Vec<Rect>)>,
    }

    impl Latest {
        fn record(&mut self, at: i64, list: Vec<Rect>) {
            if self
                .history
                .back()
                .is_some_and(|(_, last)| mask::same(last, &list))
            {
                return;
            }
            self.history.push_back((at, list));
            while self.history.len() > 2 && self.history[1].0 + HISTORY < at {
                self.history.pop_front();
            }
        }
    }

    /// Reads the masked windows' places every few milliseconds until `stop`.
    fn sample(latest: Shared, policy: Policy, stop: Arc<AtomicBool>) {
        let mut hwnds: Vec<isize> = Vec::new();
        let mut refreshed: Option<Instant> = None;
        while !stop.load(Ordering::SeqCst) {
            let list = if refreshed.is_none_or(|t| t.elapsed() >= REFRESH) {
                let found = mask::protected_windows(&policy);
                hwnds = found.iter().map(|w| w.hwnd).collect();
                refreshed = Some(Instant::now());
                found.into_iter().map(|w| w.bounds).collect()
            } else {
                mask::bounds_of(&hwnds)
            };
            let at = now_100ns();
            if let Ok(mut l) = latest.0.lock() {
                if l.closed {
                    return;
                }
                l.record(at, list);
            }
            std::thread::sleep(SAMPLE);
        }
    }

    type Shared = Arc<(Mutex<Latest>, Condvar)>;

    /// One display's capture session.
    pub struct Capturer {
        display: Display,
        policy: Policy,
        context: ID3D11DeviceContext,
        device: ID3D11Device,
        staging: Option<(u32, u32, ID3D11Texture2D)>,
        pool: Direct3D11CaptureFramePool,
        session: GraphicsCaptureSession,
        token: i64,
        latest: Shared,
        sampler: Option<std::thread::JoinHandle<()>>,
        sampling: Arc<AtomicBool>,
        /// Which Direct3D device kind is in use: `hardware` or `warp`.
        pub driver: &'static str,
        /// From `new` to the first delivered frame.
        pub first_frame: Option<Duration>,
    }

    impl Capturer {
        /// Starts capturing `display`, masking what `policy` names, with the cursor left out.
        pub fn new(display: Display, policy: Policy) -> Result<Self, CaptureError> {
            com_init();
            if !GraphicsCaptureSession::IsSupported().unwrap_or(false) {
                return Err(CaptureError::Unsupported);
            }
            let (device, context, driver) = device()?;
            let dxgi: IDXGIDevice = device.cast().map_err(api)?;
            // SAFETY: a valid DXGI device from the line above.
            let inspectable: IInspectable =
                unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }.map_err(api)?;
            let d3d: IDirect3DDevice = inspectable.cast().map_err(api)?;
            let interop =
                windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
                    .map_err(api)?;
            // SAFETY: the handle came from EnumDisplayMonitors; a stale one fails the call.
            let item: GraphicsCaptureItem =
                unsafe { interop.CreateForMonitor(HMONITOR(display.handle as *mut _)) }
                    .map_err(|_| CaptureError::DisplayChanged)?;
            let size = item.Size().map_err(api)?;
            if size.Width != display.bounds.width() || size.Height != display.bounds.height() {
                return Err(CaptureError::DisplayChanged);
            }
            let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
                &d3d,
                DirectXPixelFormat::B8G8R8A8UIntNormalized,
                2,
                size,
            )
            .map_err(api)?;
            let latest: Shared = Arc::default();
            let shared = latest.clone();
            let handler_policy = policy.clone();
            let token = pool
                .FrameArrived(
                    &TypedEventHandler::<Direct3D11CaptureFramePool, IInspectable>::new(
                        move |sender, _| {
                            let Some(pool) = sender.as_ref() else {
                                return Ok(());
                            };
                            let Ok(frame) = pool.TryGetNextFrame() else {
                                return Ok(());
                            };
                            let at = Instant::now();
                            let composed = frame
                                .SystemRelativeTime()
                                .map(|t| t.duration)
                                .unwrap_or_else(|_| now_100ns());
                            let mask = mask::protected_rects(&handler_policy);
                            let read = now_100ns();
                            let (lock, ready) = &*shared;
                            if let Ok(mut l) = lock.lock() {
                                if l.closed {
                                    let _ = frame.Close();
                                    return Ok(());
                                }
                                l.seq += 1;
                                let seq = l.seq;
                                // The frame it replaces goes back to the pool when dropped here.
                                l.arrived = Some(Arrived {
                                    frame,
                                    seq,
                                    at,
                                    composed,
                                });
                                l.record(read, mask);
                                ready.notify_all();
                            }
                            Ok(())
                        },
                    ),
                )
                .map_err(api)?;
            let session = match pool.CreateCaptureSession(&item) {
                Ok(s) => s,
                Err(e) => {
                    let _ = pool.RemoveFrameArrived(token);
                    let _ = pool.Close();
                    return Err(api(e));
                }
            };
            session.SetIsCursorCaptureEnabled(false).map_err(api)?;
            let sampling = Arc::new(AtomicBool::new(false));
            let sampler = {
                let (latest, policy, stop) = (latest.clone(), policy.clone(), sampling.clone());
                std::thread::Builder::new()
                    .name("persi-mask-sampler".into())
                    .spawn(move || sample(latest, policy, stop))
                    .ok()
            };
            let started = Instant::now();
            let start = session.StartCapture().map_err(api);
            let mut capturer = Capturer {
                display,
                policy,
                context,
                device,
                staging: None,
                pool,
                session,
                token,
                latest,
                sampler,
                sampling,
                driver,
                first_frame: None,
            };
            start?;
            if capturer.sampler.is_none() {
                return Err(CaptureError::Api("no mask sampler".into()));
            }
            capturer.wait_newer(0, Duration::from_secs(3))?;
            capturer.first_frame = Some(started.elapsed());
            Ok(capturer)
        }

        pub fn display(&self) -> &Display {
            &self.display
        }

        /// False when the cursor would be drawn into frames.
        pub fn cursor_hidden(&self) -> bool {
            self.session
                .IsCursorCaptureEnabled()
                .map(|on| !on)
                .unwrap_or(false)
        }

        /// Waits until a frame newer than `seq` has arrived; returns its number.
        fn wait_newer(&self, seq: u64, timeout: Duration) -> Result<u64, CaptureError> {
            let (lock, ready) = &*self.latest;
            let deadline = Instant::now() + timeout;
            let mut l = lock
                .lock()
                .map_err(|_| CaptureError::Api("poisoned".into()))?;
            while l.seq <= seq {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err(CaptureError::Timeout);
                }
                l = ready
                    .wait_timeout(l, left)
                    .map_err(|_| CaptureError::Api("poisoned".into()))?
                    .0;
            }
            Ok(l.seq)
        }

        /// Waits up to `timeout` for a frame newer than `seq` (a change on screen). For a test
        /// that just changed the screen and needs the frame that shows it.
        pub fn grab_after(&mut self, seq: u64, timeout: Duration) -> Result<Frame, CaptureError> {
            self.wait_newer(seq, timeout)?;
            self.grab()
        }

        fn record(&self, list: Vec<Rect>) -> Result<(), CaptureError> {
            let (lock, _) = &*self.latest;
            let mut l = lock
                .lock()
                .map_err(|_| CaptureError::Api("poisoned".into()))?;
            l.record(now_100ns(), list);
            Ok(())
        }

        /// The screen now, masked: the newest delivered frame. While a masked window is moving
        /// (the lists read before and after the copy differ) it retries on newer frames for up
        /// to 300 ms, then gives up with `Unstable`.
        pub fn grab(&mut self) -> Result<Frame, CaptureError> {
            let deadline = Instant::now() + Duration::from_millis(300);
            loop {
                let before = mask::protected_rects(&self.policy);
                self.record(before.clone())?;
                let (frame, seq, at, composed) = {
                    let (lock, _) = &*self.latest;
                    let l = lock
                        .lock()
                        .map_err(|_| CaptureError::Api("poisoned".into()))?;
                    let a = l.arrived.as_ref().ok_or(CaptureError::Timeout)?;
                    (a.frame.clone(), a.seq, a.at, a.composed)
                };
                let mut out = self.read(&frame, seq, at)?;
                out.composed = composed;
                drop(frame);
                let after = mask::protected_rects(&self.policy);
                self.record(after.clone())?;
                if mask::same(&before, &after) {
                    let cover = {
                        let (lock, _) = &*self.latest;
                        let l = lock
                            .lock()
                            .map_err(|_| CaptureError::Api("poisoned".into()))?;
                        let history: Vec<(i64, Vec<Rect>)> = l.history.iter().cloned().collect();
                        mask::covering(&history, composed)
                    };
                    out.masked_pixels = mask::apply(
                        &mut out.bgra,
                        out.width,
                        out.height,
                        out.stride,
                        (out.bounds.left, out.bounds.top),
                        &cover,
                    );
                    out.masked = cover;
                    return Ok(out);
                }
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err(CaptureError::Unstable);
                }
                // A moved window repaints, so a newer frame comes; a static screen with a
                // changed list (a window just hidden) gets a fresh read on the next pass.
                let _ = self.wait_newer(seq, left.min(Duration::from_millis(50)));
            }
        }

        /// Copies one delivered frame into memory.
        fn read(
            &mut self,
            frame: &Direct3D11CaptureFrame,
            seq: u64,
            at: Instant,
        ) -> Result<Frame, CaptureError> {
            let content = frame.ContentSize().map_err(api)?;
            let (w, h) = (
                self.display.bounds.width() as u32,
                self.display.bounds.height() as u32,
            );
            if content.Width as u32 != w || content.Height as u32 != h {
                return Err(CaptureError::DisplayChanged);
            }
            let surface = frame.Surface().map_err(api)?;
            let access: IDirect3DDxgiInterfaceAccess = surface.cast().map_err(api)?;
            // SAFETY: the surface is a Direct3D 11 texture of this device.
            let texture: ID3D11Texture2D = unsafe { access.GetInterface() }.map_err(api)?;
            let staging = self.staging(w, h)?;
            // SAFETY: both textures belong to this device and have the same size and format;
            // the immediate context is used only from this thread.
            unsafe { self.context.CopyResource(&staging, &texture) };
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            // SAFETY: staging has CPU read access; it is unmapped below.
            unsafe {
                self.context
                    .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                    .map_err(api)?;
            }
            let stride = w as usize * 4;
            let mut bgra = vec![0u8; stride * h as usize];
            for y in 0..h as usize {
                // SAFETY: the mapped texture has `h` rows of `RowPitch` bytes, each at least
                // `stride` long.
                let row = unsafe {
                    std::slice::from_raw_parts(
                        (mapped.pData as *const u8).add(y * mapped.RowPitch as usize),
                        stride,
                    )
                };
                bgra[y * stride..(y + 1) * stride].copy_from_slice(row);
            }
            // SAFETY: mapped above.
            unsafe { self.context.Unmap(&staging, 0) };
            Ok(Frame {
                bgra,
                width: w,
                height: h,
                stride,
                bounds: self.display.bounds,
                masked: Vec::new(),
                masked_pixels: 0,
                arrived: at,
                seq,
                composed: 0,
            })
        }

        fn staging(&mut self, w: u32, h: u32) -> Result<ID3D11Texture2D, CaptureError> {
            if let Some((sw, sh, t)) = &self.staging
                && *sw == w
                && *sh == h
            {
                return Ok(t.clone());
            }
            let desc = D3D11_TEXTURE2D_DESC {
                Width: w,
                Height: h,
                MipLevels: 1,
                ArraySize: 1,
                Format: windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: windows::Win32::Graphics::Dxgi::Common::DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut texture = None;
            // SAFETY: a valid description and an out pointer to a local.
            unsafe { self.device.CreateTexture2D(&desc, None, Some(&mut texture)) }.map_err(api)?;
            let t = texture.ok_or_else(|| CaptureError::Api("no staging texture".into()))?;
            self.staging = Some((w, h, t.clone()));
            Ok(t)
        }

        /// The newest delivery number.
        pub fn seq(&self) -> u64 {
            self.latest.0.lock().map(|l| l.seq).unwrap_or(0)
        }
    }

    impl Drop for Capturer {
        /// Closes the held frame before the pool and the device it came from, so no frame
        /// outlives them on another thread.
        fn drop(&mut self) {
            self.sampling.store(true, Ordering::SeqCst);
            if let Some(t) = self.sampler.take() {
                let _ = t.join();
            }
            let held = {
                let (lock, _) = &*self.latest;
                lock.lock().ok().and_then(|mut l| {
                    l.closed = true;
                    l.history.clear();
                    l.arrived.take()
                })
            };
            if let Some(a) = held {
                let _ = a.frame.Close();
            }
            let _ = self.pool.RemoveFrameArrived(self.token);
            let _ = self.session.Close();
            let _ = self.pool.Close();
        }
    }

    /// Calls a COM method by its vtable slot. Two WIC methods take an `IPropertyBag2` that the
    /// crate exposes only with a feature this crate does not enable; both accept NULL there.
    ///
    /// # Safety
    /// `this` must be a live COM pointer whose vtable has a method at `slot` with the signature
    /// `F`.
    unsafe fn slot<F: Copy>(this: *mut core::ffi::c_void, slot: usize) -> F {
        // SAFETY: per the contract above, the vtable pointer is the first word of the object
        // and has at least `slot + 1` entries.
        unsafe {
            let vtable = *(this as *const *const usize);
            let entry = *vtable.add(slot);
            std::mem::transmute_copy::<usize, F>(&entry)
        }
    }

    // Slot numbers from wincodec.h: IUnknown takes 0 to 2. IWICBitmapEncoder: Initialize 3,
    // GetContainerFormat 4, GetEncoderInfo 5, SetColorContexts 6, SetPalette 7, SetThumbnail 8,
    // SetPreview 9, CreateNewFrame 10. IWICBitmapFrameEncode: Initialize 3.
    const ENCODER_CREATE_NEW_FRAME: usize = 10;
    const FRAME_INITIALIZE: usize = 3;
    type CreateNewFrame = unsafe extern "system" fn(
        *mut core::ffi::c_void,
        *mut *mut core::ffi::c_void,
        *mut *mut core::ffi::c_void,
    ) -> HRESULT;
    type FrameInitialize =
        unsafe extern "system" fn(*mut core::ffi::c_void, *mut core::ffi::c_void) -> HRESULT;

    /// A masked frame as a JPEG of `width` by `height` (see `displays::frame_size`), scaled
    /// by area averaging (`downscale`) and encoded by WIC.
    pub fn jpeg(frame: &Frame, width: u32, height: u32) -> Result<Vec<u8>, CaptureError> {
        jpeg_bgra(
            &frame.bgra,
            frame.width,
            frame.height,
            frame.stride,
            width,
            height,
        )
    }

    /// A BGRA buffer as a JPEG of `width` by `height`.
    pub fn jpeg_bgra(
        bgra: &[u8],
        src_w: u32,
        src_h: u32,
        stride: usize,
        width: u32,
        height: u32,
    ) -> Result<Vec<u8>, CaptureError> {
        com_init();
        // Never upscaled.
        let (width, height) = (width.clamp(1, src_w.max(1)), height.clamp(1, src_h.max(1)));
        let scaled;
        let (pixels, stride) = if (width, height) == (src_w, src_h) {
            (&bgra[..stride * src_h as usize], stride)
        } else {
            scaled = super::downscale(bgra, src_w, src_h, stride, width, height);
            (&scaled[..], width as usize * 4)
        };
        // SAFETY: WIC calls on objects created here; buffers outlive every call that reads or
        // writes them.
        unsafe {
            let factory: IWICImagingFactory =
                CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)
                    .map_err(api)?;
            let bitmap = factory
                .CreateBitmapFromMemory(
                    width,
                    height,
                    &GUID_WICPixelFormat32bppBGRA,
                    stride as u32,
                    pixels,
                )
                .map_err(api)?;
            let converter = factory.CreateFormatConverter().map_err(api)?;
            converter
                .Initialize(
                    &bitmap,
                    &GUID_WICPixelFormat24bppBGR,
                    WICBitmapDitherTypeNone,
                    None,
                    0.0,
                    WICBitmapPaletteTypeCustom,
                )
                .map_err(api)?;
            // A JPEG is never larger than its raw pixels plus headers.
            let mut out = vec![0u8; width as usize * height as usize * 3 + 64 * 1024];
            let stream = factory.CreateStream().map_err(api)?;
            // WIC writes into this memory through the pointer the slice carries; `out` is not
            // touched again until the encoder is done.
            let target = std::slice::from_raw_parts(out.as_mut_ptr(), out.len());
            stream.InitializeFromMemory(target).map_err(api)?;
            let encoder: IWICBitmapEncoder = factory
                .CreateEncoder(&GUID_ContainerFormatJpeg, std::ptr::null())
                .map_err(api)?;
            encoder
                .Initialize(&stream, WICBitmapEncoderNoCache)
                .map_err(api)?;
            let mut raw: *mut core::ffi::c_void = std::ptr::null_mut();
            let create: CreateNewFrame = slot(encoder.as_raw(), ENCODER_CREATE_NEW_FRAME);
            create(encoder.as_raw(), &mut raw, std::ptr::null_mut())
                .ok()
                .map_err(api)?;
            let frame = IWICBitmapFrameEncode::from_raw(raw);
            let init: FrameInitialize = slot(frame.as_raw(), FRAME_INITIALIZE);
            init(frame.as_raw(), std::ptr::null_mut())
                .ok()
                .map_err(api)?;
            frame.SetSize(width, height).map_err(api)?;
            let mut format: GUID = GUID_WICPixelFormat24bppBGR;
            frame.SetPixelFormat(&mut format).map_err(api)?;
            frame
                .WriteSource(&converter, std::ptr::null())
                .map_err(api)?;
            frame.Commit().map_err(api)?;
            encoder.Commit().map_err(api)?;
            let mut len = 0u64;
            stream
                .Seek(0, STREAM_SEEK_CUR, Some(&mut len))
                .map_err(api)?;
            out.truncate(len as usize);
            Ok(out)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_the_standard_vectors() {
        // RFC 4648 section 10.
        for (input, want) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(input.as_bytes()), want);
        }
        assert_eq!(base64(&[0xff, 0xd8, 0xff]), "/9j/");
    }

    #[test]
    fn downscale_averages_areas_and_never_upscales() {
        // 4x2 to 2x1: each output pixel is the mean of a 2x2 block.
        let px = |v: u8| [v, v, v, 255];
        let mut src = Vec::new();
        for v in [0u8, 100, 200, 250, 50, 150, 0, 0] {
            src.extend_from_slice(&px(v));
        }
        let out = downscale(&src, 4, 2, 16, 2, 1);
        assert_eq!(out, [75, 75, 75, 255, 113, 113, 113, 255]);
        // A non-integer ratio keeps a flat colour flat and the edge between two halves sharp.
        let (w, h) = (2560u32, 1440u32);
        let mut big = vec![0u8; (w * h * 4) as usize];
        for y in 0..h as usize {
            for x in 0..w as usize {
                let v = if x < 1280 { 40 } else { 220 };
                big[(y * w as usize + x) * 4..][..4].copy_from_slice(&[v, v / 2, 10, 255]);
            }
        }
        let small = downscale(&big, w, h, w as usize * 4, 1280, 536);
        assert_eq!(small.len(), 1280 * 536 * 4);
        assert_eq!(&small[0..4], &[40, 20, 10, 255]);
        assert_eq!(&small[(1279 * 4)..(1280 * 4)], &[220, 110, 10, 255]);
        assert_eq!(&small[(639 * 4)..(640 * 4)], &[40, 20, 10, 255]);
        assert_eq!(&small[(640 * 4)..(641 * 4)], &[220, 110, 10, 255]);
        // Asked to grow, it keeps the source size.
        assert_eq!(downscale(&src, 4, 2, 16, 8, 4).len(), 4 * 2 * 4);
    }

    #[test]
    fn the_frame_object_has_the_wire_keys() {
        let v = frame_value(&[0xff, 0xd8], 2, 1);
        assert_eq!(v["jpeg"], "/9g=");
        assert_eq!(v["width"], 2);
        assert_eq!(v["height"], 1);
        assert_eq!(v.as_object().unwrap().len(), 3);
    }
}
