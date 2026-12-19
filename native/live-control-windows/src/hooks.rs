//! Low level keyboard and mouse hooks: takeover, idle, double Escape and the per-step
//! acknowledgement of this helper's own input.
//!
//! The rules are the macOS helper's (`TakeoverMachine` in LiveTakeover.swift), kept pure in
//! [`Takeover`] so they test on every OS:
//!
//! - Any input of the person pauses work in flight (`takeover`); work resumes only after 1.5 s
//!   without input (`idle`). A pointer move counts once it leaves a 12 px circle.
//! - Escape twice within 1.5 s stops the session.
//! - This helper's own events carry a tag in `dwExtraInfo` and never count as the person's.
//!
//! On Windows, [`Hooks`] runs `WH_KEYBOARD_LL` and `WH_MOUSE_LL` on a thread of their own with a
//! message loop, and a Raw Input keyboard sink on a second thread, because Windows removes a slow
//! low level hook silently, and on some desktops (the hosted CI runner) never calls a keyboard
//! hook at all while Raw Input still sees every key. Raw Input adds only the key presses the hook
//! missed, so a press is never counted twice.
//!
//! Only an Escape that is neither tagged nor injected counts toward a stop (Raw Input has no
//! injected flag; an event with no device counts as injected). Untagged injected input still
//! pauses work, so another program's input is never mistaken for silence.
//!
//! Each tagged step is acknowledged when either channel saw all of its events: the hook through
//! `dwExtraInfo`, Raw Input through `ExtraInformation`, which carries the same value in 32 bits.
//! That sighting is the only proof Windows gives that an injected event was delivered.

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// A pointer move counts as the person's once it leaves this many pixels around the anchor.
pub const TOLERANCE_PX: f64 = 12.0;
/// The window for a second Escape to stop, in ms.
pub const DOUBLE_ESCAPE_MS: f64 = 1500.0;
/// Quiet needed before work resumes, in ms.
pub const IDLE_AFTER_MS: f64 = 1500.0;

/// One input the hooks saw.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Input {
    /// A key press of the person. `escape` only for a physical Escape that is not a repeat.
    Key {
        escape: bool,
    },
    Click,
    Scroll,
    Move {
        x: f64,
        y: f64,
    },
    /// One of this helper's own events.
    Tagged {
        x: Option<(f64, f64)>,
    },
}

/// What the person's input means for the session.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Output {
    /// A first Escape: the pill shows the hint for the second.
    Escape,
    /// The second Escape within the window: end the session.
    Stop,
    /// Work in flight paused.
    Takeover,
    /// 1.5 s of quiet after a takeover.
    Idle,
}

/// The takeover rules, fed with the hook's own clock in ms.
#[derive(Clone, Debug)]
pub struct Takeover {
    working: bool,
    paused: bool,
    escape_at: Option<f64>,
    anchor: Option<(f64, f64)>,
    last_input: f64,
    /// Every input of the person, pointer moves included. An act is refused when this moved
    /// since the frame it was planned on.
    pub inputs: u64,
}

impl Default for Takeover {
    fn default() -> Self {
        Self::new()
    }
}

impl Takeover {
    pub fn new() -> Self {
        Self {
            working: false,
            paused: false,
            escape_at: None,
            anchor: None,
            last_input: f64::NEG_INFINITY,
            inputs: 0,
        }
    }

    pub fn working(&self) -> bool {
        self.working
    }

    pub fn paused(&self) -> bool {
        self.paused
    }

    /// The desktop's `state`: working while an act may post. `pointer` anchors the move circle.
    pub fn set_working(&mut self, on: bool, pointer: Option<(f64, f64)>) {
        self.working = on;
        self.anchor = pointer;
    }

    /// 1.5 s without the person's input and not paused: a new act may post.
    pub fn quiet(&self, t: f64) -> bool {
        !self.paused && t - self.last_input >= IDLE_AFTER_MS
    }

    /// The hook missed events (it was removed or timed out): count it as the person's input.
    pub fn gap(&mut self, t: f64) -> Vec<Output> {
        self.person(t)
    }

    fn person(&mut self, t: f64) -> Vec<Output> {
        self.last_input = t;
        self.inputs = self.inputs.wrapping_add(1);
        if !self.working || self.paused {
            return Vec::new();
        }
        self.paused = true;
        vec![Output::Takeover]
    }

    pub fn feed(&mut self, input: Input, t: f64) -> Vec<Output> {
        match input {
            Input::Tagged { x } => {
                if x.is_some() {
                    self.anchor = x;
                }
                Vec::new()
            }
            Input::Key { escape: true } => {
                if let Some(at) = self.escape_at
                    && t - at <= DOUBLE_ESCAPE_MS
                {
                    self.escape_at = None;
                    return vec![Output::Stop];
                }
                self.escape_at = Some(t);
                let mut out = vec![Output::Escape];
                out.extend(self.person(t));
                out
            }
            Input::Key { escape: false } | Input::Click | Input::Scroll => self.person(t),
            Input::Move { x, y } => {
                let Some((ax, ay)) = self.anchor else {
                    self.anchor = Some((x, y));
                    if self.paused {
                        self.last_input = t;
                    }
                    return Vec::new();
                };
                if (x - ax).hypot(y - ay) > TOLERANCE_PX {
                    self.anchor = Some((x, y));
                    return self.person(t);
                }
                if self.paused {
                    self.last_input = t;
                }
                Vec::new()
            }
        }
    }

    /// Resumes after 1.5 s without input; the desktop observes again before acting.
    pub fn tick(&mut self, t: f64) -> Option<Output> {
        if !self.paused || t - self.last_input < IDLE_AFTER_MS {
            return None;
        }
        self.paused = false;
        self.anchor = None;
        Some(Output::Idle)
    }
}

/// The helper's clock, in ms with 0.1 ms steps since the helper first read it. Every `t`,
/// `postT` and `ackT` this helper answers uses it, as the Mac helper uses its uptime clock.
pub fn helper_time() -> f64 {
    static EPOCH: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    let ms = EPOCH
        .get_or_init(std::time::Instant::now)
        .elapsed()
        .as_secs_f64()
        * 1000.0;
    (ms * 10.0).round() / 10.0
}

/// The tag this helper puts in `dwExtraInfo`: a fixed mark in the top byte of the low 32 bits
/// and the step's sequence number in the 24 bits below it, so the hook can say which step it saw.
/// It fits 32 bits, so it reads the same whether or not Windows keeps the high half.
pub const TAG_MARK: u32 = 0xA5;
/// Step numbers wrap at this many steps; only the step in flight is ever compared.
pub const TAG_STEPS: u32 = 1 << 24;

pub fn tag(seq: u32) -> usize {
    ((TAG_MARK << 24) | (seq % TAG_STEPS)) as usize
}

/// The step a tagged event belongs to, or `None` for input that is not this helper's.
pub fn tagged(extra: usize) -> Option<u32> {
    let extra = extra as u64;
    (extra >> 24 == u64::from(TAG_MARK)).then_some((extra as u32) % TAG_STEPS)
}

#[cfg(windows)]
pub use windows_hooks::{Event, Hooks};

#[cfg(windows)]
mod windows_hooks {
    use super::{Input, Output, Takeover, helper_time, tagged};
    use std::cell::RefCell;
    use std::collections::HashSet;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::sync::{Arc, Condvar, Mutex};
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::{
        GetRawInputData, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER, RID_INPUT,
        RIDEV_INPUTSINK, RIM_TYPEKEYBOARD, RegisterRawInputDevices,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW,
        GetMessageW, HC_ACTION, HHOOK, KBDLLHOOKSTRUCT, KillTimer, LLKHF_INJECTED, MSG,
        MSLLHOOKSTRUCT, PM_NOREMOVE, PeekMessageW, PostThreadMessageW, RegisterClassW, SetTimer,
        SetWindowsHookExW, UnhookWindowsHookEx, WH_KEYBOARD_LL, WH_MOUSE_LL, WINDOW_EX_STYLE,
        WINDOW_STYLE, WM_INPUT, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN, WM_MBUTTONDOWN,
        WM_MOUSEHWHEEL, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_QUIT, WM_RBUTTONDOWN, WM_SYSKEYDOWN,
        WM_SYSKEYUP, WM_TIMER, WM_XBUTTONDOWN, WNDCLASSW,
    };
    use windows::core::w;

    const VK_ESCAPE: u32 = 0x1B;
    const RI_KEY_BREAK: u16 = 1;

    /// What the hooks tell the session.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub enum Event {
        Escape,
        Takeover,
        Idle,
        /// The session must end; the reason is a protocol stop reason.
        Stop(&'static str),
    }

    #[derive(Default)]
    struct Ack {
        seq: u32,
        /// Events of step `seq` the hook saw, and those Raw Input saw. Either channel alone
        /// proves delivery; they are never added, since both see the same keys.
        hook: u32,
        raw: u32,
        at: f64,
    }

    struct Shared {
        machine: Mutex<Takeover>,
        ack: Mutex<Ack>,
        ack_seen: Condvar,
        events: Mutex<Sender<Event>>,
        /// Escape presses each channel saw, so Raw Input adds only what the hook missed.
        /// Untagged key presses the keyboard hook saw, so Raw Input adds only what it missed.
        hook_downs: Mutex<u64>,
        /// Calls of each hook and how many carried a tag: what a missed acknowledgement is
        /// diagnosed with. Counts only, never keys or positions.
        keyboard_calls: AtomicU64,
        mouse_calls: AtomicU64,
        tagged_calls: AtomicU64,
        raw_calls: AtomicU64,
    }

    impl Shared {
        fn now(&self) -> f64 {
            helper_time()
        }

        fn emit(&self, outputs: Vec<Output>) {
            let Ok(events) = self.events.lock() else {
                return;
            };
            for output in outputs {
                let _ = events.send(match output {
                    Output::Escape => Event::Escape,
                    Output::Stop => Event::Stop("escape"),
                    Output::Takeover => Event::Takeover,
                    Output::Idle => Event::Idle,
                });
            }
        }

        fn feed(&self, input: Input) {
            let t = self.now();
            let outputs = match self.machine.lock() {
                Ok(mut machine) => machine.feed(input, t),
                Err(_) => return,
            };
            self.emit(outputs);
        }

        fn saw_tagged(&self, seq: u32, raw: bool) {
            self.tagged_calls.fetch_add(1, Ordering::Relaxed);
            let t = self.now();
            if let Ok(mut ack) = self.ack.lock() {
                if ack.seq != seq {
                    *ack = Ack {
                        seq,
                        ..Ack::default()
                    };
                }
                if raw {
                    ack.raw += 1;
                } else {
                    ack.hook += 1;
                }
                ack.at = t;
                self.ack_seen.notify_all();
            }
        }
    }

    struct HookThread {
        shared: Arc<Shared>,
        keys_down: HashSet<u32>,
        /// Untagged key presses Raw Input saw on the sink thread.
        raw_downs: u64,
    }

    thread_local! {
        static CURRENT: RefCell<Option<HookThread>> = const { RefCell::new(None) };
    }

    fn with_current(f: impl FnOnce(&mut HookThread)) {
        CURRENT.with(|cell| {
            if let Some(current) = cell.borrow_mut().as_mut() {
                f(current);
            }
        });
    }

    /// Every call of the keyboard hook, before any check: tells "never called" from "called with
    /// another code".
    static KEYBOARD_ENTRIES: AtomicU64 = AtomicU64::new(0);

    unsafe extern "system" fn keyboard_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        KEYBOARD_ENTRIES.fetch_add(1, Ordering::Relaxed);
        if code == HC_ACTION as i32 {
            // SAFETY: for HC_ACTION, lparam points to a KBDLLHOOKSTRUCT for this call.
            let info = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
            let message = wparam.0 as u32;
            with_current(|current| {
                current
                    .shared
                    .keyboard_calls
                    .fetch_add(1, Ordering::Relaxed);
                if let Some(seq) = tagged(info.dwExtraInfo) {
                    current.shared.saw_tagged(seq, false);
                    current.shared.feed(Input::Tagged { x: None });
                    return;
                }
                match message {
                    WM_KEYDOWN | WM_SYSKEYDOWN => {
                        let repeat = !current.keys_down.insert(info.vkCode);
                        let injected = info.flags.0 & LLKHF_INJECTED.0 != 0;
                        let escape = info.vkCode == VK_ESCAPE && !repeat && !injected;
                        if !repeat && let Ok(mut n) = current.shared.hook_downs.lock() {
                            *n += 1;
                        }
                        if !repeat || info.vkCode != VK_ESCAPE {
                            current.shared.feed(Input::Key { escape });
                        }
                    }
                    WM_KEYUP | WM_SYSKEYUP => {
                        current.keys_down.remove(&info.vkCode);
                    }
                    _ => {}
                }
            });
        }
        // SAFETY: passes the event on unchanged; the hook never swallows input.
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code == HC_ACTION as i32 {
            // SAFETY: for HC_ACTION, lparam points to an MSLLHOOKSTRUCT for this call.
            let info = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
            let point = (f64::from(info.pt.x), f64::from(info.pt.y));
            let message = wparam.0 as u32;
            with_current(|current| {
                current.shared.mouse_calls.fetch_add(1, Ordering::Relaxed);
                if let Some(seq) = tagged(info.dwExtraInfo) {
                    current.shared.saw_tagged(seq, false);
                    let moved = message == WM_MOUSEMOVE;
                    current.shared.feed(Input::Tagged {
                        x: moved.then_some(point),
                    });
                    return;
                }
                let input = match message {
                    WM_MOUSEMOVE => Input::Move {
                        x: point.0,
                        y: point.1,
                    },
                    WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_XBUTTONDOWN => {
                        Input::Click
                    }
                    WM_MOUSEWHEEL | WM_MOUSEHWHEEL => Input::Scroll,
                    _ => return,
                };
                current.shared.feed(input);
            });
        }
        // SAFETY: passes the event on unchanged.
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    const TICK_TIMER: usize = 1;

    unsafe extern "system" fn sink_proc(
        hwnd: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match message {
            WM_INPUT => {
                raw_input(HRAWINPUT(lparam.0 as *mut _));
                // SAFETY: WM_INPUT still needs the default processing to free its data.
                unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
            }
            WM_TIMER if wparam.0 == TICK_TIMER => {
                with_current(|current| {
                    let t = current.shared.now();
                    let output = current
                        .shared
                        .machine
                        .lock()
                        .ok()
                        .and_then(|mut m| m.tick(t));
                    current.shared.emit(output.into_iter().collect());
                });
                LRESULT(0)
            }
            // SAFETY: the default handling for every other message.
            _ => unsafe { DefWindowProcW(hwnd, message, wparam, lparam) },
        }
    }

    /// The second channel: a physical Escape the hook did not see (it may have been removed).
    /// Raw Input says nothing of injection, so an event with no device is not counted.
    fn raw_input(handle: HRAWINPUT) {
        let mut data = RAWINPUT::default();
        let mut size = std::mem::size_of::<RAWINPUT>() as u32;
        // SAFETY: reads one raw input record into a buffer of the size given.
        let read = unsafe {
            GetRawInputData(
                handle,
                RID_INPUT,
                Some(&mut data as *mut RAWINPUT as *mut _),
                &mut size,
                std::mem::size_of::<RAWINPUTHEADER>() as u32,
            )
        };
        if read == u32::MAX || data.header.dwType != RIM_TYPEKEYBOARD.0 {
            return;
        }
        // SAFETY: dwType says the union holds a keyboard record.
        let keyboard = unsafe { data.data.keyboard };
        let physical = !data.header.hDevice.is_invalid();
        let vk = u32::from(keyboard.VKey);
        let up = keyboard.Flags & RI_KEY_BREAK != 0;
        with_current(|current| {
            current.shared.raw_calls.fetch_add(1, Ordering::Relaxed);
            // SendInput's dwExtraInfo arrives here in 32 bits, which the tag fits.
            if let Some(seq) = tagged(keyboard.ExtraInformation as usize) {
                current.shared.saw_tagged(seq, true);
                return;
            }
            if up {
                current.keys_down.remove(&vk);
                return;
            }
            if !current.keys_down.insert(vk) {
                return;
            }
            current.raw_downs += 1;
            let hook = current.shared.hook_downs.lock().map(|n| *n).unwrap_or(0);
            if current.raw_downs > hook {
                // The hook missed this press (it was removed, or never called): it counts here.
                if let Ok(mut n) = current.shared.hook_downs.lock() {
                    *n = current.raw_downs;
                }
                let escape = vk == VK_ESCAPE && physical;
                current.shared.feed(Input::Key { escape });
            }
        });
    }

    /// The hooks, installed on their own thread until dropped.
    pub struct Hooks {
        shared: Arc<Shared>,
        /// The hook thread and the sink thread (Raw Input and the idle tick), each with its own
        /// message loop, so a slow message on one never delays a hook call on the other.
        threads: Vec<(u32, JoinHandle<()>)>,
        raw_input: bool,
    }

    impl Hooks {
        /// Installs both hooks and the Raw Input sink. Fails when either hook cannot install,
        /// which `access` reports as `inputMonitoring: restricted`.
        pub fn install() -> Result<(Hooks, Receiver<Event>), String> {
            Self::install_with(true)
        }

        /// As `install`, with or without the Raw Input keyboard channel.
        pub fn install_with(raw_input: bool) -> Result<(Hooks, Receiver<Event>), String> {
            let want_raw = raw_input;
            let (sender, events) = mpsc::channel();
            let shared = Arc::new(Shared {
                machine: Mutex::new(Takeover::new()),
                ack: Mutex::new(Ack::default()),
                ack_seen: Condvar::new(),
                events: Mutex::new(sender),
                hook_downs: Mutex::new(0),
                keyboard_calls: AtomicU64::new(0),
                mouse_calls: AtomicU64::new(0),
                tagged_calls: AtomicU64::new(0),
                raw_calls: AtomicU64::new(0),
            });
            let mut threads = Vec::new();
            let mut raw_input = false;
            for (name, sink) in [("persi-hooks", false), ("persi-hook-sink", true)] {
                let (ready_send, ready) = mpsc::channel::<Result<(u32, bool), String>>();
                let thread_shared = shared.clone();
                let thread = std::thread::Builder::new()
                    .name(name.into())
                    .spawn(move || {
                        if sink {
                            run_sink(thread_shared, ready_send, want_raw)
                        } else {
                            run_hooks(thread_shared, ready_send)
                        }
                    })
                    .map_err(|e| e.to_string())?;
                let started = ready
                    .recv_timeout(Duration::from_secs(5))
                    .map_err(|_| format!("the {name} thread did not start"))
                    .and_then(|r| r);
                match started {
                    Ok((id, raw)) => {
                        raw_input |= raw;
                        threads.push((id, thread));
                    }
                    Err(e) => {
                        let hooks = Hooks {
                            shared,
                            threads,
                            raw_input,
                        };
                        drop(hooks);
                        return Err(e);
                    }
                }
            }
            Ok((
                Hooks {
                    shared,
                    threads,
                    raw_input,
                },
                events,
            ))
        }

        /// Whether the Raw Input Escape channel registered.
        pub fn raw_input(&self) -> bool {
            self.raw_input
        }

        /// The helper clock (`helper_time`).
        pub fn now(&self) -> f64 {
            self.shared.now()
        }

        /// Clears the record of seen steps before step `seq` posts.
        pub fn expect(&self, seq: u32) {
            if let Ok(mut ack) = self.shared.ack.lock() {
                *ack = Ack {
                    seq,
                    ..Ack::default()
                };
            }
        }

        /// Waits until the hook saw `count` events of step `seq`, and returns when it saw the
        /// last one, on the hook clock. `None` after `timeout`.
        pub fn wait_ack(&self, seq: u32, count: u32, timeout: Duration) -> Option<f64> {
            let deadline = Instant::now() + timeout;
            let mut ack = self.shared.ack.lock().ok()?;
            loop {
                if ack.seq == seq && ack.hook.max(ack.raw) >= count {
                    return Some(ack.at);
                }
                let left = deadline.checked_duration_since(Instant::now())?;
                ack = self.shared.ack_seen.wait_timeout(ack, left).ok()?.0;
            }
        }

        pub fn set_working(&self, on: bool, pointer: Option<(f64, f64)>) {
            if let Ok(mut machine) = self.shared.machine.lock() {
                machine.set_working(on, pointer);
            }
        }

        pub fn quiet(&self) -> bool {
            let t = self.now();
            self.shared
                .machine
                .lock()
                .map(|m| m.quiet(t))
                .unwrap_or(false)
        }

        pub fn paused(&self) -> bool {
            self.shared
                .machine
                .lock()
                .map(|m| m.paused())
                .unwrap_or(true)
        }

        /// Every input of the person so far, pointer moves included.
        /// How often each hook ran: keyboard calls, mouse calls, calls with this helper's tag,
        /// and Raw Input keyboard records.
        pub fn calls(&self) -> (u64, u64, u64, u64) {
            (
                self.shared.keyboard_calls.load(Ordering::Relaxed),
                self.shared.mouse_calls.load(Ordering::Relaxed),
                self.shared.tagged_calls.load(Ordering::Relaxed),
                self.shared.raw_calls.load(Ordering::Relaxed),
            )
        }

        /// Calls of the keyboard hook procedure in this process, whatever their code.
        pub fn keyboard_entries() -> u64 {
            KEYBOARD_ENTRIES.load(Ordering::Relaxed)
        }

        pub fn inputs(&self) -> u64 {
            self.shared.machine.lock().map(|m| m.inputs).unwrap_or(0)
        }

        /// The hook missed what it should have seen: count it as the person's input.
        pub fn gap(&self) {
            let t = self.now();
            let outputs = match self.shared.machine.lock() {
                Ok(mut machine) => machine.gap(t),
                Err(_) => return,
            };
            self.shared.emit(outputs);
        }

        /// Sends one event to the session, as the hooks do.
        pub fn emit(&self, event: Event) {
            if let Ok(events) = self.shared.events.lock() {
                let _ = events.send(event);
            }
        }
    }

    impl Drop for Hooks {
        fn drop(&mut self) {
            for (id, thread) in self.threads.drain(..) {
                // SAFETY: asks the thread's message loop to end; it cleans up on the way out.
                let _ = unsafe { PostThreadMessageW(id, WM_QUIT, WPARAM(0), LPARAM(0)) };
                let _ = thread.join();
            }
        }
    }

    fn set_current(shared: &Arc<Shared>) {
        CURRENT.with(|cell| {
            *cell.borrow_mut() = Some(HookThread {
                shared: shared.clone(),
                keys_down: HashSet::new(),
                raw_downs: 0,
            })
        });
    }

    /// The message loop of a thread, until WM_QUIT.
    unsafe fn pump() {
        let mut msg = MSG::default();
        // SAFETY: the standard loop on this thread's own queue.
        unsafe {
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                DispatchMessageW(&msg);
            }
        }
    }

    /// The hook thread: both low level hooks and nothing else, so every call returns at once.
    fn run_hooks(shared: Arc<Shared>, ready: Sender<Result<(u32, bool), String>>) {
        // SAFETY: plain Win32 calls on this thread; the hooks live as long as its loop.
        unsafe {
            let module = match GetModuleHandleW(None) {
                Ok(m) => m,
                Err(e) => {
                    let _ = ready.send(Err(e.to_string()));
                    return;
                }
            };
            set_current(&shared);
            // The queue exists before the hooks do, so the first call finds the loop.
            let mut msg = MSG::default();
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            let keyboard =
                SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), Some(module.into()), 0);
            let mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), Some(module.into()), 0);
            let (keyboard, mouse): (HHOOK, HHOOK) = match (keyboard, mouse) {
                (Ok(k), Ok(m)) => (k, m),
                (k, m) => {
                    if let Ok(k) = k {
                        let _ = UnhookWindowsHookEx(k);
                    }
                    if let Ok(m) = m {
                        let _ = UnhookWindowsHookEx(m);
                    }
                    let _ = ready.send(Err("a low level hook did not install".into()));
                    return;
                }
            };
            let _ = ready.send(Ok((GetCurrentThreadId(), false)));
            pump();
            let _ = UnhookWindowsHookEx(keyboard);
            let _ = UnhookWindowsHookEx(mouse);
            CURRENT.with(|cell| *cell.borrow_mut() = None);
        }
    }

    /// The sink thread: the Raw Input Escape channel and the 100 ms idle tick.
    fn run_sink(shared: Arc<Shared>, ready: Sender<Result<(u32, bool), String>>, raw: bool) {
        // SAFETY: plain Win32 calls on this thread; the sink window lives as long as its loop.
        unsafe {
            let module = match GetModuleHandleW(None) {
                Ok(m) => m,
                Err(e) => {
                    let _ = ready.send(Err(e.to_string()));
                    return;
                }
            };
            set_current(&shared);
            let class = WNDCLASSW {
                lpfnWndProc: Some(sink_proc),
                hInstance: module.into(),
                lpszClassName: w!("PersiJarvisHookSink"),
                ..Default::default()
            };
            RegisterClassW(&class);
            // Raw Input with RIDEV_INPUTSINK needs a real window, not a message-only one.
            let Ok(sink) = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("PersiJarvisHookSink"),
                w!(""),
                WINDOW_STYLE(0),
                0,
                0,
                0,
                0,
                None,
                None,
                Some(module.into()),
                None,
            ) else {
                let _ = ready.send(Err("the hook sink window did not open".into()));
                return;
            };
            let device = RAWINPUTDEVICE {
                usUsagePage: 0x01,
                usUsage: 0x06,
                dwFlags: RIDEV_INPUTSINK,
                hwndTarget: sink,
            };
            let raw = raw
                && RegisterRawInputDevices(&[device], std::mem::size_of::<RAWINPUTDEVICE>() as u32)
                    .is_ok();
            SetTimer(Some(sink), TICK_TIMER, 100, None);
            let _ = ready.send(Ok((GetCurrentThreadId(), raw)));
            pump();
            let _ = KillTimer(Some(sink), TICK_TIMER);
            let _ = DestroyWindow(sink);
            CURRENT.with(|cell| *cell.borrow_mut() = None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pauses_resumes_and_stops_like_the_mac_helper() {
        let mut m = Takeover::new();
        // Idle: input counts but pauses nothing.
        assert!(m.feed(Input::Click, 0.0).is_empty());
        assert!(!m.quiet(1000.0));
        assert!(m.quiet(1500.0));
        m.set_working(true, Some((100.0, 100.0)));
        // Moves inside the 12 px circle and tagged events are not the person.
        assert!(
            m.feed(Input::Move { x: 108.0, y: 100.0 }, 2000.0)
                .is_empty()
        );
        assert!(
            m.feed(
                Input::Tagged {
                    x: Some((300.0, 300.0))
                },
                2001.0
            )
            .is_empty()
        );
        assert!(
            m.feed(Input::Move { x: 305.0, y: 300.0 }, 2002.0)
                .is_empty()
        );
        assert_eq!(
            m.feed(Input::Move { x: 330.0, y: 300.0 }, 2003.0),
            [Output::Takeover]
        );
        assert!(m.paused());
        assert!(m.feed(Input::Key { escape: false }, 2500.0).is_empty());
        assert_eq!(m.tick(3999.0), None, "1.5 s of quiet from the last input");
        assert_eq!(m.tick(4000.0), Some(Output::Idle));
        assert!(!m.paused());
        // Escape twice within 1.5 s stops; a later one starts over.
        assert_eq!(
            m.feed(Input::Key { escape: true }, 5000.0),
            [Output::Escape, Output::Takeover]
        );
        assert_eq!(m.feed(Input::Key { escape: true }, 6500.0), [Output::Stop]);
        assert_eq!(
            m.feed(Input::Key { escape: true }, 9000.0),
            [Output::Escape]
        );
        assert_eq!(
            m.feed(Input::Key { escape: true }, 10_501.0),
            [Output::Escape]
        );
        // A gap in what the hook saw counts as the person's input.
        let mut g = Takeover::new();
        g.set_working(true, None);
        assert_eq!(g.gap(1.0), [Output::Takeover]);
    }

    #[test]
    fn tags_carry_the_step() {
        assert_eq!(tagged(tag(7)), Some(7));
        assert_eq!(tagged(tag(TAG_STEPS - 1)), Some(TAG_STEPS - 1));
        assert_eq!(tagged(tag(TAG_STEPS)), Some(0));
        assert_eq!(
            tagged(0x1_A500_0001),
            None,
            "bits above the low 32 are not a tag"
        );
        assert_eq!(tagged(0), None);
        assert_eq!(tagged(7), None);
    }
}
