# Spelljammer Multiplayer Console — Per-Weapon Upgrades

A mobile-first multiplayer ship console for Node.js 20+. Room creation uses HTTP and live synchronization uses Server-Sent Events, so it works locally or on WebSocket-unfriendly proxies.

## Start

```bash
npm start
```

Open `http://localhost:3000`. The Ship Master creates a room and shares the five-character code.

## New in 6.6.0

- Every player weapon has independent **To Hit** and **Damage** upgrade values.
- The individual values stack with the existing ship-wide To Hit and Damage upgrades.
- Gunner cards show the full breakdown: Pilot, ship-wide, weapon-specific, and total.
- The final damage applied is rolled damage + ship damage upgrade + that weapon's damage upgrade.
- Old saves without weapon-specific upgrades migrate to `{ "toHit": 0, "damage": 0 }`.

## Ammunition

Each weapon keeps separate loaded magazine and reserve values. Magazine and reserve ship upgrades change capacity for every weapon. Reloading transfers available reserve rounds into the magazine and supports partial reloads.

## Deploy

A `render.yaml` and `Dockerfile` are included. For Render use:

- Build: `npm install`
- Start: `npm start`
- Health check: `/api/health`

Rooms are held in server memory in this standalone package; a server restart clears them. Campaign state can be exported from the DM station and imported later.

## Tests

```bash
npm test
```
