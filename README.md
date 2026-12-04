# Spelljammer Multiplayer Console — Full Build with Per-Weapon Upgrades

This build is based on the complete magazine-and-reserve version, not the reduced replacement. It keeps the full multiplayer UI and feature set while adding independent **To Hit** and **Damage** upgrades to every player weapon.

## Individual weapon upgrades

- Every player weapon has its own **To Hit upgrade** and **+Damage upgrade**.
- Individual bonuses stack with the existing ship-wide bonuses and Pilot modifiers.
- The Gunner sees the full breakdown: Pilot + ship + weapon for To Hit, and ship + weapon for Damage.
- The server adds the combined Damage bonus exactly once after the Gunner enters the rolled dice total.
- Only the DM can edit weapon upgrades, in **DM Workshop → Player weapons → Weapon upgrades**.
- Older saves automatically gain zero-value individual weapon upgrades without losing systems, enemies, ammunition, upgrades, templates, orders, or logs.

## Ammunition model

- Every player weapon has a **loaded magazine**, a **maximum magazine capacity**, a **reserve**, and a **maximum reserve capacity**.
- Firing spends one round from the loaded magazine only.
- Reloading transfers only the ammunition needed to fill the magazine and subtracts exactly that amount from the reserve.
- If the reserve contains less than a full reload, the reload is partial.
- At zero reserve, reloading is blocked until the DM adds ammunition.
- The DM can edit each weapon's loaded ammunition, base magazine capacity, current reserve, and base reserve capacity.
- Player-ship upgrades have separate **Magazine capacity / weapon** and **Reserve ammo / weapon** values.
- Installing a reserve upgrade increases current and maximum reserve for every existing and future weapon; removing it reverses that amount and safely clamps the remaining reserve.
- Older save files without reserve fields are migrated with a reserve capacity equal to three base magazines per weapon.

## Networking retained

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
- Gunner target selection, directional mounts, loaded/maximum ammunition, finite reserves, partial reloads, Weapon Controls dice reduction, manual rolled damage, and per-weapon To Hit/Damage upgrades
- Random subsystem damage for both player and enemy ships
- Engineer system and hull repairs; one supply restores up to 10 HP
- DM-editable player and enemy systems, exact HP, shields, weapons, upgrades, supplies, and damage
- Player upgrades for hull, shields, To Hit, +Damage, magazine capacity, and reserve ammunition per weapon
- Lookout disclosures for Hull, Shields, AC, Weapons, and individual enemy systems; HP intelligence is percentage-only
- Enemy ship templates in Created Ships
- JSON save/load, New Ship, and DM local autosave
- Role changes, live presence, encounter log, and responsive phone layouts

## Test

```bash
npm test
```

The test suite covers HTTP room creation, room state retrieval, SSE synchronization, joining, role changes, authorization, random system damage, Gunner fire, full and partial reserve reloads, empty-reserve rejection, DM reserve edits, reserve upgrades, per-weapon upgrade stacking, automatic damage application, save migration, Weapon Controls damage scaling, and Helm speed limits.

## Persistence note

Active rooms are held in server memory. A restart clears live rooms. Use **DM → Saves → Download save file** before ending a session, and load it into a newly created room after a restart.
