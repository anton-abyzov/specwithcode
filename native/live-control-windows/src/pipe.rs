//! The agent pipe on Windows: one JSON object per line in each direction, at most
//! `MAX_RECORD_BYTES` a record with its newline, the same framing the macOS helper reads on fd 3.
//!
//! Electron main spawns the helper with `stdio: ["pipe", "ignore", "ignore", <slot 3>]` and
//! `PERSI_AGENT_PIPE=3`. On Windows libuv hands the slot 3 HANDLE to the child inside
//! `STARTUPINFO.lpReserved2`, laid out as `u32 count`, `u8 crt_flags[count]`,
//! `HANDLE handles[count]` with no padding. The helper reads that block itself.
//!
//! Slot 3 arrives in one of two modes:
//! - `"overlapped"` (what the desktop spawns on Windows): the handle allows overlapped I/O, so a
//!   reader thread can wait in `ReadFile` while another thread writes an event.
//! - `"pipe"`: the handle is synchronous. Windows queues every call on a synchronous handle
//!   behind the pending one, so a blocked read would hold back every reply and event. The helper
//!   never blocks in a read on such a handle: it peeks for bytes and reads only what is there.
//!
//! stdin is the liveness pipe and is never written: its end, or the end of the parent named by
//! `--parent-pid`, stops the helper. Other systems read fd 3, so the framing and dispatch can be
//! exercised on any machine.

use std::io;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

/// `LIVE_AGENT_MAX_RECORD_BYTES` in packages/shared/src/liveAgent/limits.ts.
pub const MAX_RECORD_BYTES: usize = 4 * 1024 * 1024;

/// Splits a byte stream into newline-terminated records. A record over the cap is dropped whole,
/// up to and including its newline.
pub struct LineSplitter {
    cap: usize,
    pending: Vec<u8>,
    discarding: bool,
    dropped: usize,
}

impl LineSplitter {
    pub fn new(cap: usize) -> Self {
        Self {
            cap,
            pending: Vec::new(),
            discarding: false,
            dropped: 0,
        }
    }

    /// Records dropped for being over the cap.
    #[allow(dead_code)]
    pub fn dropped(&self) -> usize {
        self.dropped
    }

    pub fn push(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        let mut lines = Vec::new();
        let mut rest = bytes;
        while let Some(end) = rest.iter().position(|&b| b == b'\n') {
            let piece = &rest[..end];
            if self.discarding {
                self.discarding = false;
            } else if self.pending.len() + piece.len() < self.cap {
                self.pending.extend_from_slice(piece);
                lines.push(std::mem::take(&mut self.pending));
            } else {
                self.dropped += 1;
            }
            self.pending.clear();
            rest = &rest[end + 1..];
        }
        if !self.discarding {
            if self.pending.len() + rest.len() + 1 > self.cap {
                self.pending.clear();
                self.discarding = true;
                self.dropped += 1;
            } else {
                self.pending.extend_from_slice(rest);
            }
        }
        lines
    }
}

/// Why the helper could not open its pipe. Each maps to exit code 2, as on macOS; the detail
/// is kept for a debugger, since stdout and stderr are not read.
#[derive(Debug)]
#[allow(dead_code)]
pub enum OpenError {
    /// `PERSI_AGENT_PIPE` is missing or names something this helper does not read.
    NoEnv,
    /// Slot 3 did not arrive, or is not a pipe.
    NoPipe(&'static str),
    Io(io::Error),
}

enum Command {
    Record(Vec<u8>),
    Flush(mpsc::Sender<()>),
}

/// Reads whole records from the pipe.
pub struct PipeReader {
    inner: imp::Reader,
    splitter: LineSplitter,
    ready: std::collections::VecDeque<Vec<u8>>,
}

impl PipeReader {
    /// The next record without its newline, or `None` once the pipe ends or fails.
    pub fn next_line(&mut self) -> Option<Vec<u8>> {
        let mut buffer = vec![0u8; 64 * 1024];
        loop {
            if let Some(line) = self.ready.pop_front() {
                return Some(line);
            }
            match self.inner.read(&mut buffer) {
                Ok(0) | Err(_) => return None,
                Ok(count) => self.ready.extend(self.splitter.push(&buffer[..count])),
            }
        }
    }
}

/// A serial writer on its own thread, so a slow reader on the desktop side never stalls the
/// thread that hears the person's stop keys.
#[derive(Clone)]
pub struct PipeWriter {
    commands: mpsc::Sender<Command>,
}

impl PipeWriter {
    fn start(mut inner: imp::Writer) -> Self {
        let (commands, queue) = mpsc::channel::<Command>();
        thread::Builder::new()
            .name("persi.agent.pipe.write".into())
            .spawn(move || {
                let mut broken = false;
                for command in queue {
                    match command {
                        Command::Record(bytes) if !broken => {
                            broken = inner.write_all(&bytes).is_err();
                        }
                        Command::Record(_) => {}
                        Command::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            })
            .expect("pipe writer thread");
        Self { commands }
    }

    /// Queues one newline-terminated record.
    pub fn send(&self, record: Vec<u8>) {
        debug_assert!(record.last() == Some(&b'\n'));
        let _ = self.commands.send(Command::Record(record));
    }

    /// Waits until every queued record was written or abandoned.
    pub fn flush(&self, timeout: Duration) -> bool {
        let (done, wait) = mpsc::channel();
        if self.commands.send(Command::Flush(done)).is_err() {
            return false;
        }
        wait.recv_timeout(timeout).is_ok()
    }
}

/// How slot 3 arrived. The desktop spawns with `"overlapped"` on Windows; `Synchronous` is what
/// plain `"pipe"` gives, and is served by peeking instead of a blocking read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Transport {
    #[cfg(windows)]
    Overlapped,
    #[cfg(windows)]
    Synchronous,
    /// Not Windows: fd 3.
    #[cfg(not(windows))]
    Fd3,
}

impl Transport {
    pub fn name(self) -> &'static str {
        match self {
            #[cfg(windows)]
            Transport::Overlapped => "overlapped",
            #[cfg(windows)]
            Transport::Synchronous => "synchronous",
            #[cfg(not(windows))]
            Transport::Fd3 => "fd3",
        }
    }
}

/// Opens the pipe `PERSI_AGENT_PIPE` names. Only `3` is read today.
pub fn open_from_env() -> Result<(PipeReader, PipeWriter, Transport), OpenError> {
    match std::env::var("PERSI_AGENT_PIPE") {
        Ok(value) if value == "3" => {}
        _ => return Err(OpenError::NoEnv),
    }
    let (reader, writer, transport) = imp::open_slot3()?;
    Ok((
        PipeReader {
            inner: reader,
            splitter: LineSplitter::new(MAX_RECORD_BYTES),
            ready: Default::default(),
        },
        PipeWriter::start(writer),
        transport,
    ))
}

/// Calls `on_end` once stdin, the liveness pipe, ends or fails. It is never written.
pub fn watch_liveness(on_end: impl FnOnce() + Send + 'static) {
    thread::Builder::new()
        .name("persi.agent.liveness".into())
        .spawn(move || {
            use std::io::Read;
            let mut byte = [0u8; 1];
            let mut stdin = io::stdin();
            loop {
                match stdin.read(&mut byte) {
                    Ok(0) => break,
                    Ok(_) => continue,
                    Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
            on_end();
        })
        .expect("liveness thread");
}

/// Calls `on_end` once the process `pid` exits, or at once when it cannot be opened.
pub fn watch_parent(pid: u32, on_end: impl FnOnce() + Send + 'static) {
    thread::Builder::new()
        .name("persi.agent.parent".into())
        .spawn(move || {
            imp::wait_for_process(pid);
            on_end();
        })
        .expect("parent watch thread");
}

#[cfg(windows)]
mod imp {
    use super::OpenError;
    use std::io;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use windows::Wdk::Storage::FileSystem::{
        FILE_MODE_INFORMATION, FileModeInformation, NtQueryInformationFile,
    };
    use windows::Win32::Foundation::{
        CloseHandle, ERROR_BROKEN_PIPE, ERROR_IO_PENDING, ERROR_MORE_DATA, ERROR_NO_DATA,
        ERROR_PIPE_NOT_CONNECTED, HANDLE,
    };
    use windows::Win32::Storage::FileSystem::{FILE_TYPE_PIPE, GetFileType, ReadFile, WriteFile};
    use windows::Win32::System::IO::{GetOverlappedResult, IO_STATUS_BLOCK, OVERLAPPED};
    use windows::Win32::System::Pipes::PeekNamedPipe;
    use windows::Win32::System::Threading::{
        CreateEventW, GetStartupInfoW, INFINITE, OpenProcess, PROCESS_SYNCHRONIZE, STARTUPINFOW,
        WaitForSingleObject,
    };

    /// `FOPEN` in the CRT flags libuv writes for an open slot.
    const FOPEN: u8 = 0x01;
    /// `FILE_SYNCHRONOUS_IO_ALERT | FILE_SYNCHRONOUS_IO_NONALERT` in `FILE_MODE_INFORMATION.Mode`.
    const SYNCHRONOUS_MODES: u32 = 0x10 | 0x20;

    #[derive(Clone, Copy)]
    struct Handle(HANDLE);
    // SAFETY: a pipe handle is a kernel object reference; Windows allows its use from any thread.
    unsafe impl Send for Handle {}
    unsafe impl Sync for Handle {}

    /// The slot 3 HANDLE from this process's startup block, checked to be an open pipe.
    fn slot3_handle() -> Result<HANDLE, OpenError> {
        let mut info = STARTUPINFOW {
            cb: size_of::<STARTUPINFOW>() as u32,
            ..Default::default()
        };
        // SAFETY: `info` is a valid, sized STARTUPINFOW.
        unsafe { GetStartupInfoW(&mut info) };
        let base = info.lpReserved2 as *const u8;
        let size = info.cbReserved2 as usize;
        if base.is_null() || size < 4 {
            return Err(OpenError::NoPipe("no inherited slots"));
        }
        // SAFETY: at least 4 bytes are present; the block has no alignment guarantee.
        let count = unsafe { std::ptr::read_unaligned(base as *const u32) } as usize;
        let pointer = size_of::<usize>();
        let needed = count
            .checked_mul(1 + pointer)
            .and_then(|n| n.checked_add(4))
            .ok_or(OpenError::NoPipe("slot count overflows"))?;
        if count <= 3 || needed > size {
            return Err(OpenError::NoPipe("slot 3 was not passed"));
        }
        // SAFETY: offsets are inside the `size` bytes checked above.
        let flags = unsafe { *base.add(4 + 3) };
        let raw =
            unsafe { std::ptr::read_unaligned(base.add(4 + count + 3 * pointer) as *const usize) };
        let handle = HANDLE(raw as *mut core::ffi::c_void);
        if flags & FOPEN == 0 || handle.is_invalid() {
            return Err(OpenError::NoPipe("slot 3 is closed"));
        }
        // SAFETY: GetFileType accepts any handle value and reports unknown ones.
        if unsafe { GetFileType(handle) } != FILE_TYPE_PIPE {
            return Err(OpenError::NoPipe("slot 3 is not a pipe"));
        }
        Ok(handle)
    }

    /// Whether the handle was opened without `FILE_FLAG_OVERLAPPED`.
    fn is_synchronous(handle: HANDLE) -> Result<bool, OpenError> {
        let mut status = IO_STATUS_BLOCK::default();
        let mut mode = FILE_MODE_INFORMATION::default();
        // SAFETY: both out pointers are valid for their sizes.
        let result = unsafe {
            NtQueryInformationFile(
                handle,
                &mut status,
                &mut mode as *mut _ as *mut core::ffi::c_void,
                size_of::<FILE_MODE_INFORMATION>() as u32,
                FileModeInformation,
            )
        };
        if result.is_err() {
            return Err(OpenError::NoPipe("slot 3 mode is unreadable"));
        }
        Ok(mode.Mode & SYNCHRONOUS_MODES != 0)
    }

    fn ended(error: &windows::core::Error) -> bool {
        [ERROR_BROKEN_PIPE, ERROR_NO_DATA, ERROR_PIPE_NOT_CONNECTED]
            .iter()
            .any(|code| error.code() == code.to_hresult())
    }

    /// One manual-reset event per direction, reused for every overlapped call.
    struct Event(Handle);

    impl Event {
        fn new() -> io::Result<Self> {
            // SAFETY: an unnamed manual-reset event with default security.
            let event =
                unsafe { CreateEventW(None, true, false, None) }.map_err(io::Error::other)?;
            Ok(Self(Handle(event)))
        }
    }

    impl Drop for Event {
        fn drop(&mut self) {
            // SAFETY: the event is owned here and closed once.
            unsafe {
                let _ = CloseHandle(self.0.0);
            }
        }
    }

    enum Mode {
        Overlapped(Event),
        Synchronous(Arc<Mutex<()>>),
    }

    pub struct Reader {
        handle: Handle,
        mode: Mode,
    }

    pub struct Writer {
        handle: Handle,
        mode: Mode,
    }

    pub fn open_slot3() -> Result<(Reader, Writer, super::Transport), OpenError> {
        let handle = Handle(slot3_handle()?);
        if is_synchronous(handle.0)? {
            let lock = Arc::new(Mutex::new(()));
            Ok((
                Reader {
                    handle,
                    mode: Mode::Synchronous(lock.clone()),
                },
                Writer {
                    handle,
                    mode: Mode::Synchronous(lock),
                },
                super::Transport::Synchronous,
            ))
        } else {
            Ok((
                Reader {
                    handle,
                    mode: Mode::Overlapped(Event::new().map_err(OpenError::Io)?),
                },
                Writer {
                    handle,
                    mode: Mode::Overlapped(Event::new().map_err(OpenError::Io)?),
                },
                super::Transport::Overlapped,
            ))
        }
    }

    /// Starts one overlapped call and waits for it. `Ok(0)` means the pipe ended.
    fn overlapped(
        handle: HANDLE,
        event: &Event,
        start: impl FnOnce(*mut OVERLAPPED) -> windows::core::Result<()>,
    ) -> io::Result<usize> {
        let mut call = OVERLAPPED {
            hEvent: event.0.0,
            ..Default::default()
        };
        match start(&mut call) {
            Ok(()) => {}
            Err(error) if error.code() == ERROR_IO_PENDING.to_hresult() => {}
            Err(error) if ended(&error) => return Ok(0),
            Err(error) => return Err(io::Error::other(error)),
        }
        let mut count = 0u32;
        // SAFETY: `call` lives until the call completes; the wait makes sure it has.
        match unsafe { GetOverlappedResult(handle, &call, &mut count, true) } {
            Ok(()) => Ok(count as usize),
            Err(error) if error.code() == ERROR_MORE_DATA.to_hresult() => Ok(count as usize),
            Err(error) if ended(&error) => Ok(0),
            Err(error) => Err(io::Error::other(error)),
        }
    }

    impl Reader {
        pub fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            let handle = self.handle.0;
            match &self.mode {
                Mode::Overlapped(event) => loop {
                    // SAFETY: the buffer outlives the call, which `overlapped` waits for.
                    let count = overlapped(handle, event, |call| unsafe {
                        ReadFile(handle, Some(&mut buffer[..]), None, Some(call))
                    })?;
                    // A zero-byte message is not an end on a byte pipe; an end reports an error.
                    if count > 0 {
                        return Ok(count);
                    }
                    if !self.alive() {
                        return Ok(0);
                    }
                },
                Mode::Synchronous(lock) => loop {
                    {
                        let _turn = lock.lock().unwrap_or_else(|e| e.into_inner());
                        let mut available = 0u32;
                        // SAFETY: only the byte count is read; no buffer is passed.
                        if let Err(error) = unsafe {
                            PeekNamedPipe(handle, None, 0, None, Some(&mut available), None)
                        } {
                            return if ended(&error) {
                                Ok(0)
                            } else {
                                Err(io::Error::other(error))
                            };
                        }
                        if available > 0 {
                            let want = (available as usize).min(buffer.len());
                            let mut count = 0u32;
                            // SAFETY: `want` bytes are waiting, so the read does not block.
                            return match unsafe {
                                ReadFile(handle, Some(&mut buffer[..want]), Some(&mut count), None)
                            } {
                                Ok(()) => Ok(count as usize),
                                Err(error) if ended(&error) => Ok(0),
                                Err(error) => Err(io::Error::other(error)),
                            };
                        }
                    }
                    std::thread::sleep(Duration::from_millis(2));
                },
            }
        }

        fn alive(&self) -> bool {
            let mut available = 0u32;
            // SAFETY: only the byte count is read.
            unsafe { PeekNamedPipe(self.handle.0, None, 0, None, Some(&mut available), None) }
                .is_ok()
        }
    }

    impl Writer {
        pub fn write_all(&mut self, mut bytes: &[u8]) -> io::Result<()> {
            let handle = self.handle.0;
            while !bytes.is_empty() {
                let written = match &self.mode {
                    // SAFETY: the bytes outlive the call, which `overlapped` waits for.
                    Mode::Overlapped(event) => overlapped(handle, event, |call| unsafe {
                        WriteFile(handle, Some(bytes), None, Some(call))
                    })?,
                    Mode::Synchronous(lock) => {
                        let _turn = lock.lock().unwrap_or_else(|e| e.into_inner());
                        let mut count = 0u32;
                        // SAFETY: a synchronous write of a borrowed slice.
                        match unsafe { WriteFile(handle, Some(bytes), Some(&mut count), None) } {
                            Ok(()) => count as usize,
                            Err(error) if ended(&error) => 0,
                            Err(error) => return Err(io::Error::other(error)),
                        }
                    }
                };
                if written == 0 {
                    return Err(io::ErrorKind::BrokenPipe.into());
                }
                bytes = &bytes[written..];
            }
            Ok(())
        }
    }

    pub fn wait_for_process(pid: u32) {
        // SAFETY: SYNCHRONIZE only; the handle is waited on and closed.
        if let Ok(process) = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) } {
            unsafe {
                WaitForSingleObject(process, INFINITE);
                let _ = CloseHandle(process);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    //! A stand-in on other systems: fd 3, so framing and dispatch run anywhere.
    use super::OpenError;
    use std::fs::File;
    use std::io::{self, Read, Write};
    use std::os::fd::FromRawFd;

    pub struct Reader(File);
    pub struct Writer(File);

    pub fn open_slot3() -> Result<(Reader, Writer, super::Transport), OpenError> {
        // SAFETY: fd 3 is checked before use; a closed descriptor fails `metadata`.
        let file = unsafe { File::from_raw_fd(3) };
        if file.metadata().is_err() {
            std::mem::forget(file);
            return Err(OpenError::NoPipe("fd 3 is closed"));
        }
        let writer = file.try_clone().map_err(OpenError::Io)?;
        Ok((Reader(file), Writer(writer), super::Transport::Fd3))
    }

    impl Reader {
        pub fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            loop {
                match self.0.read(buffer) {
                    Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                    other => return other,
                }
            }
        }
    }

    impl Writer {
        pub fn write_all(&mut self, bytes: &[u8]) -> io::Result<()> {
            self.0.write_all(bytes)
        }
    }

    /// No parent watch off Windows; stdin's end covers a lost parent there.
    pub fn wait_for_process(_pid: u32) {
        loop {
            std::thread::park();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::LineSplitter;

    #[test]
    fn splits_and_drops_over_cap_lines() {
        let mut splitter = LineSplitter::new(8);
        assert!(splitter.push(b"ab").is_empty());
        assert_eq!(
            splitter.push(b"c\nde\n"),
            vec![b"abc".to_vec(), b"de".to_vec()]
        );
        assert!(splitter.push(b"0123456789").is_empty());
        assert_eq!(splitter.dropped(), 1);
        assert_eq!(splitter.push(b"tail\nok\n"), vec![b"ok".to_vec()]);
        // A record of cap - 1 bytes fits with its newline; one of cap bytes does not.
        assert_eq!(splitter.push(b"1234567\n"), vec![b"1234567".to_vec()]);
        assert!(splitter.push(b"12345678\n").is_empty());
        assert_eq!(splitter.dropped(), 2);
    }
}
