# v6.11.1 Full-Build Audit

This release was rebuilt directly from `spelljammer-multiplayer-console-v6.10.3-lookout-ui.zip` rather than from the reduced v6.11.0 rewrite.

## Capacity comparison

| Component | v6.10.3 baseline | v6.11.1 rebuilt |
|---|---:|---:|
| `server.js` | 61,516 bytes | 62,571 bytes |
| `public/app.js` | 71,446 bytes | 76,070 bytes |
| `public/index.html` | 4,038 bytes | 4,895 bytes |
| `public/styles.css` | 15,577 bytes | 19,403 bytes |
| `test/server.test.js` | 59,193 bytes | 61,960 bytes |
| Automated tests | 51 | 53 |

## Scope of the changes

- Preserved the complete v6.10.3 server, client, deployment files, and test suite.
- Added the navigation/lobby/workspace redesign without replacing the full application logic.
- Restored independent Lookout disclosure controls for Hull, Shields, AC, and each system.
- Kept weapon disclosure names/types-only and server-filtered.
- Added regression tests for disclosed and undisclosed Lookout payloads, the redesigned shell, and retained workspaces.
