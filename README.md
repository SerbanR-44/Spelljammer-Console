# Spelljammer Multiplayer Console — Full Navigation Redesign

Version **6.11.1** is rebuilt directly from the complete v6.10.3 baseline. It changes the interface and Lookout disclosure model without replacing or reducing the existing game systems.

## What changed

### Redesigned interface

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
- Campaign downloads, uploads, local DM autosaves, and New Encounter
- PWA, Docker, and Render deployment files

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

After deployment, completely refresh the browser or reopen the installed PWA so cache `spelljammer-v6111-full-ui` replaces earlier versions.
