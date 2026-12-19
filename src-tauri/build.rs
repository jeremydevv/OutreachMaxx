fn main() {
    #[cfg(all(target_os = "macos", feature = "desktop-test"))]
    {
        println!("cargo:rerun-if-changed=../tests/desktop/snapshot.m");
        cc::Build::new()
            .file("../tests/desktop/snapshot.m")
            .flag("-fobjc-arc")
            .compile("omx_snapshot");
    }
    tauri_build::build()
}
