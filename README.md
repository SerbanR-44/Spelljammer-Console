# Spelljammer Multiplayer Console v6.9.0

A phone-first, live multiplayer ship console for a Spelljammer-style tabletop campaign. The Dungeon Master creates a five-character command room; Captain, Pilot, Gunner, Engineer, and Lookout players join from their phones. No npm dependencies are required.

## New in 6.9.0: upgrades for every player-ship system

Every player-ship system has its own independent list of named, removable upgrades. In **DM → Workshop**, select **Upgrade** beside a system and choose any applicable bonus:

| Bonus | Typical target | Effect |
|---|---|---|
| Maximum HP | Any system | Raises only that system's effective maximum HP; total hull updates because hull is the sum of all systems. |
| Repair per supply | Any system | Adds to the normal 10 HP restored when the Engineer spends one repair supply on that system. |
| AC | Hull Structure | Adds to player-ship AC independently of ship-wide AC upgrades. |
| Maximum speed | Helm | Raises the speed ceiling determined by Helm integrity. |
| To Hit / Damage | Weapon Controls | Applies to all player weapons, between ship-wide and per-weapon bonuses. |
| Magazine / Reserve | Weapon Controls | Raises every player weapon's effective ammunition capacity. |
| Shield capacity | Arcane Wards | Raises maximum shields. |

Installed system upgrades are shown under their target system in the DM Workshop and can be deleted individually. They may also be saved as **System** presets in the Upgrade Library, installed on another selected system, and removed from the library without deleting installed copies.

### Bonus order

- `Total weapon To Hit = Pilot modifier + ship-wide bonus + Weapon Controls bonus + individual weapon bonus`
- `Total weapon Damage bonus = ship-wide bonus + Weapon Controls bonus + individual weapon bonus`
- `Total AC = Hull Structure base AC + ship-wide AC + Hull Structure AC upgrades + Evasion AC`
- Evasive Action at speed 1–4 adds `+1 AC`; speed 5 or higher adds `+2 AC`. It adds nothing at speed 0 or with a destroyed Helm.

## Existing console features retained

- **Captain:** private/station orders, priority, acknowledgements, crew presence.
- **Pilot:** cardinal headings, maneuver selection, integrity-limited speed dropdown, weapon To Hit effects.
- **Gunner:** directional firing arcs, scaled damage dice, magazine/reserve ammunition, reloads, ship-wide/system/per-weapon bonus breakdown, random enemy-system hits.
- **Engineer:** visible, responsive system grid; percentage integrity; one-supply repairs; per-system repair bonuses.
- **Lookout:** DM-controlled disclosures for enemy Hull, Shields, AC, Weapons, and individual systems; percentage-only intelligence and `CLASSIFIED` placeholders.
- **DM Workshop:** exact system HP, system add/edit/remove, random incoming subsystem damage, weapons, ammunition, enemies, selective intelligence, round control, ship-wide upgrades, campaign import/export.
- **Upgrade Library:** reusable system, weapon, and ship presets.
- **Combat:** shields absorb first; overflow strikes a random operational subsystem; destroyed systems are excluded.
- **Persistence:** active rooms autosave to `data/rooms.json`; campaign JSON download/upload is included.
- **Networking:** reliable HTTP room creation plus reconnecting Server-Sent Events for live updates.
- **Deployment:** local/LAN, Render configuration, Dockerfile, PWA manifest and offline shell caching.

## Run on your laptop

Requires **Node.js 20 or newer**.

```bash
npm start
```

Open `http://localhost:3000` on the laptop. Create a command room.

For players on the same Wi-Fi, find the laptop's local IPv4 address (`ipconfig` on Windows, `ip addr` on Linux, or Network settings on macOS). Players open, for example:

```text
http://192.168.1.20:3000
```

If players are not on the same network, deploy to a Node-compatible host such as Render or use a secure tunnel. The room state lives on the server, not separately on each phone.

## Render

The included `render.yaml` uses:

```text
Build command: npm install
Start command: npm start
Health check: /api/health
```

Free instances may have ephemeral storage; use a persistent disk or regularly download campaign saves if long-term room persistence matters.

## Docker

```bash
docker build -t spelljammer-console .
docker run --rm -p 3000:3000 -v spelljammer-data:/app/data spelljammer-console
```

## Testing

```bash
npm test
```

The test suite covers system-scoped bonuses, stacking and removal, presets, privacy, migration, AC, Evasion, Helm limits, weapon degradation, reloads, random subsystem damage, HTTP room creation, authorization, and static/PWA delivery.

## Updating an earlier deployment

1. Replace the old project files with this package.
2. Keep or restore any campaign JSON saves you need.
3. Redeploy with Node.js 20+.
4. Fully close and reopen the installed PWA, or refresh the browser, so cache `spelljammer-console-v6.9.0-system-upgrades` replaces the older client.
