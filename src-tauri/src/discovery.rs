use crate::{error, Db};
use serde::Serialize;
use std::{collections::HashSet, sync::atomic::{AtomicU8, Ordering}};
use tauri::{Emitter, Manager};

#[derive(Default)]
pub struct ScanState(AtomicU8);
impl ScanState {
    pub fn cancelled(&self) -> bool { self.0.load(Ordering::Acquire) == 2 }
    fn start(&self) -> Result<Guard<'_>, String> {
        self.0.compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "A scan is already in progress.".to_string())?;
        Ok(Guard(self))
    }
}
struct Guard<'a>(&'a ScanState);
impl Drop for Guard<'_> {
    fn drop(&mut self) { self.0.0.store(0, Ordering::Release); }
}

#[derive(Default, Serialize)]
pub struct Source {
    pub name: &'static str,
    pub added: Vec<i64>,
    pub existing: usize,
    pub skipped: usize,
    pub issue: Option<String>,
}

#[derive(Serialize)]
pub struct Report {
    sources: Vec<Source>,
    local: Option<crate::local::ScanReport>,
    issue: Option<String>,
    cancelled: bool,
}

#[tauri::command]
pub fn cancel_scan(state: tauri::State<'_, ScanState>) {
    let _ = state.inner().0.compare_exchange(1, 2, Ordering::AcqRel, Ordering::Acquire);
}

#[tauri::command]
pub async fn scan_all(app: tauri::AppHandle) -> Result<Report, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ScanState>();
        let _guard = state.start()?;
        let db = app.state::<Db>();
        let mut folders = HashSet::new();
        let mut sources = Vec::new();
        for name in ["Steam", "Epic", "Ubisoft", "GOG"] {
            if state.cancelled() { break; }
            let _ = app.emit("scan-progress", format!("Checking {name}"));
            let result = match name {
                "Steam" => crate::steam::scan(&db, &mut folders),
                "Epic" => crate::epic::scan(&db, &mut folders),
                "Ubisoft" => crate::stores::scan(&db, false, &mut folders),
                _ => crate::stores::scan(&db, true, &mut folders),
            };
            let mut source = result.unwrap_or_else(|issue| Source { issue: Some(issue), ..Default::default() });
            source.name = name;
            sources.push(source);
        }
        let mut report = Report { sources, local: None, issue: None, cancelled: false };
        if !state.cancelled() {
            let _ = app.emit("scan-progress", "Looking for local games");
            match crate::local::scan(&app, &folders, &state) {
                Ok(local) => report.local = Some(local),
                Err(e) => report.issue = Some(e),
            }
        }
        report.cancelled = state.cancelled();
        if report.cancelled { report.local = None; }
        Ok::<_,String>(report)
    }).await.map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scans_are_exclusive_and_cancel_resets() {
        let state = ScanState::default();
        let guard = state.start().unwrap();
        assert!(state.start().is_err());
        state.0.store(2, Ordering::Release);
        assert!(state.cancelled());
        drop(guard);
        let _next = state.start().unwrap();
        assert!(!state.cancelled());
    }
}
