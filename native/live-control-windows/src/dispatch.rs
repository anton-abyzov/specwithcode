//! One request line in, the reply lines out, in the order and with the errors of the macOS
//! helper (native/live-control/LiveAgent.swift, `receive` and `handle`):
//!
//! - A line that fails its reader is answered `bad_request` when its id and op are readable,
//!   and dropped when they are not. An id seen before is dropped.
//! - Before `hello`, every op but `state` is answered `not_started`. A second `hello` is
//!   `bad_request`; a `hello` of another version is `version_mismatch`.
//! - `state` is never answered.
//! - An op whose module serves no capability is `unsupported`, before or after `start`.
//!   `recordable` is always `unsupported`: Windows keeps overlays out of capture itself.
//! - `start` is `unsupported` until capture, input and takeover are all served.
//!
//! Every reply passes `protocol::encode` for Windows, so the helper writes nothing the desktop
//! would refuse.

use crate::protocol::{self, Platform, Request};
use crate::{access, apps, capture, gestures, input, layout, overlay, speech, uia, winlist};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

/// The capabilities a session needs before `start` can succeed (`missingBaseCapabilities`).
pub const BASE_CAPABILITIES: &[&str] = &["capture", "input", "takeover"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Hello,
    Ready,
}

pub struct Dispatch {
    phase: Phase,
    seen: HashSet<i64>,
}

impl Default for Dispatch {
    fn default() -> Self {
        Self::new()
    }
}

/// The module that serves an op, by the capabilities it declares. `act` routes by its verb.
fn module_of(request: &Request) -> &'static [&'static str] {
    match request.op.as_str() {
        "observe" | "waitChange" => capture::CAPABILITIES,
        "fly" => overlay::mark::CAPABILITIES,
        "ink" => overlay::ink::CAPABILITIES,
        "confirm" | "handoff" | "showInput" => overlay::panels::CAPABILITIES,
        "textWindow" => overlay::text_window::CAPABILITIES,
        "say" => speech::voice::CAPABILITIES,
        "listen" | "speechKey" => speech::CAPABILITIES,
        "apps" | "folders" => apps::CAPABILITIES,
        "facts" | "labels" => uia::CAPABILITIES,
        "hitTest" => gestures::CAPABILITIES,
        "windowTargets" | "selectWindow" => winlist::CAPABILITIES,
        "cancel" => input::CAPABILITIES,
        "permissions" => access::CAPABILITIES,
        "act" => {
            let verb = request
                .get("command")
                .and_then(|c| c.get("verb"))
                .and_then(Value::as_str);
            match verb.unwrap_or("") {
                "pressElement" | "typeElement" | "focusElement" => uia::CAPABILITIES,
                "open" | "openFolder" | "openFile" | "visit" => apps::CAPABILITIES,
                "arrange" | "window" | "place" => layout::CAPABILITIES,
                "drag" | "draw" => gestures::CAPABILITIES,
                _ => input::CAPABILITIES,
            }
        }
        _ => &[],
    }
}

/// Every capability some module serves, in the order of the protocol's lists.
pub fn capabilities() -> Vec<&'static str> {
    let modules: &[&[&str]] = &[
        access::CAPABILITIES,
        apps::CAPABILITIES,
        capture::CAPABILITIES,
        gestures::CAPABILITIES,
        input::CAPABILITIES,
        layout::CAPABILITIES,
        overlay::ink::CAPABILITIES,
        overlay::mark::CAPABILITIES,
        overlay::panels::CAPABILITIES,
        overlay::pill::CAPABILITIES,
        overlay::text_window::CAPABILITIES,
        speech::CAPABILITIES,
        speech::voice::CAPABILITIES,
        uia::CAPABILITIES,
        winlist::CAPABILITIES,
    ];
    let served: HashSet<&str> = modules.iter().flat_map(|m| m.iter().copied()).collect();
    protocol::CAPABILITIES
        .iter()
        .chain(protocol::GESTURE_CAPABILITIES)
        .copied()
        .filter(|c| served.contains(c) && *c != "recordable")
        .collect()
}

fn error(id: i64, op: &str, code: &str) -> Value {
    json!({"id": id, "op": op, "error": code})
}

impl Dispatch {
    pub fn new() -> Self {
        Self {
            phase: Phase::Hello,
            seen: HashSet::new(),
        }
    }

    /// Whether `hello` has been answered.
    pub fn greeted(&self) -> bool {
        self.phase != Phase::Hello
    }

    /// The reply records for one line, each ending in a newline.
    pub fn receive(&mut self, line: &[u8]) -> Vec<Vec<u8>> {
        let Ok(line) = std::str::from_utf8(line) else {
            return Vec::new();
        };
        let Some(request) = protocol::parse_request(line, Platform::Windows) else {
            return match protocol::readable_id_op(line) {
                Some((id, op)) if self.seen.insert(id) => {
                    self.encoded(error(id, &op, "bad_request"))
                }
                _ => Vec::new(),
            };
        };
        if !self.seen.insert(request.id) {
            return Vec::new();
        }
        match self.handle(&request) {
            Some(reply) => self.encoded(reply),
            None => Vec::new(),
        }
    }

    fn handle(&mut self, request: &Request) -> Option<Value> {
        let (id, op) = (request.id, request.op.as_str());
        if op == "state" {
            return None;
        }
        if self.phase == Phase::Hello {
            return Some(if op == "hello" {
                self.hello(request)
            } else {
                error(id, op, "not_started")
            });
        }
        Some(match op {
            "hello" => error(id, op, "bad_request"),
            "recordable" => error(id, op, "unsupported"),
            "start" => {
                let served = capabilities();
                if BASE_CAPABILITIES.iter().any(|c| !served.contains(c)) {
                    error(id, op, "unsupported")
                } else {
                    // The session starts here once capture, input and takeover are built.
                    error(id, op, "internal")
                }
            }
            _ if module_of(request).is_empty() => error(id, op, "unsupported"),
            _ => error(id, op, "not_started"),
        })
    }

    fn hello(&mut self, request: &Request) -> Value {
        let id = request.id;
        if request.get("version").and_then(Value::as_f64) != Some(protocol::PROTOCOL_VERSION as f64)
        {
            return error(id, "hello", "version_mismatch");
        }
        self.phase = Phase::Ready;
        let mut out = Map::new();
        out.insert("id".into(), id.into());
        out.insert("op".into(), "hello".into());
        out.insert("version".into(), protocol::PROTOCOL_VERSION.into());
        out.insert("capabilities".into(), json!(capabilities()));
        out.insert("permissions".into(), access::report());
        out.insert("platform".into(), "windows".into());
        Value::Object(out)
    }

    fn encoded(&self, reply: Value) -> Vec<Vec<u8>> {
        let record = protocol::encode(&reply, Platform::Windows).or_else(|| {
            let id = reply.get("id").and_then(Value::as_i64)?;
            let op = reply.get("op").and_then(Value::as_str)?;
            protocol::encode(&error(id, op, "internal"), Platform::Windows)
        });
        record.into_iter().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(d: &mut Dispatch, line: &str) -> Vec<Value> {
        d.receive(line.as_bytes())
            .iter()
            .map(|r| serde_json::from_slice(r).unwrap())
            .collect()
    }

    #[test]
    fn answers_like_the_mac_helper() {
        let mut d = Dispatch::new();
        assert_eq!(
            lines(&mut d, r#"{"id":1,"op":"observe","elements":false}"#),
            [error(1, "observe", "not_started")]
        );
        assert!(lines(&mut d, r#"{"id":2,"op":"state","state":"idle"}"#).is_empty());
        assert_eq!(
            lines(
                &mut d,
                r#"{"id":3,"op":"hello","version":6,"mode":"guide"}"#
            ),
            [error(3, "hello", "version_mismatch")]
        );
        let hello = lines(
            &mut d,
            r#"{"id":4,"op":"hello","version":7,"mode":"guide"}"#,
        );
        assert_eq!(hello[0]["platform"], "windows");
        assert_eq!(hello[0]["capabilities"], json!([]));
        assert_eq!(
            lines(
                &mut d,
                r#"{"id":5,"op":"hello","version":7,"mode":"guide"}"#
            ),
            [error(5, "hello", "bad_request")]
        );
        assert!(
            lines(&mut d, r#"{"id":5,"op":"observe","elements":false}"#).is_empty(),
            "a seen id is dropped"
        );
        assert_eq!(
            lines(&mut d, r#"{"id":6,"op":"observe","elements":"x"}"#),
            [error(6, "observe", "bad_request")]
        );
        assert!(lines(&mut d, r#"{"op":"observe"}"#).is_empty());
        assert!(lines(&mut d, "not json").is_empty());
        assert_eq!(
            lines(&mut d, r#"{"id":7,"op":"recordable","on":true}"#),
            [error(7, "recordable", "unsupported")]
        );
        let start = r#"{"id":8,"op":"start","mode":"guide","speak":false,"recipients":["Persi"],"share":{"kind":"screen"}}"#;
        assert_eq!(lines(&mut d, start), [error(8, "start", "unsupported")]);
        let act = r#"{"id":9,"op":"act","obs":"o1","command":{"verb":"move","x":1,"y":2},"dryRun":false}"#;
        assert_eq!(lines(&mut d, act), [error(9, "act", "unsupported")]);
    }
}
