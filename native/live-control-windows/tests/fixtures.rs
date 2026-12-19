//! Replays packages/shared/src/liveAgent/fixtures.json through the helper's readers: every line
//! the desktop reads or refuses, the Windows forms of shares, folders, protected apps and chords,
//! and the gesture plans. The macOS rows are read with `Platform::MacOS`, so the Rust readers are
//! held to the same answers as protocol.ts and the Swift helper.

use persi_live_control::protocol::{self, MessageType, Platform};
use serde_json::Value;

fn fixtures() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/shared/src/liveAgent/fixtures.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).expect("fixtures.json"))
        .expect("fixtures.json is JSON")
}

fn rows<'a>(f: &'a Value, section: &str) -> &'a Vec<Value> {
    let v = &f[section];
    v.as_array()
        .or_else(|| v["rows"].as_array())
        .unwrap_or_else(|| panic!("section {section}"))
}

fn name(row: &Value) -> String {
    row["name"]
        .as_str()
        .map_or_else(|| row["line"].to_string(), str::to_owned)
}

fn type_of(v: &Value) -> Option<MessageType> {
    match v.as_str() {
        Some("reply") => Some(MessageType::Reply),
        Some("event") => Some(MessageType::Event),
        _ => None,
    }
}

/// Collects every mismatch so one run names them all.
fn check(failures: Vec<String>, count: usize) {
    assert!(count > 0, "no rows read");
    assert!(
        failures.is_empty(),
        "{} of {count} rows differ:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn protocol_version_matches() {
    assert_eq!(
        fixtures()["protocolVersion"].as_i64(),
        Some(protocol::PROTOCOL_VERSION)
    );
}

#[test]
fn mac_request_rows_read_the_same() {
    let f = fixtures();
    let mut failures = Vec::new();
    let mut count = 0;
    for section in [
        "helperRequests",
        "helperRequestsNext",
        "helperRequestsGestures",
    ] {
        for row in rows(&f, section) {
            count += 1;
            let line = row["line"].as_str().unwrap();
            let got = protocol::parse_request(line, Platform::MacOS).is_some();
            if got != row["valid"].as_bool().unwrap() {
                failures.push(format!("{section}: {} (read {got})", name(row)));
            }
        }
    }
    check(failures, count);
}

#[test]
fn mac_message_rows_read_the_same() {
    let f = fixtures();
    let mut failures = Vec::new();
    let mut count = 0;
    for section in [
        "helperMessages",
        "helperMessagesNext",
        "helperMessagesGestures",
    ] {
        for row in rows(&f, section) {
            count += 1;
            let line = row["line"].as_str().unwrap();
            let got = protocol::message_type(line, Platform::MacOS);
            if got != type_of(&row["type"]) {
                failures.push(format!("{section}: {} (read {got:?})", name(row)));
            }
        }
    }
    check(failures, count);
}

#[test]
fn windows_rows_read_both_ways() {
    let f = fixtures();
    let mut failures = Vec::new();
    let mut count = 0;
    for row in rows(&f, "helperRequestsWindows") {
        count += 1;
        let line = row["line"].as_str().unwrap();
        for (platform, key) in [(Platform::Windows, "valid"), (Platform::MacOS, "macValid")] {
            let got = protocol::parse_request(line, platform).is_some();
            if got != row[key].as_bool().unwrap() {
                failures.push(format!("request {platform:?}: {} (read {got})", name(row)));
            }
        }
    }
    for row in rows(&f, "helperMessagesWindows") {
        count += 1;
        let line = row["line"].as_str().unwrap();
        for (platform, key) in [(Platform::Windows, "type"), (Platform::MacOS, "macType")] {
            let got = protocol::message_type(line, platform);
            if got != type_of(&row[key]) {
                failures.push(format!(
                    "message {platform:?}: {} (read {got:?})",
                    name(row)
                ));
            }
        }
    }
    check(failures, count);
}

#[test]
fn shares_folders_and_files() {
    let f = fixtures();
    let mut failures = Vec::new();
    let mut count = 0;
    for row in rows(&f, "windowsShares") {
        count += 1;
        for (platform, key) in [(Platform::Windows, "valid"), (Platform::MacOS, "macValid")] {
            let got = protocol::is_share(Some(&row["share"]), platform);
            if got != row[key].as_bool().unwrap() {
                failures.push(format!("share {platform:?}: {} (read {got})", name(row)));
            }
        }
    }
    for row in rows(&f, "windowsFolders") {
        count += 1;
        let path = row["path"].as_str().unwrap();
        let folder = protocol::is_folder_path(path, Platform::Windows);
        let file = protocol::is_file_path(path, Platform::Windows);
        if folder != row["folder"].as_bool().unwrap() || file != row["file"].as_bool().unwrap() {
            failures.push(format!("path {path:?} (folder {folder}, file {file})"));
        }
    }
    check(failures, count);
}

#[test]
fn chords_that_leave_the_shared_app() {
    let f = fixtures();
    let mut failures = Vec::new();
    let mut count = 0;
    for (section, platform) in [
        ("oneAppChords", Platform::MacOS),
        ("oneAppChordsWindows", Platform::Windows),
    ] {
        for row in rows(&f, section) {
            count += 1;
            let keys: Vec<&str> = row["keys"]
                .as_array()
                .unwrap()
                .iter()
                .map(|k| k.as_str().unwrap())
                .collect();
            let got = protocol::chord_leaves_shared_app(&keys, platform);
            if got != row["leaves"].as_bool().unwrap() {
                failures.push(format!("{section}: {keys:?} (read {got})"));
            }
        }
    }
    check(failures, count);
}

#[test]
fn protected_windows_apps() {
    let f = fixtures();
    let list = |key: &str| -> Vec<String> {
        f["denylistWindows"][key]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(list("appIds"), protocol::WINDOWS_DENIED_APP_IDS);
    assert_eq!(list("persiAppIds"), protocol::WINDOWS_PERSI_APP_IDS);
    assert_eq!(list("terminalAppIds"), protocol::WINDOWS_TERMINAL_APP_IDS);
    for id in list("appIds").iter().chain(&list("persiAppIds")) {
        assert!(protocol::is_denied_windows_app(&id.to_uppercase()), "{id}");
    }
    for id in list("terminalAppIds") {
        assert!(
            protocol::is_windows_terminal_app(&id) && !protocol::is_denied_windows_app(&id),
            "{id}"
        );
    }
}

#[test]
fn gesture_plans_take_the_same_time() {
    let f = fixtures();
    let mut failures = Vec::new();
    let mut count = 0;
    for row in rows(&f, "gesturePlans") {
        count += 1;
        let got = protocol::gesture_ms(&row["command"]);
        if got != row["ms"].as_f64() {
            failures.push(format!("{} (planned {got:?})", name(row)));
        }
    }
    check(failures, count);
}

#[test]
fn hello_reply_is_the_windows_form() {
    let mut dispatch = persi_live_control::dispatch::Dispatch::new();
    let replies = dispatch.receive(br#"{"id":1,"op":"hello","version":7,"mode":"guide"}"#);
    let line = std::str::from_utf8(&replies[0]).unwrap().trim_end();
    assert_eq!(
        protocol::message_type(line, Platform::Windows),
        Some(MessageType::Reply)
    );
    assert_eq!(
        protocol::message_type(line, Platform::MacOS),
        None,
        "a Mac reader refuses it"
    );
}
