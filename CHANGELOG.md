# Changelog

## 6.10.1 — Initiative, per-weapon To Hit, and quick numeric entry

### Added

- Added **Roll all enemy initiatives** to the DM-only Combat Tracker.
- Rolls one server-side d20 for each current enemy in a single synchronized action.
- Preserves manually entered player-ship initiative when enemies are rerolled.
- Stores the latest enemy initiative roll with timestamp, enemy names, die results, and totals.
- Sorts combatants by initiative after the roll and selects the highest enemy when no active combatant is set.
- Added independent base **+To Hit** to every player weapon.
- Added independent **+To Hit** to every enemy weapon.
- Added enemy weapon To Hit to compact Enemy Presets, disclosed Lookout intelligence, and exact DM Combat Tracker rows.
- Added the player weapon To Hit breakdown: base weapon, weapon upgrade, ship-wide upgrade, Weapon Controls system upgrade, and Pilot modifier.
- Added shared quick-entry behavior to numeric fields. Focusing a number selects the existing value for immediate replacement.
- Added blank placeholders for new number fields, safe fallback values on blur/save, range correction, and intentionally blank initiative support.
- Added dependency-free real-time transport based on authenticated HTTP actions and Server-Sent Events.
- Added DM reconnect keys and automatic browser reconnect for persisted rooms.
- Added a complete importable sample campaign under `examples/`.
- Added operator and state/API documentation.

### Preserved

- Compact horizontal Enemy Preset layout.
- DM-only Combat Tracker with enemy and optional player ship rows.
- Exact tracker hull, shields, AC, systems, weapon damage, mounts, range, ammunition, and notes.
- Active-turn selection, next-turn flow, automatic round increment, manual initiative, and reset.
- Hull plus Shield AC with independent offline behavior at 0 HP.
- Evasive Action AC rules at speed 1–4 and 5–8.
- Per-system player upgrades, removable per-weapon upgrades, ship-wide upgrades, and Upgrade Library.
- Created Ships / Enemy Presets with independent encounter copies.
- Magazine and reserve ammunition, capacity upgrades, and reserve-limited reload.
- Weapon Controls damage-die degradation.
- Random system damage after shield absorption.
- Captain orders, Pilot controls, Engineer repairs, Gunner attacks, and Lookout disclosures.
- Server-side filtering of exact enemy values and DM-only collections.
- Campaign import/export, room autosaves, PWA support, Docker, and Render configuration.

### Validation

- 45 automated regression tests pass.
- JavaScript syntax checks pass for the server, state engine, and browser application.
- Live smoke testing covers health, room creation, remote-role join, authenticated mutations, per-enemy weapon To Hit, one-click enemy initiative, campaign export, and event-stream delivery.
- The final ZIP is integrity-tested after packaging.

## 6.10.0 — Compact presets and Combat Tracker

- Changed Enemy Presets from bulky columns to compact horizontal system and weapon lines.
- Added the DM-only Combat Tracker.
- Automatically included encounter enemies.
- Added the optional player ship entry.
- Added exact combat statistics and manual initiative controls.
- Added active turn, next turn, round, and reset controls.

## 6.9.2 — Restored full build and Hull + Shield AC

- Restored Enemy Presets / Created Ships.
- Combined active Hull and active Shield contributions in player AC.
- Disabled each AC contribution independently when its associated protection reached 0 HP.
- Retained per-system upgrades and full multiplayer functionality.

## 6.9.0 — Per-system upgrades

- Added named, removable upgrades to each player-ship system.
- Added system HP, repair, AC, speed, To Hit, damage, magazine, reserve, and shield upgrade fields.
- Added reusable system-upgrade presets.

## 6.8.0 — Player ship AC

- Added Hull Structure base AC.
- Added Evasive Action AC bonuses.
- Added AC to ship upgrades and Upgrade Library presets.
- Added synchronized AC breakdowns.

## 6.7.0 — Upgrade Library

- Added individually removable weapon upgrades.
- Added reusable upgrade presets.
- Preserved library data in saves and autosaves.

## 6.6.x — Ammunition and weapon upgrades

- Separated magazine ammunition from reserve ammunition.
- Made reload transfer from reserve and stop when reserve is empty.
- Added per-weapon damage and To Hit upgrades in addition to ship-wide bonuses.
- Added configurable magazine and reserve capacity.

## 6.x foundation

- Added role-based multiplayer stations and room codes.
- Added enemy contacts, systems, weapons, directional mounts, and condition estimates.
- Added random subsystem damage, Engineer repairs, Captain orders, and Pilot modifiers.
- Added selective Lookout disclosures and server-side privacy filtering.
- Added Created Ships, campaign saves, autosaves, Docker, Render, and installable PWA support.
