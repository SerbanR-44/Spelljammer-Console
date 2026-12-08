# Restoration audit — v6.10.2

The prior v6.10.1 package was a reduced replacement rather than an incremental update to the complete v6.10.0 Combat Tracker build.

## Evidence

| Build | `public/app.js` | `server.js` |
|---|---:|---:|
| v6.10.0 complete baseline | 68,223 bytes | 60,767 bytes |
| v6.10.1 reduced package | 38,970 bytes | 22,939 bytes |
| v6.10.2 restored build | 70,415 bytes | 62,034 bytes |

The v6.10.1 ZIP appeared larger because it added documentation and sample files, while the main application and server were substantially smaller.

The reduced interface no longer exposed several established controls, including Created Ships wording/workflow, restore-local-backup, private crew orders, save-template controls, add-system-upgrade controls, system-upgrade presets, engagement-side selection, bypass-shields damage, target selection, download-save, and new-encounter controls.

## Restoration strategy

v6.10.2 was rebuilt directly from the complete v6.10.0 codebase. It preserves all v6.10.0 actions and UI workflows, then adds:

- One-click enemy initiative rolls in the DM Combat Tracker.
- Editable base `+To Hit` for every player and enemy weapon.
- Base To Hit in player totals, enemy presets, Lookout disclosure, and Combat Tracker rows.
- Numeric fields that clear temporarily on focus, allowing immediate replacement without deleting a default `0` or `1`; an untouched required field restores its prior value.
- Save migration for the new weapon and Combat Tracker fields.

## Verification

- 49/49 automated tests pass.
- JavaScript syntax checks pass.
- Room creation, join, live synchronization, DM authorization, save migration, enemy initiative, base To Hit, presets, Combat Tracker privacy, and complete-feature regression are covered.
