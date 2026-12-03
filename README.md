# Spelljammer Multiplayer Console — V6 Custom Systems Combat Intel

A dependency-free Node.js multiplayer console for a DM and remote players.

## Combat intelligence update

- The DM can reveal enemy **Hull, Shields, AC, Weapons, and Systems independently** to the Lookout.
- Revealed enemy Hull, Shields, and Systems are percentage-only. Exact current and maximum HP remain server-filtered and DM-only.
- Undisclosed intelligence displays as **CLASSIFIED**.
- Player-ship upgrades now have separate **To Hit**, **+Damage**, **Hull**, and **Shield** bonuses.
- To Hit upgrade bonuses combine with Pilot speed and maneuver modifiers. Damage bonuses apply to every player weapon after Weapon Controls has reduced its damage dice.
- Pilot headings use **N, NE, E, SE, S, SW, W, NW**. Numeric headings in older imported saves are converted automatically.

## Combat update

- The Pilot selects a **maneuver** and a **speed** from server-validated drop-down lists.
- Speed attack modifiers are `+3` at speed 0, `+2` at 1, `+1` at 2, `+0` at 3, and `-1` at 4. The same progression continues to the new maximum speed 8 (`-5`).
- Maneuver attack modifiers are Hold Course `+2`, Standard Turn `+1`, Hard Turn `-1`, Evasive Action `-2`, and Ram `+0`.
- Speed and maneuver modifiers are added together and shown on every player-ship weapon and on the Gunner station.
- Maximum speed is 8 at full Helm integrity and decreases by 2 for each complete 25% of Helm integrity lost: 8 / 6 / 4 / 2 / 0.
- The alert is automatic: **Green** normally, **Yellow** when shields are depleted, and **Red** when total hull reaches 50% or less. Red has priority over Yellow.
- Enemy ships now use health-based systems too. Their total hull is the exact sum of their system HP.
- The DM can edit, add, remove, and select the incoming-damage target for every enemy system. Player weapon damage is absorbed by enemy shields first, then applied to the selected enemy system.
- Enemy-system exact HP remains server-filtered from player views; the prior condition-estimate and Lookout disclosure rules are preserved.

## New subsystem-hull model

- The DM chooses which system receives each incoming hit.
- Shields absorb damage first unless the DM selects **Bypass shields**.
- Remaining damage lowers only the selected system's HP.
- Each system has DM-editable current and maximum HP.
- **Total hull is always calculated as the sum of all system HP.** There is no separate hull value that can drift out of sync.
- Exact system HP/current maximum values are filtered by the server and sent only to the DM.
- Players receive only each system's percentage and condition.
- The DM can add, rename, remove, or directly adjust systems at any time.
- Engineers can repair a system by 10 HP for one repair supply.

The default systems total 240 hull:

| System | HP |
|---|---:|
| Helm | 40 |
| Astral Sails | 40 |
| Weapon Controls | 50 |
| Life Support | 35 |
| Hull Plating | 75 |

## Preserved V6 Custom features

- Live multiplayer rooms and phone-friendly synchronized consoles
- DM PIN and server-side action permissions
- Private Captain-to-crew orders
- Pilot heading, maneuver, speed, and engagement-side controls
- Helm turn and maximum-speed penalties
- Front, Port, and Starboard weapon mounts
- Gunner target selection, manual rolled-damage entry, ammunition, and reloads
- One weapon die lost per complete 25% of Weapon Controls integrity lost; flat modifiers remain
- Engineer repairs: one supply restores up to 10 HP
- Enemy condition estimates for ordinary roles
- Separate Lookout disclosure switches for Hull, Shields, AC, Weapons, and Systems
- Reusable Created Ships library
- Player and enemy management, weapons, upgrades, save/load, New Ship, and browser autosave
- Render Blueprint, Dockerfile, and installable web-app shell

## Start locally

Requires Node.js 20 or newer. No dependency installation is required.

```bash
npm start
```

Open `http://localhost:3000`.

1. The DM creates a room and chooses a four-digit PIN.
2. Share the site address and five-character room code.
3. Players join and may change their roles from the header.
4. The DM uses **DM Systems** to select the damage target and apply damage.

## Test

```bash
npm test
```

Tests cover aggregate player and enemy hull calculations, directed damage, shield bypass, system editing, privacy redaction, repairs, weapon scaling, speed/maneuver/upgrade attack modifiers, upgrade damage bonuses, Helm speed limits, automatic alerts, percentage-based Lookout disclosures, cardinal-heading migration, old-save migration, and live API authorization.

## Hosting

### Render

Push this folder to a Git repository and create a Render Blueprint from `render.yaml`.

> Free hosts may restart the Node process. Use **DM / Saves → Save Ship** before ending a session and load that JSON next time.

### Docker

```bash
docker build -t spelljammer-console .
docker run --rm -p 3000:3000 spelljammer-console
```

## Save compatibility

When a save with the older single `ship.hull` value is loaded, the server migrates it into the five default systems while preserving the prior overall hull percentage. Older enemy ships with a single hull value are likewise migrated into enemy systems. Numeric headings are converted to the nearest cardinal/intercardinal heading. New saves use schema version 11.
