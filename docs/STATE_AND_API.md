# State and HTTP API Reference

This document is for maintainers and advanced DMs who need to inspect saves, integrate deployment checks, or understand multiplayer privacy boundaries.

## Transport

The application uses built-in Node.js HTTP APIs and has no production npm dependency. State updates flow to browsers over Server-Sent Events. Mutations are authenticated POST requests. This keeps installation small and avoids a WebSocket proxy requirement while preserving real-time synchronization.

## Endpoints

### `GET /api/health`

Returns `ok`, application version, and number of rooms currently loaded in memory. No session is required.

### `POST /api/create`

Body: `{ "name": "DM name" }`.

Creates a room, DM player, session token, and private DM reconnect key. The browser keeps the session token only in memory and the reconnect key in local storage. A room save stores the reconnect key beside state so the same browser can recover DM access after a process restart.

### `POST /api/join`

Body: `{ "code": "ABCDE", "name": "Crew name", "role": "Gunner" }`.

Creates a non-DM session. Valid roles are Captain, Pilot, Engineer, Gunner, Lookout, and Crew.

### `POST /api/rejoin`

Body contains room code, display name, role, and the DM reconnect key when the role is DM. DM role is rejected without the matching key. Non-DM roles can rejoin a persisted room by code.

### `GET /api/events?session=<token>`

Opens an authenticated event stream. The `room:state` event contains a role-filtered snapshot. Keepalive comments are sent periodically. A new snapshot is sent after every accepted mutation.

### `POST /api/action`

Requires `Authorization: Bearer <session>`. Body contains `type` and `payload`. The server checks role permissions, mutates canonical state, saves the room, increments state version, and broadcasts personalized snapshots.

### `POST /api/export`

DM-only. Returns canonical unfiltered room state for a campaign download.

## Canonical state

Top-level state fields:

- `schemaVersion`: current migration schema; v6.10.1 uses schema 7.
- `version`: monotonic room update counter.
- `createdAt`: room state creation timestamp.
- `ship`: player ship and all systems, weapons, ammunition, and upgrades.
- `enemies`: current encounter ships.
- `enemyPresets`: reusable enemy designs.
- `upgradeLibrary`: reusable player upgrade presets.
- `orders`: bounded Captain order history.
- `log`: bounded activity history with public/private flag.
- `combat`: DM Combat Tracker state.

## Player ship

The canonical ship contains `name`, `systems`, `shields`, `repairSupplies`, `heading`, `speed`, `maneuver`, `maxSpeed`, `weapons`, `upgrades`, and calculated alert state.

Calculated hull and AC are not authoritative save inputs. They are derived for each role snapshot. This prevents stale totals when systems or upgrades change.

### Systems

A system contains:

- `id`: unique reference used by actions and disclosures;
- `key`: stable semantic key where applicable;
- `name`;
- `currentHp` and `maxHp`;
- `baseAc`;
- `repairPerSupply`;
- `upgrades`.

Effective maximum HP equals base maximum HP plus every installed HP upgrade. Integrity is current HP divided by effective maximum, rounded to a whole percentage.

### Player weapons

A weapon contains:

- `id`, `name`, `damage`, `mount`, and `range`;
- `toHit`: individual base attack bonus;
- `magazine` and `magazineMax`;
- `reserve` and `reserveMax`;
- `upgrades`.

Effective damage and effective To Hit are derived for role snapshots. The original damage expression remains canonical so Weapon Controls degradation can be recalculated after repairs.

## Enemy ship

An enemy contains exact AC, shields, systems, weapons, upgrades, range, threat, notes, and disclosure flags. Enemy hull is derived as the sum of system HP.

Enemy weapons use `toHit` as a per-weapon base value. Their effective attack value adds weapon upgrades. It is included in DM tracker data and disclosed Lookout weapon data.

The `reveal` object has Boolean values for hull, shields, AC, and weapons, plus a `systems` object keyed by system ID. A spawned preset clears reveal state.

## Combat state

Combat state contains:

- `playerAdded`: whether the player ship appears in the tracker;
- `initiatives`: map from enemy ID or `player-ship` to numeric initiative;
- `round`: positive round number;
- `activeId`: active combatant reference or null;
- `lastEnemyRoll`: timestamp and array of enemy d20 results.

Combat rows are derived. All current enemies are included automatically, then the optional player ship is added. Rows sort descending by initiative; unset entries sort after set entries.

The enemy initiative action rolls the full enemy set in one server transaction. It does not write `player-ship`, so manual player initiative is preserved.

## Upgrade object

All upgrade scopes share one normalized object with `id`, `name`, `hp`, `repair`, `ac`, `speed`, `toHit`, `damage`, `magazine`, `reserve`, and `shield`. Missing, blank, and nonnumeric values normalize to zero. Library entries also carry `scope`.

Installed library copies receive new IDs. This makes preset deletion independent from installations and allows individual installed upgrades to be removed.

## Role snapshots

### DM

Receives exact player and enemy values, presets, Upgrade Library, private logs, and derived Combat Tracker rows.

### Lookout

Receives enemy condition, range, threat, and only disclosed categories. Disclosed hull and shields are percentages. Disclosed systems carry names and percentages but not exact HP. Disclosed weapons carry safe combat descriptions and To Hit.

### Other crew

Receives exact friendly shared ship state where operationally necessary, friendly system percentages instead of exact system HP, enemy condition estimates, relevant orders, and public logs. DM-only collections are omitted.

## Action authorization summary

- `dm:*` and `combat:*`: DM only.
- `captain:*`: Captain or DM.
- `pilot:*`: Pilot or DM.
- `engineer:*`: Engineer or DM.
- `gunner:*`: Gunner or DM.
- `player:setRole`: connected non-DM station or DM acting as a station.

Authorization happens before mutation. Tests specifically verify that an unauthorized enemy-add attempt leaves the enemy collection unchanged.

## Numeric normalization

The browser uses number inputs with select-on-focus, placeholders, blur fallbacks, range correction, and explicit blank initiative support. The server still applies numeric conversion, minimum/maximum clamps, and safe fallback values.

Save migration applies the same normalization. This is important for older saves that predate weapon To Hit, system AC, combat initiative, or split ammunition.

## Persistence

Each mutation writes `data/<ROOM>.json` atomically from the process perspective using a complete JSON replacement. The persisted envelope contains room code, DM reconnect key, canonical state, and save timestamp. Presence sessions and active event streams are never persisted.

For a single tabletop group this synchronous write model keeps behavior predictable. A high-traffic deployment should replace it with queued or database-backed persistence.

## Cache version

The service worker cache is `spelljammer-console-v6.10.1`. Upgrading the cache key causes activation to remove prior caches. The fetch strategy prefers the network and falls back to cache, allowing fresh deployments while retaining an offline shell.
