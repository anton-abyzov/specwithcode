//! The `permissions` report and the Settings pages Windows uses for them.
//!
//! Not built yet: it serves no capability, so dispatch answers its requests `unsupported`.

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// What `hello` and `permissions` report until this module reads the real state. Nothing is
/// granted, and Windows asks no Speech Recognition grant.
pub fn report() -> serde_json::Value {
    serde_json::json!({
        "microphone": "missing",
        "speech": "notRequired",
        "screen": "missing",
        "accessibility": "missing",
        "inputMonitoring": "missing",
    })
}
