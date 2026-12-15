# Spelljammer Console – Celestial Atlas Update

Based on the attached **DM Map & Persistent View** release. Includes all server, multiplayer console, original DM map, read-only player display, and test files.

## Map changes

- Systems are mixed: normal stars, black holes, and starless/planetless nebulas.
- Some stars have extra suns, some systems show an asteroid belt, and certain planets have moons.
- Supermassive central black hole (The Maw) remains unchanged.
- Previous DM/Player visibility, world exploration, ship travel, fuel/speed synchronization, and encounter removal on exit remain.

## DM Workshop

- Create systems with 0–4 planets, including nebula-only systems and black holes.
- Choose a starting count of extra suns and moon counts, or add/remove named moons to any planet later.
- Search and edit *all* systems, including original map systems.
- Convert any system to a black hole or to an empty nebula (the latter asks for confirmation and permanently removes planets and moons).
- Add or remove extra suns; enable/disable asteroid belts; add/remove planets; individually reveal moons to the read-only player map.

## Multiplayer behavior

DM edits are published to the shared room atlas and are included in the existing campaign export/save flow. Old uncustomized system maps receive the new celestial variation on first DM load; named custom worlds are preserved. A nebula conversion on old/default systems clears its old planets by design. New atlas snapshots preserve all new celestial properties.

## Running

Run `npm start`, open the local server URL, and create/join a DM command room. Open **DM Universe Map → DM Workshop**. The player display is launched from **Open Read-Only Player Map on Another Screen**. Run `npm test` for the automated tests.
