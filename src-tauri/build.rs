fn main() {
    use std::{env, path::PathBuf, process::Command};
    let root =
        PathBuf::from(env::var("WINDIR").unwrap()).join(r"Microsoft.NET\Framework64\v4.0.30319");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("LightSearch.UI.exe");
    println!("cargo:rerun-if-changed=../native");
    let mut csc = Command::new(root.join("csc.exe"));
    for name in ["PresentationCore", "WindowsBase", "PresentationFramework"] {
        csc.arg(format!("/r:{}\\WPF\\{name}.dll", root.display()));
    }
    let status = csc
        .args([
            "/nologo",
            "/target:winexe",
            "/platform:x64",
            "/codepage:65001",
            "/optimize+",
            "/r:System.Xaml.dll",
            "/r:System.Web.Extensions.dll",
            "/r:System.Windows.Forms.dll",
            r"/win32icon:icons\icon.ico",
            r"/resource:..\native\Window.xaml,UI",
            r"/resource:icons\128x128.png,Logo",
        ])
        .arg(format!("/out:{}", out.display()))
        .arg(r"..\native\Window.cs")
        .status()
        .unwrap();
    assert!(status.success(), "Windows UI compilation failed");
    tauri_build::build()
}
