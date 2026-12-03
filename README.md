# Spelljammer Multiplayer Console — V6 Custom Systems Combat + Intelligence

A dependency-free Node.js multiplayer ship console designed for a DM host and phone-based crew stations.

## This update

- **Enemy system intelligence:** the DM can independently reveal enemy Hull, Shields, AC, Weapons, and Systems to the Lookout.
- **Percentage-only telemetry:** revealed Hull, Shields, and every enemy system are transmitted to the Lookout as percentages. Exact current/max HP remains in the DM payload only. Unrevealed fields display `CLASSIFIED`.
- **Player ship upgrade bonuses:** upgrades now have separate **To Hit bonus** and **+Damage bonus** cells in addition to Hull and Shield bonuses. The totals apply to every player-ship weapon.
- **Cardinal headings:** the Pilot heading selector uses `N, NE, E, SE, S, SW, W, NW` instead of degrees/numbers.

## Preserved gameplay

- Live rooms, role changes, private Captain orders, acknowledgements, rounds, and phases.
- Pilot speed is limited by Helm integrity: 100% → 8, 75% → 6, 50% → 4, 25% → 2, 0% → 0.
- Speed and maneuver To Hit modifiers are combined with upgrade bonuses.
- Weapon Controls removes one damage die for every complete 25% integrity lost; flat modifiers and upgrade damage remain.
- Directional Front/Port/Starboard firing, target selection, rolled-damage prompt, ammunition, and empty-magazine reload.
- Exact system HP is DM-only. Total hull is the sum of system HP. Shields absorb damage before the selected system unless bypassed.
- Engineer repairs spend one supply and restore up to 10 HP.
- Automatic Green/Yellow/Red alerts.
- Enemy systems, Created Ships templates, campaign export/import, and on-disk room autosaves.

## Start

Requires **Node.js 20 or newer**. There are no external packages to install.

```bash
npm start
```

Open:

```text
http://localhost:3000
```

The DM creates a room and shares the five-character room code. Players can join from the same network using the host computer's LAN address, or from elsewhere when deployed to a public Node host.

## Test

```bash
npm test
```

## Persistence and privacy

Each room is saved to `data/rooms/<CODE>.json` after every successful action. Download campaign saves from DM Control. The DM PIN is intended for a trusted private game group; it is stored with the local room file and is not a substitute for production identity management.

Role-specific views are generated on the server. Lookout telemetry never contains exact enemy Hull, Shield, or system current/max values. Other player roles receive enemy condition estimates only.

## Deployment

A `Dockerfile` and `render.yaml` are included. Persistent room files require a persistent disk on the hosting platform; without one, active data may be lost when a free instance restarts. Download campaign saves between sessions when using ephemeral hosting.
