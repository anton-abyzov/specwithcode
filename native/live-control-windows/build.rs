//! Embeds app.manifest in the Windows executable when the MSVC linker builds it: it runs as the
//! person who started it (asInvoker, no uiAccess) and is aware of each monitor's scale.

fn main() {
    println!("cargo:rerun-if-changed=app.manifest");
    let windows = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    if windows && msvc {
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("app.manifest");
        println!("cargo:rustc-link-arg-bins=/MANIFEST:EMBED");
        // app.manifest carries the trust info; the linker adds none of its own.
        println!("cargo:rustc-link-arg-bins=/MANIFESTUAC:NO");
        println!(
            "cargo:rustc-link-arg-bins=/MANIFESTINPUT:{}",
            manifest.display()
        );
    }
}
