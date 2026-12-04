# Spelljammer Multiplayer Console — Room Creation Fix

This replacement keeps the multiplayer ship-console feature set while changing the network path that caused **Create command room** to appear unresponsive.

## What changed

- Room creation and all commands use normal **HTTPS requests**.
- Live updates use **Server-Sent Events (SSE)** with automatic reconnection.
- The lobby immediately shows **Contacting the server**, success, timeout, or the exact server error.
- Create and Join buttons lock while a request is running, preventing duplicate rooms.
- The app uses relative `/api/...` addresses, so the same build works on localhost and Render.
- The service worker uses network-first loading and a new cache name to prevent an old client from being reused.

No WebSocket handshake is required to create a room.

## Run locally

Requires Node.js 20 or newer. There are no package dependencies.

```bash
npm start
```

Open:

```text
http://localhost:3000
```

Create a room as the DM, then send players the site address and five-character room code.

## Deploy on Render

1. Replace the previous project files with this package.
2. Commit and push to the GitHub repository connected to Render.
3. Use **New → Blueprint** with the included `render.yaml`, or configure a Web Service manually.
4. Build command: leave blank (or use `npm install`).
5. Start command: `npm start`.
6. Health check path: `/api/health`.
7. Deploy the latest commit.

After deployment, open the site in a normal browser tab once. If an older installed PWA is still open, close it completely and reload the deployment URL. The new service worker deletes old `spelljammer-*` caches when it activates.

## Included gameplay

- Captain-to-crew private orders with acknowledge/complete status
- Pilot heading, speed, maneuver, firing side, Helm restrictions, and attack modifiers
- Gunner target selection, directional mounts, ammunition, maximum ammunition, reloads, Weapon Controls dice reduction, and manual rolled damage
- Random subsystem damage for both player and enemy ships
- Engineer system and hull repairs; one supply restores up to 10 HP
- DM-editable player and enemy systems, exact HP, shields, weapons, upgrades, supplies, and damage
- Player upgrades for hull, shields, To Hit, +Damage, and maximum ammo per weapon
- Lookout disclosures for Hull, Shields, AC, Weapons, and individual enemy systems; HP intelligence is percentage-only
- Enemy ship templates in Created Ships
- JSON save/load, New Ship, and DM local autosave
- Role changes, live presence, encounter log, and responsive phone layouts

## Test

```bash
npm test
```

The test suite covers HTTP room creation, room state retrieval, SSE synchronization, joining, role changes, authorization, random system damage, Gunner fire, Weapon Controls damage scaling, and Helm speed limits.

## Persistence note

Active rooms are held in server memory. A restart clears live rooms. Use **DM → Saves → Download save file** before ending a session, and load it into a newly created room after a restart.
