# Spelljammer Multiplayer Console — Engineer & Ammo Capacity Update

A dependency-free Node.js 20 multiplayer ship console. The server is authoritative and synchronizes crew stations through WebSockets.

## What changed

### Engineer tab layout

- The Engineer station is a dedicated, correctly positioned tab.
- The systems list is the primary panel and remains visible instead of being clipped by the action sidebar.
- Desktop uses a wide systems column with a damage-control sidebar.
- Tablet stacks the panels, with systems first.
- Phone uses a fixed bottom station bar and a single-column systems list.
- Players see system integrity percentages and conditions; the DM sees exact HP.

### Maximum ammunition

- Every player weapon has a **base maximum ammo** set when the DM installs it.
- Every weapon card shows **current / effective maximum ammo**.
- The DM upgrade form has a **Max ammo / weapon** value.
- Ammo upgrades apply to every current and future player-ship weapon.
- Installing a capacity upgrade does not create ammunition; the Gunner reloads to the new maximum.
- Removing an upgrade safely clamps current ammunition to the reduced maximum.
- Maximum ammo, base capacity, current ammo, and upgrade capacity are included in campaign JSON saves and local DM autosaves.

## Run locally

Requires Node.js 20 or newer. There are no external packages to install.

```bash
npm start
```

Open `http://localhost:3000`.

The DM creates a room and shares the five-character code. Players can join as Captain, Pilot, Gunner, Engineer, or Lookout. To join the DM console from another device, choose **DM console** and use the room's DM PIN.

## Test

```bash
npm test
```

The automated tests cover maximum-ammo upgrades, reloading, capacity reduction, save normalization, random system damage, weapon-control damage scaling, Engineer repairs and layout, privacy filtering, Lookout disclosure, and HTTP startup.

## Deploy to Render

1. Upload this folder to a GitHub repository.
2. In Render, create a new **Blueprint**.
3. Connect the repository.
4. Render reads `render.yaml` and starts the service.

The service stores active rooms in memory. Use **DM → Saves → Save Ship JSON** at the end of a session. In the next room, use **Load Ship JSON** to restore it.

## Gameplay retained

- Live rooms and role switching
- Captain-to-crew orders
- Pilot cardinal headings, speed, maneuver, and engagement side
- Speed/maneuver/upgrade attack modifiers
- Directional weapons
- Weapon-Control dice degradation
- Gunner fire and reload
- Random operational-system damage for player and enemy ships
- Engineer system and hull repairs
- Enemy contacts and server-filtered Lookout intelligence
- Independent Hull, Shields, AC, Weapons, and individual-System disclosures
- DM ship systems, weapons, upgrades, resources, enemy management, and reusable Created Ships
- JSON save/load, local DM autosave, PWA support, Docker, and Render configuration
