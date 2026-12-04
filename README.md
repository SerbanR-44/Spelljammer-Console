# Spelljammer Multiplayer Console — Upgrade Library Build

Version 6.7.0 keeps the complete multiplayer console, finite ammunition reserves, and ship-wide upgrades while adding **removable named upgrades for each weapon** and a reusable **Upgrade Library**.

## Removable per-weapon upgrades

In **DM Workshop → Player weapons**, every weapon now has its own list of named upgrades.

- Select **Add weapon upgrade** to enter a name, To Hit bonus, and Damage bonus.
- Add as many independent upgrades as needed to the same weapon.
- The bonuses stack with one another, the Pilot modifier, and ship-wide upgrades.
- Select **Delete upgrade** beside an installed entry to remove only that upgrade.
- Select **Save to library** to retain an installed upgrade as a reusable preset.
- Older version 6.6 saves with one aggregate weapon bonus migrate automatically to a removable entry named **Legacy weapon upgrade**.

The Gunner continues to see the full bonus breakdown. The server adds the combined Damage bonus exactly once after the Gunner enters the rolled dice total.

## Upgrade Library tab

The DM now has an **Upgrade Library** tab with separate weapon and ship-wide presets.

- Create a weapon preset directly or save one from an installed weapon upgrade.
- Create a ship preset directly or save an installed ship-wide upgrade.
- Install a weapon preset by choosing the destination weapon.
- Install a ship preset with one confirmation.
- Delete a preset without affecting copies already installed on a weapon or ship.
- Presets survive **New ship**, are included in JSON saves and local autosaves, and are restored when a save is loaded.

Only the DM receives the library data or can change upgrades and presets.

## Ammunition model

- Every player weapon has a loaded magazine, maximum magazine capacity, reserve, and maximum reserve capacity.
- Firing spends one loaded round.
- Reloading moves only the rounds needed from reserve into the magazine.
- Low reserves produce a partial reload; zero reserve blocks reloading.
- The DM can edit each weapon's loaded ammunition, base magazine capacity, current reserve, and base reserve capacity.
- Ship-wide upgrades can independently increase magazine capacity and reserve ammunition for every weapon.
- Removing a ship-wide capacity upgrade safely reverses and clamps its effects.

## Networking and gameplay retained

- HTTPS room creation and commands
- Server-Sent Events live synchronization with automatic reconnection
- Captain orders and order status
- Pilot heading, speed, maneuver, firing side, Helm restrictions, and attack modifiers
- Gunner target selection, directional mounts, finite ammunition, and Weapon Controls dice reduction
- Random player and enemy subsystem damage
- Engineer repairs and repair supplies
- DM-editable player/enemy systems, shields, weapons, resources, and upgrades
- Lookout disclosure controls
- Enemy ship templates in **Created Ships**
- JSON save/load, New Ship, and DM local autosave
- Role changes, live presence, encounter log, responsive phone layouts, Docker, and Render support

## Run locally

Requires Node.js 20 or newer. There are no package dependencies.

```bash
npm start
```

Open:

```text
http://localhost:3000
```

Create a room as the DM and share the site address plus the five-character room code.

## Deploy on Render

1. Replace the files in the existing repository with this package.
2. Commit and push.
3. Redeploy the Render service.
4. Use `npm install` as the build command, `npm start` as the start command, and `/api/health` as the health check.
5. Close any older installed PWA and reopen the deployment so cache version 6.7.0 activates.

## Test

```bash
npm test
```

The suite covers room creation, SSE synchronization, authorization, combat, reserves and reloads, ship-wide upgrades, removable per-weapon upgrades, preset save/apply/delete behavior, migration, new-encounter persistence, save compatibility, damage scaling, and Helm limits.

## Persistence note

Active rooms remain in server memory, so a server restart clears them. Download a save from **DM → Saves** before ending a session. Upgrade Library presets are part of that save and will return when it is loaded into a new room.
