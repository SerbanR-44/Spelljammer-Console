# Pilot-controlled Player Map (latest update)

The **Pilot** station (also available to Captain and DM) now includes the shared Player Map navigation controls:

1. Use **Universe Map** to show the full revealed galaxy on the separate read-only player display (`/player-map.html`). This does not move the ship or spend fuel.
2. Choose any **revealed system** in the destination list and select **Travel to System**. The server applies the trip's travel time and fuel cost, updates the ship's position and switches the player display to that system's map.
3. Select a **revealed planet in the current system** and select **Travel to Planet**. The ship travels there and the player display switches to its planetary view. A planet approach costs 1 day and 2 fuel, unless already at that planet.
4. Use **View Current System** to return the player display to the ship's system without traveling, or **Universe Map** to show the galaxy again.

All travel and display choices are shared across the multiplayer room and persist in the ship navigation save state. The DM Atlas remains independently navigable and retains its Workshop, discovery/reveal controls, ship and celestial customization tools. The player display remains read-only and never reveals undiscovered systems or planets. The original DM Atlas travel controls remain available. Travel uses the existing server-validated fuel and warp speed calculations.

The player display requires a browser session joined to the same room. For a separate screen, open **Open Player Display** from the Pilot station or from the DM Universe Map. Deploy all updated files together on GitHub/Render.


## v6.15.0 — DM enemy attacks

The **DM-only Combat Tracker** now includes an **Attack a player-side target** panel on every enemy ship. The DM selects that enemy ship's weapon, chooses the player ship or a live allied drone, enters the rolled damage, and fires.

- The selected enemy weapon consumes exactly **one loaded round**.
- A weapon at **0 loaded ammunition** cannot fire.
- **Reload** transfers rounds from that weapon's finite reserve and supports partial reloads.
- Player-ship damage hits shields first, then a random live system.
- Drone damage reduces that drone's HP directly.
- Enemy ship, weapon, target, damage split, loaded ammo, and reserve ammo are written to the campaign log.
- Target, damage, authorization, weapon status, and ammunition are all validated on the server before state changes.

# Spelljammer Multiplayer Console — Full Drone Controller Build

Version **6.15.0** is a direct integration into the complete v6.13.1 restored full-capacity baseline. It adds the player **Drone Controller** station without removing the existing game systems, tests, or interface features.

## What changed

### Drone Controller station

- Players can join as **Drone Controller** or switch to that station later.
- The DM selects one deployed allied drone for each controller in **DM Workshop** or the **Drones** tab.
- An assigned controller can see the drone's HP, AC, initiative, notes, weapons, ammunition, and weapon upgrades.
- Controllers select an enemy ship, enter rolled damage, and fire an assigned drone weapon.
- The server authorizes every action, consumes one loaded round, applies shields first, and randomly damages one operational enemy system.
- Controllers can reload from that weapon's finite reserve ammunition.
- Optional Combat Tracker turn enforcement can restrict controller attacks and reloads to the assigned drone's active turn.
- Reassignment, unassignment, switching away from the station, or removing the drone immediately revokes player control.

### Player-side drones

- Every crew role has a **Drones** tab showing allied drone HP, AC, weapons, ammunition, and notes.
- The DM can add, edit, and remove drones and manage each drone's weapons.
- Drones automatically appear on the player side of the DM-only Combat Tracker.
- Each drone has its own initiative and can be made the active combatant.
- **Roll all drone initiatives** rolls `1d20` for every allied drone without changing enemy or player-ship initiative.
- Drones and their Combat Tracker state are included in downloaded saves and DM local autosaves.

### Enemy deletion and drone presets

- Delete an enemy ship from the **DM Workshop** or directly from the **Combat Tracker** after confirmation.
- Deletion clears the enemy's initiative, stale initiative-roll summary, active turn when needed, and crew target selections.
- Save any deployed allied drone as a reusable preset, including HP, AC, notes, weapons, ammunition, status, and weapon upgrades.
- Deploy independent copies or delete saved presets from either **Drone Presets** or the **Combat Tracker**.
- Drone presets persist in campaign saves, DM autosaves, and across **New Encounter** resets.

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
- DM-assigned Drone Controller station with attacks and reloads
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

- **71/71 automated tests passed**
- All **62** v6.13.1 regression tests were retained and updated only for the new version/schema identifiers
- **9** focused Drone Controller integration and authorization tests were added
- JavaScript syntax checks passed
- Live room creation, assignment, attacks, reloads, forged-control rejection, turn enforcement, saves, and migration were tested
- The package was built from the complete v6.13.1 archive; see `V6.14.1_INTEGRATION_AUDIT.md`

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

After deployment, completely refresh the browser or reopen the installed PWA so cache `spelljammer-v6141-full-drone-controller` replaces earlier versions.


## Celestial Map & DM Workshop update

The DM Universe Map now contains nebula-only regions, local black holes, systems with asteroid belts, and systems with two suns, alongside moons around certain planets. The supermassive black hole at the center of the galaxy is unchanged. Existing room atlases created by earlier versions are upgraded by the DM client on first load, retaining names, revealed locations, and custom planets except for the small set of systems intentionally converted into nebula-only regions.

In **DM Universe Map → DM Workshop** you can:
- Create a 0–4 planet system with a star, black hole, or an empty nebula; optionally set multiple suns, a belt, and initial moon counts.
- Search and edit any built-in or custom system. Convert a star to a black hole, convert any system to an empty nebula (confirmation permanently removes its planets and moons), add up to 3 additional suns, or toggle an asteroid belt.
- Add/remove planets and up to 8 moons per planet, naming and revealing individual moons to the player display.

DM changes synchronize through the multiplayer atlas and are included in the campaign save. The standalone player map remains read-only and only displays moons explicitly revealed to the players. The existing ship/fuel controls and encounter-on-exit clearing remain in place.
