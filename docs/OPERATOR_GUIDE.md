# Spelljammer Console Operator Guide

This guide describes a complete session from setup through combat, damage, repair, saves, and recovery. It is included in the package so a DM can use the console without referring to external documentation.

## 1. Before the session

Install Node.js 20 or newer. Extract the archive into a normal project folder. Run `npm install`, then `npm start`. The console listens on the port in the `PORT` environment variable, or port 3000 when `PORT` is not set.

For local play, open `http://localhost:3000`. For remote players, deploy the project to a public HTTPS host such as Render. The included `render.yaml` uses the correct build, start, and health-check settings. HTTPS is recommended because browsers apply stricter PWA and network rules on insecure public origins.

The server stores each room under `data/<ROOM>.json` by default. Set `ROOM_DATA_DIR` to move this folder. A Docker deployment should mount `/app/data` if room state must survive container replacement. Render free instances may use an ephemeral filesystem, so download campaign saves after major changes.

## 2. Creating and joining a room

The DM enters a display name and presses **Create command room**. The five-character room code appears at the top of the console. Send the public console URL and room code to the players.

Players enter the room code, a display name, and a station:

- **Captain** issues orders to a selected station or the entire crew.
- **Pilot** controls heading, speed, and maneuver.
- **Engineer** sees system integrity and spends repair supplies.
- **Gunner** fires, records damage, and reloads weapons.
- **Lookout** receives intelligence that the DM explicitly discloses.
- **Crew** receives general status and orders.

The browser stores the room, name, and role for reconnect. A DM room also stores a private reconnect key in that browser. Refreshing the page reconnects to the saved station. Do not copy the browser's local storage or DM reconnect key to a player.

## 3. Numeric-field quick entry

Every editable numeric field uses the same interaction rule. When a field receives focus by mouse, touch, or keyboard, its current value is selected. Typing immediately replaces that value. This is especially useful for fields initialized to 0 or 1.

New forms use blank fields and placeholders where a visible default would otherwise slow entry. If a required numeric field is left blank, it receives its safe internal default on blur or save. Values outside a declared range are clamped. Initiative is intentionally different: a blank initiative means “not rolled,” so it remains blank until the DM enters a result or rolls enemy initiative.

The server normalizes values again. Browser behavior improves data entry but is not trusted as the only validation layer.

## 4. Building the player ship

Open **DM Workshop**. The top form controls the ship name, shield pool, repair supplies, and base maximum speed. Save after editing.

### Systems

Each system has:

- a name and stable internal identifier;
- current HP;
- base maximum HP;
- an optional AC contribution;
- repair strength per supply;
- zero or more named, removable upgrades.

The player ship's total hull is the sum of the effective maximum HP and current HP of every system. The DM sees exact values. Crew stations receive integrity percentages and condition labels instead of exact system HP.

The default systems are Hull Structure, Arcane Wards, Helm, Weapon Controls, and Astral Sails. Additional systems can be added. Removing a system is permanent for the current state, so download a save first when restructuring an established ship.

### AC

Player ship AC is computed from four independent parts:

1. Hull Structure base AC and Hull Structure AC upgrades, while Hull Structure is above 0 HP.
2. Arcane Wards base AC and shield-system AC upgrades, while both Arcane Wards and the shield pool are above 0.
3. Ship-wide AC upgrades.
4. Evasive Action: +1 at speed 1–4, or +2 at speed 5–8.

A destroyed Hull Structure removes the hull contribution. Depleted shields or a destroyed Arcane Wards system removes the shield contribution. Ship-wide AC remains independent. A destroyed Helm cannot provide Evasion AC.

### Player weapons

Every weapon stores a name, damage expression, mount, range, base +To Hit, magazine, magazine capacity, reserve ammunition, reserve capacity, and named upgrades. Damage uses `NdS` with an optional signed flat modifier, for example `4d10+3`.

The base +To Hit belongs to the individual weapon. Effective player +To Hit is:

```text
base weapon To Hit
+ weapon-upgrade To Hit
+ ship-upgrade To Hit
+ Weapon Controls system-upgrade To Hit
+ Pilot speed modifier
+ Pilot maneuver modifier
```

The Gunner sees the total and the full breakdown. The DM can edit each weapon's base value in the Workshop.

Magazine and reserve are separate. Firing spends one loaded round. Reloading transfers rounds from reserve into the magazine up to its effective capacity. Empty reserve prevents further reloads. The DM can replenish or change reserve values in the Workshop.

## 5. Upgrades

The console supports three player upgrade scopes:

- **Ship-wide** upgrades apply to the ship as a whole.
- **System** upgrades apply only to their selected system.
- **Weapon** upgrades apply only to their selected weapon.

Upgrade fields cover HP, repair, AC, speed, To Hit, damage, magazine capacity, reserve capacity, and shield capacity. Not every field is meaningful on every scope; use the scope whose calculation consumes that bonus.

Installed upgrades have independent delete controls. Deleting one upgrade does not remove other upgrades. The **Upgrade Library** stores reusable presets. Installing a library preset creates a copy, so deleting the preset later does not remove installed copies.

Campaign export includes installed upgrades and the Upgrade Library.

## 6. Helm operation

The Pilot selects one of eight cardinal headings: N, NE, E, SE, S, SW, W, or NW. The allowed speed list is rebuilt from the current effective maximum.

Helm integrity reduces maximum speed:

- 100% integrity: no penalty.
- 75% to less than 100%: −2 maximum speed.
- 50% to less than 75%: −4 maximum speed.
- 25% to less than 50%: −6 maximum speed.
- Below 25% or destroyed: severe reduction; destroyed Helm allows speed 0 only.

Speed modifies weapon attacks. Speed 0 provides +3; speed 1 provides +2; speed 2 provides +1; speed 3 provides +0; speed 4 provides −1. Higher speeds continue the progression. Maneuvers add Hold Course +2, Standard Turn +1, Hard Turn −1, Evasive Action −2, or Ram +0.

## 7. Weapon Controls damage

Every player weapon loses one damage die per 25% Weapon Controls integrity lost. A `4d10+3` weapon becomes `3d10+3` at 75%, `2d10+3` at 50%, and `1d10+3` at 25%. At 0% it cannot fire. A `2d10` weapon reaches zero dice earlier and cannot fire when no dice remain. Flat modifiers and upgrade damage bonuses remain attached to surviving dice.

## 8. Enemy ships

Open **Enemies** and create a contact with name, AC, shield capacity, initial hull-system HP, range, and threat. Add or edit its systems and weapons directly on the card.

Each enemy weapon has its own name, damage, mount, range, and +To Hit. The value appears in encounter editing, saved presets, disclosed Lookout weapons, and the Combat Tracker.

Damage first removes enemy shields, then selects one living enemy system at random for remaining damage. The DM can also use the same random-system damage control directly. Enemy hull is the sum of enemy system HP.

### Lookout disclosure

The DM independently controls Hull, Shields, AC, Weapons, and every individual system. Hidden categories are removed from the server payload. They are not merely concealed in the page.

Disclosed Hull and Shields appear as percentages. Disclosed systems show integrity percentages. Disclosed weapons show damage, mount, range, and +To Hit. Unrevealed categories appear as CLASSIFIED.

Captain, Pilot, Engineer, Gunner, and Crew receive only enemy name, range, threat, and broad condition. Exact enemy HP remains DM-only.

## 9. Enemy Presets

Save any configured encounter enemy as a preset. The **Enemy Presets** tab uses compact horizontal system and weapon lines so a fleet library remains readable.

A preset keeps systems, weapons, To Hit values, AC, shields, range, threat, notes, and upgrades. **Add to encounter** creates an independent copy with new identifiers and cleared disclosure choices. Changes or damage to the spawned enemy do not modify the saved preset. Deleting a preset does not remove existing encounter copies.

## 10. Combat Tracker

The Combat Tracker exists only in DM state payloads. Every encounter enemy appears automatically. Use **Add player ship** to add the synchronized player ship with exact hull, shields, AC breakdown, systems, weapons, ammunition, and effective attack values.

### Rolling enemy initiative

Press **Roll all enemy initiatives** once. The server rolls one d20 independently for every current enemy. It writes every result in one state update, records a summary, sorts combatants from highest to lowest, and selects the highest enemy when no active combatant exists.

The player ship is not rolled by this button. Enter the player initiative manually. A previously entered player initiative remains unchanged when enemy initiatives are rerolled.

Any initiative can be overwritten manually. Focusing the field selects its current value. Leaving it blank removes the initiative rather than converting it to zero.

Use **Set active** to choose a combatant, and **Next turn** to advance through sorted entries. Advancing past the last entry increments the round. **Reset** clears round, initiatives, active combatant, roll summary, and the optional player entry; it does not remove encounter enemies.

## 11. Gunnery workflow

The Gunner chooses an enemy, rolls the displayed effective damage dice at the table or in a dice tool, enters total damage, and presses Fire. The server spends one magazine round, applies the entered damage to shields and a random living system, and writes the result to the activity log.

The target system is not chosen by the Gunner. This preserves the random-system damage rule. Firing is blocked when the magazine is empty or Weapon Controls leaves no damage dice.

Use Reload to transfer reserve rounds. The UI disables reload when the magazine is full or reserve is empty, and the server enforces the same rules.

## 12. Engineering workflow

The Engineer sees each system's percentage and condition. Repairing a system spends one supply and restores its effective repair amount, capped at effective maximum HP. The dedicated hull repair selects the most damaged system, spends one supply, and restores 10 HP, capped at maximum.

The DM can change supplies, exact HP, maximum HP, and repair strength. Repair controls remain server-authorized to Engineer or DM roles.

## 13. Alerts

The alert color summarizes immediate ship condition:

- Green while shields remain and hull is above 50%.
- Yellow when shields reach zero while hull remains above 50%.
- Red when total hull reaches 50% or lower.

Because hull is the sum of systems, system damage automatically changes the total and can trigger Red alert.

## 14. Orders

The Captain chooses All or a station and writes an order. The server sends a targeted order only to that role and the DM. Orders to All appear for every player. The order log records author, recipient, text, and timestamp.

## 15. Saves and recovery

Use **Download campaign save** before major edits and at the end of a session. The JSON includes:

- player ship, systems, weapons, ammo, AC configuration, and upgrades;
- encounter enemies and disclosure selections;
- Enemy Presets and Upgrade Library;
- orders and activity history;
- Combat Tracker initiatives, active combatant, round, and last roll.

Import accepts earlier compatible saves and normalizes missing values. Old weapons receive To Hit 0. Numeric strings are converted when possible; invalid values receive safe defaults. Always retain a backup before importing over a live room.

## 16. Troubleshooting

### Create button appears inactive

Confirm JavaScript loaded successfully, then open `/api/health`. It should return JSON with `ok: true` and version `6.10.1`. Clear an old PWA cache by fully closing and reopening the installed app, or use a hard refresh.

### Players cannot join

They must use the public deployment URL, not the DM's `localhost` URL. Check the room code and deployment health. If the host restarted, persisted rooms can be loaded by code only when the configured data directory survived the restart.

### Old interface remains after deployment

The service-worker cache name is versioned. Fully close all installed PWA windows, reopen, and refresh. In browser developer tools, unregister the old service worker only if a normal refresh does not update it.

### Numeric values revert

Check the field's minimum and maximum. Invalid or blank required values normalize on blur/save. Initiative is allowed to remain blank; other numeric fields may restore their safe fallback.

### Enemy initiative did not include a ship

The button rolls all ships currently in the encounter at the instant it is pressed. Add or spawn the enemy first, then roll again. The player ship is intentionally excluded.

### Damage did not hit a system

Shields absorb damage first. A random living system receives only the amount left after shields. If no damage remains, no system is selected.

## 17. Verification commands

Run syntax and regression checks:

```bash
npm run check
```

Run the test suite only:

```bash
npm test
```

Check the running service:

```bash
curl http://localhost:3000/api/health
```

A healthy v6.10.1 response identifies the version and current in-memory room count.
