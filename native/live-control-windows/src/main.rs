//! persi-live-control.exe, the Persi Jarvis helper for Windows. It speaks protocol version 7 of
//! packages/shared/src/liveAgent/protocol.ts over the agent pipe (see `pipe.rs`).
//!
//! This first build proves the pipe: it answers `hello` with no capabilities, refuses every other
//! request with a typed error, and stops on the end of stdin, of the pipe or of its parent.
//!
//! Exit codes: 0 after a stop, 2 when the pipe is missing or the arguments are wrong.

#![cfg_attr(windows, windows_subsystem = "windows")]

mod pipe;

use serde_json::{Map, Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const PROTOCOL_VERSION: i64 = 7;
const MAX_ID: i64 = 2_147_483_647;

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

fn record(value: &Value) -> Vec<u8> {
    let mut bytes = serde_json::to_vec(value).expect("JSON values always encode");
    bytes.push(b'\n');
    bytes
}

/// Stops once: says why on the pipe if it can, waits briefly for the write, then exits.
fn stop(reason: &str, writer: &pipe::PipeWriter) -> ! {
    if !STOPPING.swap(true, Ordering::SeqCst) {
        writer.send(record(
            &json!({"event": "stop", "reason": reason, "released": true}),
        ));
        writer.flush(Duration::from_millis(300));
    }
    std::process::exit(0)
}

fn permissions() -> Value {
    json!({
        "microphone": "missing",
        "speech": "notRequired",
        "screen": "missing",
        "accessibility": "missing",
        "inputMonitoring": "missing",
    })
}

fn reply(id: i64, op: &str, body: Map<String, Value>) -> Value {
    let mut out = Map::new();
    out.insert("id".into(), id.into());
    out.insert("op".into(), op.into());
    out.extend(body);
    Value::Object(out)
}

fn error(id: i64, op: &str, code: &str) -> Value {
    json!({"id": id, "op": op, "error": code})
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

    let mut hello = false;
    while let Some(line) = reader.next_line() {
        let Ok(Value::Object(request)) = serde_json::from_slice::<Value>(&line) else {
            continue;
        };
        let id = request
            .get("id")
            .and_then(Value::as_i64)
            .filter(|id| (1..=MAX_ID).contains(id));
        let op = request.get("op").and_then(Value::as_str);
        let (Some(id), Some(op)) = (id, op) else {
            continue;
        };
        if op == "state" {
            continue;
        }
        let answer = match op {
            "hello" if hello => error(id, op, "already_started"),
            "hello" => {
                if request.get("version").and_then(Value::as_i64) != Some(PROTOCOL_VERSION) {
                    error(id, op, "version_mismatch")
                } else {
                    hello = true;
                    let mut body = Map::new();
                    body.insert("version".into(), PROTOCOL_VERSION.into());
                    body.insert("capabilities".into(), json!([]));
                    body.insert("permissions".into(), permissions());
                    reply(id, op, body)
                }
            }
            _ if !hello => error(id, op, "not_started"),
            _ => error(id, op, "unsupported"),
        };
        writer.send(record(&answer));
        if op == "hello" && hello && options.pipe_probe {
            let writer = writer.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                writer.send(record(
                    &json!({"event": "permissions", "permissions": permissions()}),
                ));
            });
        }
    }
    stop("pipe_closed", &writer);
}
