//! Speech: the microphone, local and cloud recognition, and the spoken voice. `listen` and
//! `speechKey` are served here once a recognizer is built.
//!
//! Not built yet: it serves no capability, so dispatch answers its requests `unsupported`.

pub mod cloud;
pub mod local;
pub mod mic;
pub mod voice;

/// The hello capabilities `listen` and `speechKey` need.
pub const CAPABILITIES: &[&str] = &[];
