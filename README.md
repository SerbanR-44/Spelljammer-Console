# Spelljammer Multiplayer Console — Player-Side Drones

Version **6.12.0** is built directly on the complete v6.11.1 full-capacity baseline. It adds player-side drones without replacing or reducing the existing game systems or redesigned interface.

## What changed

### Player-side drones

- Every crew role has a **Drones** tab showing allied drone HP, AC, weapons, ammunition, and notes.
- The DM can add, edit, and remove drones and manage each drone's weapons.
- Drones automatically appear on the player side of the DM-only Combat Tracker.
- Each drone has its own initiative and can be made the active combatant.
- **Roll all drone initiatives** rolls `1d20` for every allied drone without changing enemy or player-ship initiative.
- Drones and their Combat Tracker state are included in downloaded saves and DM local autosaves.

### Redesigned interface retained

- Split lobby with separate Join Crew and Create Room modes
- Desktop station sidebar and mobile slide-out navigation
- New command header, room controls, ship-status strip, cards, forms, and responsive layouts
- Dedicated visual treatment for Lookout intelligence and DM disclosure controls
- Larger touch targets, clear keyboard focus, and reduced-motion support

### Corrected Lookout intelligence

For each enemy, the DM independently controls disclosure of:

- **Hull:** percentage only
- **Shields:** percentage only
- **Armor Class:** current AC
- **Systems:** each system can be revealed separately; only its name and integrity percentage are sent
- **Weapons:** names/types only

Undisclosed data remains `CLASSIFIED`. Exact enemy Hull HP, Shield HP, and system HP never leave the server for the Lookout. Weapon damage, To Hit, mount/arc, ammunition, reserve, range, status, upgrades, and all other weapon statistics are also filtered out server-side.

## Full functionality retained

- Live HTTP + Server-Sent Events multiplayer rooms
- Captain orders and role-specific stations
- Pilot heading, speed, maneuver, firing side, and Evasive Action AC
- Gunner target selection, firing arcs, damage, ammunition, reserves, and reloads
- Engineer repairs, supplies, and random-system damage
- Player and enemy ships, systems, weapons, and upgrades
- Per-system, per-weapon, and ship-wide upgrades with reusable Upgrade Library presets
- Hull + Shield AC and zero-HP deactivation rules
- Compact Enemy Presets / Created Ships
- DM-only Combat Tracker and one-click enemy initiative
- Player-side drones and one-click allied-drone initiative
- Campaign downloads, uploads, local DM autosaves, and New Encounter
- PWA, Docker, and Render deployment files

## Verification

- **57/57 automated tests passed**
- JavaScript syntax checks passed
- Live room creation, drone creation, drone weapons, and drone initiative were smoke-tested
- No v6.11.1 baseline file was removed; see `DRONE_UPDATE_AUDIT.md`

## Run locally

```bash
npm test
npm start
```

Open `http://localhost:3000`.

## Render

This project includes `render.yaml`.

```text
Build command: npm install
Start command: npm start
Health check: /api/health
```

After deployment, completely refresh the browser or reopen the installed PWA so cache `spelljammer-v6120-player-drones` replaces earlier versions.
