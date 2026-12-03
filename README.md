# Spelljammer Multiplayer Ship Console — V6 Custom Systems Combat Intel + Targeted Systems

A mobile-first, shared console for a Spelljammer crew. The server is authoritative and uses only Node.js built-ins; there is no dependency installation step.

## Start

Requires Node.js 20 or newer.

```bash
npm start
```

Open `http://localhost:3000`. The DM creates a room and shares its five-character code. For remote players, deploy this folder to Render using the included `render.yaml` or use the included Dockerfile.

## New firing sequence

The Gunner must:

1. Select an enemy ship.
2. Press **Fire** on an eligible weapon.
3. Select one of that enemy's systems.
4. Only then enter the rolled damage.

The server rejects missing or mismatched target systems. Shields absorb damage first; remaining damage is applied to the selected system. The combat log records the weapon, enemy, selected system, and shield/system damage.

## Included features

- Separate Captain, Pilot, Gunner, Engineer, Lookout, Enemies, Created Ships and DM stations.
- Pilot heading, speed and maneuver selection with To Hit modifiers.
- Helm integrity limits maximum speed from 8 down by 2 per 25% lost.
- Cardinal headings: N, NE, E, SE, S, SW, W, NW.
- Directional Front/Port/Starboard weapons and engagement-side restrictions.
- Weapon dice decrease by one per complete 25% Weapon Controls integrity lost; flat modifiers remain.
- Player upgrades for To Hit, +Damage and shields.
- Gunner ammunition and reload-at-zero flow.
- Engineer repairs: one supply restores up to 10 hull/system HP.
- Player and enemy system HP; total hull is the sum of systems.
- Automatic Green/Yellow/Red alerts.
- Lookout disclosures independently control hull, shields, AC, weapons and systems; disclosed integrity is shown as percentages, while undisclosed data is CLASSIFIED.
- Enemy template library with independent encounter copies.
- Private Captain orders with acknowledgement/completion.
- DM save/load/new ship and local browser backup.
- Server-side role permissions and enemy-stat filtering.

## Notes

Active rooms live in server memory. Use **Save Ship** at the end of a session and **Load Ship** next time. A server restart ends live room codes but does not affect downloaded save files.

## Test

```bash
npm test
```
