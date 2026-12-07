# Spelljammer Multiplayer Console v6.10.1

A complete role-based ship console for a Spelljammer campaign. The DM creates a room; remote players join from phones or computers as Captain, Pilot, Engineer, Gunner, Lookout, or Crew. Every change is synchronized in real time.

## What changed in v6.10.1

### One-click enemy initiative

The DM-only **Combat Tracker** now has a prominent **Roll all enemy initiatives** button. One press rolls a cryptographically generated d20 result for every enemy ship currently in the encounter. The roll:

- updates every enemy initiative in one synchronized operation;
- leaves a manually entered player-ship initiative unchanged;
- records a visible roll summary with each enemy name and result;
- sorts tracker entries from highest to lowest initiative;
- selects the highest enemy as active when there is no active combatant;
- remains private to the DM.

The DM can still enter or override any initiative manually, add/remove the player ship, set the active combatant, advance turns and rounds, or reset the tracker.

### +To Hit on every weapon

Every player and enemy weapon now has its own editable **+To Hit** value.

Player effective To Hit is calculated as:

```text
weapon base To Hit
+ weapon-specific upgrade To Hit
+ ship-wide upgrade To Hit
+ Weapon Controls system-upgrade To Hit
+ current Pilot speed/maneuver modifier
```

Enemy weapon To Hit is stored independently per weapon and appears in Enemy editing, Enemy Presets, Lookout intelligence when Weapons is disclosed, and the DM Combat Tracker. Imported older saves receive a safe base value of 0.

### Quick-entry numeric inputs

Numeric fields throughout the interface are designed to be overwritten immediately:

- focusing or tapping a numeric field selects its entire current value;
- a default `0` or `1` can therefore be replaced by typing, without Backspace/Delete;
- new numeric fields can start blank and use a descriptive placeholder;
- blank required numeric fields receive their safe internal default on blur;
- out-of-range values are clamped on blur;
- Combat Tracker initiatives can intentionally remain blank;
- server-side normalization still preserves valid defaults for saves and multiplayer actions.

This behavior is shared by DM ship controls, system HP and AC, weapon and ammunition values, upgrades, enemy ships and presets, hull/shields, damage fields, initiative, and other editable numeric values.

## Preserved full-console features

### Multiplayer and hosting

- Real-time Server-Sent Events synchronization with authenticated actions.
- DM room creation with short room code.
- Remote role selection and role changes.
- Local room JSON persistence between server restarts.
- Installable PWA shell and cache-version updates.
- Render Blueprint and Docker deployment configuration.
- Health endpoint at `/api/health`.

### Player ship

- Hull equals the sum of all player-ship system HP.
- Each system has exact current/max HP for the DM and integrity percentage for players.
- Systems are configurable and independently upgradeable.
- Random system damage after shields are depleted.
- Alert changes: Yellow at depleted shields and Red at 50% hull or lower.
- Hull and shield AC contributions switch off independently at 0 HP.
- Evasive Action adds +1 AC at speed 1–4 and +2 AC at speed 5–8.
- Ship-wide, system-specific, and weapon-specific upgrades are removable.
- Reusable Upgrade Library presets.

### Helm and weapons

- Cardinal headings: N, NE, E, SE, S, SW, W, NW.
- Speed maximum falls by 2 for each 25% Helm integrity lost.
- Speed and maneuver modify all player weapon attack bonuses.
- Player weapons use directional mounts: Front, Port, Starboard, or Aft.
- Weapon Controls loses one damage die per 25% integrity lost.
- Flat damage bonuses remain after dice scaling.
- Magazine and reserve ammunition are separate.
- Reloading transfers rounds from reserve only and stops when reserve is empty.
- Magazine/reserve capacities support upgrades.

### Crew stations

- Captain: targeted or ship-wide orders.
- Pilot: heading, speed, maneuver, attack modifier, and Evasion AC.
- Engineer: visible system layout, system repair, and 1-supply/10-HP hull repair.
- Gunner: effective dice, complete To Hit breakdown, target selection, damage entry, ammunition, and reload.
- Lookout: server-filtered Hull, Shields, AC, Weapons, and per-system disclosures.
- Crew: general status, systems, and orders.

### Enemies and presets

- Encounter enemy ships with systems, shields, AC, weapons, range, threat, and notes.
- Exact enemy values are DM-only.
- Other roles receive condition estimates.
- Lookout disclosure categories are independent.
- Created Ships / Enemy Presets can be spawned as multiple independent copies.
- Preset systems and weapons use compact horizontal lines instead of bulky columns.
- Presets are included in campaign saves and server autosaves.

### DM Combat Tracker

- Automatically includes every encounter enemy.
- Optional Add Player Ship button.
- Exact hull, shields, AC, system HP/integrity, and weapons.
- Per-weapon damage, mount, range, ammunition where relevant, and +To Hit.
- Manual and one-click enemy initiative controls.
- Active turn, Next Turn, automatic round advancement, and reset.
- Combat data is private to the DM and included in saves.

## Local start

Requires Node.js 20 or newer.

```bash
npm install
npm start
```

Open `http://localhost:3000`. The DM creates a command room. Players open the same public URL and enter the room code.

## Render deployment

1. Extract this package into a Git repository.
2. Push it to GitHub.
3. In Render, create a **Web Service** from the repository or use `render.yaml` as a Blueprint.
4. Use:
   - Build command: `npm install`
   - Start command: `npm start`
   - Health check: `/api/health`
5. Redeploy and completely refresh or reopen the installed PWA so cache `v6.10.1` replaces older assets.

On Render's free ephemeral filesystem, room JSON persistence is not guaranteed across redeploys. Download campaign saves regularly. For durable persistence, mount persistent storage or connect a database.

## Docker

```bash
docker build -t spelljammer-console .
docker run --rm -p 3000:3000 -v "$PWD/data:/app/data" spelljammer-console
```

## Campaign saves

The DM can download a JSON campaign save from **Save & Logs**. Importing normalizes older schemas and preserves safe defaults. The save contains ship state, systems, weapons, ammunition, removable upgrades, Upgrade Library, encounter enemies, Enemy Presets, disclosure choices, combat state, orders, and activity history.

## Validation and privacy notes

- Mutating controls are checked on the server against the connected role.
- DM-only combat data, enemy exact HP, presets, and upgrade library are omitted from crew payloads.
- Lookout information is filtered on the server, not merely hidden with CSS.
- Numeric inputs are normalized again on the server even after browser validation.
- Weapon damage expressions use the form `NdS`, optionally followed by a signed flat modifier (for example `4d10+3`).

## Tests

```bash
npm test
npm run check
```

The suite covers the AC rules, damage-die degradation, random system damage, privacy filtering, ammunition, per-weapon To Hit, save migration, one-click enemy initiative, blank initiative behavior, DM authorization, and the numeric quick-entry contract.
