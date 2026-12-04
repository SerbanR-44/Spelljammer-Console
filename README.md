# Spelljammer Multiplayer Console — Combat Intel + Random System Damage

A mobile-first, synchronized ship console for a Spelljammer table. It runs on **Node.js 20+ with no third-party dependencies**. The DM creates a room; players join from phones as Captain, Pilot, Gunner, Engineer, or Lookout.

## This build adds

### Selective enemy-system intelligence

- Every enemy has independent ship systems.
- The DM can reveal **each individual enemy system** to the Lookout.
- A revealed system appears as an integrity **percentage**; unrevealed systems show `CLASSIFIED`.
- Hull, Shields, AC, and Weapons remain separate disclosure controls.
- Exact enemy HP is removed by the server before Lookout data is sent.

### Player-ship upgrade combat bonuses

Every player-ship upgrade has separate fields for:

- Hull bonus
- Shield bonus
- **To Hit bonus**
- **+Damage bonus**

To Hit bonuses combine with Pilot speed and maneuver modifiers. +Damage is added to every player weapon after Weapon Controls dice reductions.

### Random system damage

The Gunner firing sequence is:

1. Select enemy ship.
2. Select an eligible player weapon.
3. Enter actual rolled damage.
4. Fire at the ship.

The Gunner no longer selects an enemy system. The server randomly chooses one of the target ship's operational systems. Enemy shields absorb damage first; overflow affects the randomly selected system. The combat log records the enemy, weapon, randomly hit system, and shield/system damage split.

Incoming damage to the player ship works the same way: the DM enters damage and may choose whether it bypasses shields, but the affected player system is selected randomly by the server.

## Preserved gameplay

- Live room synchronization over Server-Sent Events
- Captain-to-crew private orders and status updates
- Pilot cardinal headings, speed drop-down, maneuvers, and directional firing arcs
- Speed and maneuver To Hit modifiers
- Helm-based speed limits
- Weapon Controls dice reduction per 25% integrity lost
- Engineer system and hull repairs (1 supply restores 10 HP)
- Player and enemy systems, directional weapons, and upgrades
- Gunner ammunition and reload controls
- Condition-only enemy board for ordinary players
- Created Ships template library
- DM save/load/new ship controls
- Automatic Green/Yellow/Red alert level
- Player role switching
- PWA shell, Dockerfile, and Render blueprint

## Run locally

```bash
npm start
```

Open:

```text
http://localhost:3000
```

The DM creates a room and shares the five-character room code. Players on the same network use the host laptop's LAN address, for example `http://192.168.1.20:3000`. For remote players, deploy the project to a Node-compatible host such as Render.

## Test

```bash
npm test
```

The tests cover selective Lookout disclosures, privacy filtering, player upgrade combat bonuses, random enemy and player system damage, shield overflow, Weapon Controls scaling, Helm speed limits, hull derivation, and live HTTP startup.

## Important persistence note

Rooms are held in server memory, so a server restart clears active rooms. Use the DM **Saves** tab to download a JSON campaign save before shutting down, then load it into a newly created room next session.
