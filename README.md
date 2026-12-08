# Spelljammer Multiplayer Console v6.13.0

A zero-dependency Node 20 multiplayer command console for a Spelljammer campaign.

## New in 6.13.0

- **Delete enemy ship from Combat Tracker** — every hostile combatant has a clearly labeled, confirmed deletion action.
- **Delete enemy ship from DM Workshop** — the same server-authorized action is available beside each enemy ship.
- **Drone Presets** — save any active allied drone, including HP, AC, notes, weapons, To Hit, damage, mount, magazine, reserve and weapon status.
- **Add preset to Combat Tracker** — quick-deploy a saved drone from the tracker or the dedicated Drone Presets tab.
- **Delete drone presets** — remove reusable presets without affecting drone instances already in combat.
- **Backward compatibility** — older campaign JSON saves receive an empty `dronePresets` collection automatically.

## Preserved full-console features

- HTTPS room creation and reconnecting Server-Sent Events synchronization
- Captain-to-crew orders
- Pilot heading, speed, maneuver, engagement-side controls, and Evasion AC
- Gunner target selection, directional mounts, random enemy-system damage, magazine/reserve ammunition, and reload
- Engineer system repair and combined-system hull
- DM-selective Lookout disclosures with percentage-only Hull, Shield, and individual System intelligence
- Weapon-name-only Lookout disclosure (no damage, To Hit, ammunition, or mount statistics)
- Player systems, weapons, ship upgrades, per-system upgrades, per-weapon upgrades, Upgrade Library, Enemy Presets
- Hull + Shield AC contributions that deactivate when the applicable HP reaches zero
- Allied drones with HP, AC, notes, multiple weapons, initiative, and Combat Tracker presence
- Enemy and drone one-click initiative rolls
- Save, load, new campaign, local DM autosave, and older-save migration
- Server-side DM authorization and server-side Lookout redaction

## Run locally

```bash
npm install
npm start
```

Open `http://localhost:3000`.

## Test

```bash
npm test
```

## Render

- Build command: `npm install`
- Start command: `npm start`
- Health check: `/api/health`

Room state is held in server memory for the live session. Use **DM → Saves** to download a portable campaign JSON at the end of play. The DM browser also keeps an automatic local backup.
