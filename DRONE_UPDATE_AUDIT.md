# v6.12.0 Player-Drone Update Audit

This release was built directly from the complete `spelljammer-multiplayer-console-v6.11.1-full-ui.zip` baseline. No baseline file was removed.

## Capacity comparison

| Component | v6.11.1 baseline | v6.12.0 drones |
|---|---:|---:|
| `server.js` | 62,571 bytes | 66,836 bytes |
| `public/app.js` | 76,070 bytes | 82,596 bytes |
| `public/index.html` | 4,895 bytes | 4,897 bytes |
| `public/styles.css` | 19,403 bytes | 19,403 bytes |
| `test/server.test.js` | 61,960 bytes | 67,426 bytes |
| Project files | 15 | 16 (including this audit) |
| Automated tests | 53 | 57 |

## Added behavior

- A synchronized **Drones** tab is visible to every crew role.
- The DM can create, edit, and remove allied drones.
- Each drone stores independent current/max HP, AC, notes, and weapons.
- Drone weapons retain damage dice, base To Hit, mount, magazine, reserve ammunition, and status.
- Allied drones automatically appear on the player side of the DM-only Combat Tracker.
- Drones have independent initiative, active-turn support, and one-click `1d20` group initiative.
- Drone state, weapons, initiatives, and active-turn state are included in campaign saves and local DM autosaves.
- Older saves migrate with an empty drone list and retain all previous content.

## Verification

- JavaScript syntax checks passed for `server.js` and `public/app.js`.
- All **57/57** automated networking, permissions, migration, privacy, gameplay, UI, and drone tests passed.
- Live HTTP testing confirmed room creation, version `6.12.0`, drone creation, drone weapons, and Combat Tracker initiative.
- The unchanged v6.11.1 systems remain covered by the complete regression suite.
