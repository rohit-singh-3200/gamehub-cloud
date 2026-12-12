// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/

use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use tauri_plugin_dialog::DialogExt;

#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;

#[cfg(windows)]
use windows_sys::Win32::UI::Shell::ShellExecuteW;

#[cfg(windows)]
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

static GAMES: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

#[tauri::command]
async fn add_game(
    app: tauri::AppHandle
) -> Result<Option<(usize, String)>, String> {

    let selected = app.dialog()
        .file()
        .set_title("Select Game Executable")
        .add_filter("Game Executable", &["exe"])
        .blocking_pick_file();

    let Some(file) = selected else {
        return Ok(None);
    };

    let path = file.into_path()
        .map_err(|e| e.to_string())?
        .canonicalize()
        .map_err(|e| e.to_string())?;

    if !path.is_file()
        || !path.extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        return Err("Invalid executable".into());
    }

    let name = path.file_stem()
        .ok_or("Invalid game name")?
        .to_string_lossy()
        .into_owned();

    let mut games = GAMES.lock()
        .map_err(|_| "Library unavailable")?;

    if games.contains(&path) {
        return Err("Game already exists in your library".into());
    }

    let id = games.len();

    games.push(path);

    Ok(Some((id, name)))
}

#[cfg(windows)]
fn launch_as_admin(path: &std::path::Path) -> Result<(), String> {
    let directory = path.parent()
        .ok_or("Invalid game directory")?;

    let operation: Vec<u16> = "runas"
        .encode_utf16()
        .chain(Some(0))
        .collect();

    let executable: Vec<u16> = path.as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();

    let working_dir: Vec<u16> = directory.as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();

    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            operation.as_ptr(),
            executable.as_ptr(),
            std::ptr::null(),
            working_dir.as_ptr(),
            SW_SHOWNORMAL,
        )
    };

    if result as isize <= 32 {
        return Err(format!(
            "Administrator launch failed or was cancelled. Shell code: {}",
            result as isize
        ));
    }

    Ok(())
}

#[tauri::command]
fn launch_game(id: usize) -> Result<(), String> {

    let path = GAMES.lock()
        .map_err(|_| "Library unavailable")?
        .get(id)
        .cloned()
        .ok_or("Game not found in library")?;

    if !path.is_file() {
        return Err("Game executable is missing or moved".into());
    }

    let directory = path.parent()
        .ok_or("Invalid game directory")?;

    match Command::new(&path)
        .current_dir(directory)
        .spawn()
    {
        Ok(_) => Ok(()),

        Err(error) => {
            #[cfg(windows)]
            if error.raw_os_error() == Some(740) {
                return launch_as_admin(&path);
            }

            Err(format!("Failed to launch game: {}", error))
        }
    }
}


#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![get_system_info,add_game,launch_game])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[tauri::command]
fn get_system_info() -> String {
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;

    format!("Operating System: {} | Architecture: {}", os, arch)
}
