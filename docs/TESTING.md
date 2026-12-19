# Testing GameHub Cloud

Run from the repository root. Node 24 can run npm test without installing the Tauri CLI. The frontend tests use simulated UI and native calls. They do not prove Windows launching works. Run npm run test:rust on Windows with the prerequisites in the README. The database tests use in-memory SQLite.

For a focused run use node --test tests/library.test.cjs or cargo test --manifest-path src-tauri/Cargo.toml library_regression.

## Windows acceptance checks

Use a disposable Windows user or VM. Record commit, OS build, expected and actual results. Never use a customer's database or launch a renamed text file.

| Scenario | Expected result |
| --- | --- |
| Start without a key or any store clients | Empty library opens. Manual add remains available. |
| Add one trusted game twice | Only one entry exists. An existing favourite survives. |
| Rename, pin, set custom artwork, close and reopen offline | Local changes persist. Failed online lookups leave controls usable. |
| Scan twice, then stop another scan | No duplicate entries. Completed imports stay. Scan controls recover. |
| Review uncertain local matches | Unselected candidates stay out of the library. |
| Launch a trusted game for each available provider | Correct game or client opens. Mark unavailable providers untested. |
| Move a disposable executable, then attempt launch | Failure is visible and the app remains usable. |
| Remove a library entry | Original executable and neighbouring files remain on disk. |
| Install NSIS build on clean Windows with WebView2, then upgrade | App opens without development tools. Existing favourites persist across upgrade. |
| Uninstall from Windows Settings | App is removed. Installed games and saves remain. Record profile retention. |
