//! persi-live-control.exe, the Persi Jarvis helper for Windows. It speaks protocol version 7 of
//! packages/shared/src/liveAgent/protocol.ts over the agent pipe (see `pipe.rs`); `dispatch.rs`
//! answers each request and `protocol.rs` reads it.
//!
//! It stops on the end of stdin, of the pipe or of its parent.
//!
//! Exit codes: 0 after a stop, 2 when the pipe is missing or the arguments are wrong.

#![cfg_attr(windows, windows_subsystem = "windows")]

use persi_live_control::{access, dispatch::Dispatch, pipe, protocol};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

static STOPPING: AtomicBool = AtomicBool::new(false);

struct Options {
    parent_pid: Option<u32>,
    /// Test only: names the slot 3 transport on stderr, and writes one `permissions` event a
    /// moment after the hello reply while the reader waits, to prove both directions run at once.
    pipe_probe: bool,
}

fn options() -> Option<Options> {
    let mut args = std::env::args().skip(1);
    let mut agent = false;
    let mut options = Options {
        parent_pid: None,
        pipe_probe: false,
    };
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--agent" => agent = true,
            "--parent-pid" => options.parent_pid = Some(args.next()?.parse().ok()?),
            "--pipe-probe" => options.pipe_probe = true,
            _ => return None,
        }
    }
    agent.then_some(options)
}

/// A helper message as one record. Events the helper makes itself always pass their reader.
fn event(value: serde_json::Value) -> Vec<u8> {
    protocol::encode(&value, protocol::Platform::Windows)
        .expect("the helper's own events are valid")
}

/// Stops once: says why on the pipe if it can, waits briefly for the write, then exits.
fn stop(reason: &str, writer: &pipe::PipeWriter) -> ! {
    if !STOPPING.swap(true, Ordering::SeqCst) {
        writer.send(event(
            json!({"event": "stop", "reason": reason, "released": true}),
        ));
        writer.flush(Duration::from_millis(300));
    }
    std::process::exit(0)
}

fn main() {
    let Some(options) = options() else {
        std::process::exit(2)
    };
    let (mut reader, writer, transport) = match pipe::open_from_env() {
        Ok(opened) => opened,
        Err(_) => std::process::exit(2),
    };
    if options.pipe_probe {
        use std::io::Write;
        let _ = writeln!(std::io::stderr(), "slot3: {}", transport.name());
    }
    {
        let writer = writer.clone();
        pipe::watch_liveness(move || stop("pipe_closed", &writer));
    }
    if let Some(pid) = options.parent_pid {
        let writer = writer.clone();
        pipe::watch_parent(pid, move || stop("quit", &writer));
    }

    let mut dispatch = Dispatch::new();
    while let Some(line) = reader.next_line() {
        let greeted = dispatch.greeted();
        for record in dispatch.receive(&line) {
            writer.send(record);
        }
        if options.pipe_probe && !greeted && dispatch.greeted() {
            let writer = writer.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                writer.send(event(
                    json!({"event": "permissions", "permissions": access::report()}),
                ));
            });
        }
    }
    stop("pipe_closed", &writer);
}
