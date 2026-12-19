# Windows release checklist

1. Compare the intended identifier against the installed version before upgrading. Back up a disposable test profile and test migrations. Never run use-library.cjs as part of normal setup. It can point this build at an earlier library.
2. On a Windows development machine run npm ci and npm run test:rust. Review changes to package-lock.json and src-tauri/Cargo.lock. Check the package, Cargo and Tauri versions agree. Keep the identifier stable.
3. Review git ls-files and the history for credentials, databases, local paths and signing material. Rotate any exposed credential. Confirm the personal use terms fit the project's prior licences and contributor agreements.
4. Check the provenance and commercial rights for src/horizon.webp, src/gamehub.png and src-tauri/icons. Record dependency licence notices and review the terms of Steam, SteamGridDB and any other providers before shipping. Replace anything without adequate permission. Bundle required notices and applicable customer terms with the distribution.
5. Run both test suites from a clean clone. Use Actions → GameHub Windows → Run workflow and enable installer for a candidate build. The workflow builds files without publishing a release. Public CI artifacts may be downloadable. Keep paid editions and signing credentials out of public workflows.
6. Run the Windows checks in TESTING.md. Review signing and publisher information. Sign commercial binaries and installer with your own protected signing process before computing checksums.
7. Run Get-FileHash -Algorithm SHA256 on the final installer, record the commit and hash, and keep the previous tested installer for rollback. Publish only after testing that exact package. Check whether a database migration prevents downgrade.
