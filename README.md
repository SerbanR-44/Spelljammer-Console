# Spelljammer Multiplayer Console v6.11.0

A real-time, role-based command deck for a multiplayer Spelljammer campaign. Version 6.11.0 keeps the complete gameplay model from v6.10.3, restores selective Lookout intelligence for Hull, Shields, AC, and individual enemy Systems, keeps weapon intelligence name-only, and replaces the entire interface with a new responsive navigation design.

## Start locally

```bash
npm install
npm start
```

Open `http://localhost:3000`. The DM selects **Create room**. Players use the six-character room code.

## Deploy on Render

1. Create a free Web Service from this folder/repository.
2. Build command: `npm install`
3. Start command: `npm start`
4. Health check: `/api/health`

`render.yaml` is included for Blueprint deployment. A Dockerfile is also included.

## Lookout privacy contract

The server produces a separate view for every connected client. The Lookout never receives the complete enemy object.

- **Hull:** when disclosed, only the percentage is sent; otherwise the field is absent and the UI shows `CLASSIFIED`.
- **Shields:** when disclosed, only the percentage is sent; otherwise the field is absent.
- **AC:** sent only when its DM disclosure is enabled.
- **Systems:** each system has its own DM toggle. A revealed system is sent as name + integrity percentage. Undisclosed system names, HP, maximum HP, upgrades, and other data are omitted.
- **Weapons:** when disclosed, only weapon names/types are sent. Damage dice, To Hit, mount/arc, magazine, reserve, range, status, upgrades, and other weapon details are omitted.
- **Other player roles:** receive only each enemy name and general condition estimate.

Run `npm test` to verify this contract.

## Complete feature set

- HTTPS room creation, live WebSocket synchronization, reconnect, and player role changes
- Captain-to-crew orders
- Pilot headings (N/NE/E/SE/S/SW/W/NW), maneuver and speed effects, damaged-Helm speed cap, and selected enemy bearing
- Directional player weapons; Weapon Controls damage-die reduction; rolled-damage entry; random enemy-system impacts
- Separate magazine, maximum magazine, and reserve ammunition; Gunner reloads; ship/system/weapon ammo bonuses
- Engineer system repair using one supply for 10 HP plus repair bonuses
- Player and enemy systems, weapons, ship upgrades, per-system upgrades, and removable per-weapon upgrades
- Hull/Shield AC activation rules, Evasive Action AC, and AC upgrades
- DM-selective Lookout disclosures with server-side redaction
- Reusable Enemy Presets in compact horizontal layouts
- Reusable Upgrade Library
- DM-only Combat Tracker with player ship, exact stats, one-click enemy initiative, manual player initiative, rounds, turns, and reset
- Campaign JSON export/import, automatic local DM backup, restore, and new campaign rooms
- Installable PWA, responsive mobile navigation, keyboard focus states, and reduced-motion support

## Operational note

Rooms are held in server memory. Campaign state should be downloaded periodically from **Saves & Backups**. Free hosts may restart sleeping services; the local DM autosave can restore the latest browser-side copy after a restart.
