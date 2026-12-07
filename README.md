# Spelljammer Multiplayer Console — Private Lookout Intelligence and Refined UI

Version 6.10.3 keeps the complete restored v6.10.2 console while tightening Lookout privacy and making the interface cleaner, more consistent, and easier to use on desktop and phones.

## Lookout privacy

- The Lookout receives an enemy ship's name and, only when the DM enables disclosure, the names of its weapons.
- Enemy Hull, shields, AC, range, threat, condition, and systems are not sent to the Lookout client.
- Weapon damage, To Hit, mount, ammunition, reserve, and status are not sent to the Lookout client.
- The normal **Enemies** tab also suppresses enemy statistics for the Lookout role.
- The DM Workshop now has one clear **Show weapon names to Lookout** control per enemy instead of obsolete stat and system disclosure controls.

## Interface refinements

- Every tab has a station-aware heading and a short explanation of its purpose.
- Navigation is sticky, horizontally scrollable, and uses a clearer active state.
- Cards, spacing, controls, focus states, touch targets, and responsive layouts are more consistent.
- The Lookout uses compact weapon-name chips and explicit classified/empty states.
- Mobile action groups are easier to tap, while dense preset and Combat Tracker rows retain their compact layouts.
- Reduced-motion preferences are respected.

## Enemy Presets / Created Ships

The DM-only **Enemy Presets** tab supports a complete reusable ship library:

- Save any configured encounter enemy as a reusable preset.
- Edit preset name, AC, range, threat, notes, and shields.
- Add, edit, or remove preset systems and weapons.
- Add independent copies to an encounter with fresh enemy, system, and weapon IDs.
- Delete a preset without affecting copies already in an encounter.
- Retain presets when starting a new encounter.
- Include presets in downloaded campaign saves and DM local autosaves, and restore them when a campaign is loaded.

## System-specific upgrades

Every player-ship system owns an independent list of named, removable upgrades. A system preset can also be saved in the DM-only Upgrade Library and installed on any chosen system.

- **Maximum system HP** and **repair strength** work on any system.
- **AC** contributes from Hull Structure upgrades and from upgrades on a system whose name contains `Ward` or `Shield`.
- **Maximum speed** contributes only from the Helm.
- **To Hit**, **Damage**, **magazine capacity**, and **reserve capacity** contribute from Weapon Controls to every player weapon.
- **Shield capacity** contributes from a system whose name contains `Ward` or `Shield`, such as Arcane Wards.
- Installed upgrades can be removed one at a time without affecting the system's other upgrades.
- Removing a capacity upgrade clamps current HP, shields, speed, and ammunition safely.
- Older saves automatically gain empty system-upgrade lists, and version 6.9-style bonus field names are migrated.

## Player-ship Armor Class

```text
Total AC = active Hull AC + active Shield AC + ship-upgrade AC + Evasive Action bonus
```

- Hull AC is its configured base plus AC upgrades installed on **Hull Structure**.
- Shield AC is its configured base plus AC upgrades installed on a `Ward` or `Shield` system, such as **Arcane Wards**.
- Hull contributes no AC while Hull Structure is at **0 HP**.
- Shield contributes no AC while current Shields are at **0 HP**.
- If both have HP remaining, both contributions are included.
- **Evasive Action** at speed 1–4 adds **+1 AC**.
- **Evasive Action** at speed 5–8 adds **+2 AC**.
- Speed 0, any other maneuver, or a destroyed Helm adds no Evasion bonus.
- Ship-wide AC upgrades remain independent and continue to stack with active Hull, active Shield, and Evasion contributions.
- The synchronized total and its base/upgrade/Evasion breakdown appear in the ship summary and relevant station views.
- Older saves receive a default Hull Structure base AC of 15 and Shield base AC of 0.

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

The DM has an **Upgrade Library** tab with separate system, weapon, and ship-wide presets.

- Create a system preset directly or save one from an installed system upgrade.
- Install a system preset by choosing the destination player-ship system.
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
- Per-system named upgrades and reusable system presets
- Lookout disclosure controls
- Fully editable reusable enemy presets in **Enemy Presets / Created Ships**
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
5. Close any older installed PWA and reopen the deployment so cache version 6.10.3 activates.

## Test

```bash
npm test
```

The suite covers room creation, SSE synchronization, authorization, Lookout privacy, combat, reserves and reloads, removable weapon and system upgrades, Enemy Preset creation/editing/copying/deletion, campaign persistence, migration, Hull and Shield AC activation rules, Helm/Evasion tiers, and restored full-build functionality.

## Persistence note

Active rooms remain in server memory, so a server restart clears them. Download a save from **DM → Saves** before ending a session. Upgrade Library presets and Enemy Presets are part of that save and return when it is loaded into a new room.

## Version 6.10.2 additions retained

- **Compact Enemy Presets:** each preset system and weapon is displayed as a horizontal line, with its values and edit/remove controls on that same line. The layout wraps cleanly on phones.
- **DM-only Combat Tracker:** encounter enemies appear automatically with exact Hull, Shields, AC, systems, weapons, ammunition, range, threat, and notes.
- The DM can add or remove the player ship from the tracker, set initiative values, choose the active ship, advance turns and rounds, or reset the tracker.
- Combat Tracker state is included in campaign downloads and DM autosaves, and is never included in crew-facing state.

## Version 6.10.2 restored full build

- Rebuilt from the complete v6.10.0 Combat Tracker codebase instead of the reduced replacement.
- Added one-click server-side d20 initiative rolls for every enemy while preserving player initiative.
- Added editable base To Hit to every player and enemy weapon, presets, and Combat Tracker rows. In v6.10.3, those values remain DM-only and are no longer included in Lookout disclosures.
- Numeric fields clear temporarily on focus so a replacement number can be typed immediately; leaving a required field untouched restores its previous value.
- Retains compact Enemy Presets, DM Combat Tracker, system/weapon/ship upgrades, Upgrade Library, Hull + Shield AC, ammunition reserves, role stations, selective intelligence, saves/autosaves, PWA, Docker, and Render support.

## Version 6.10.3 additions

- Lookout enemy intelligence is now names-only: disclosed weapon names are visible, while all enemy and weapon statistics remain private.
- The server performs the redaction before sending state, so hidden values are not merely concealed by CSS or client rendering.
- DM disclosure controls are simplified to one weapon-name toggle per enemy ship.
- Added clearer tab descriptions, sticky navigation, stronger focus indicators, improved touch targets, denser spacing, compact Lookout weapon chips, and responsive action layouts.
