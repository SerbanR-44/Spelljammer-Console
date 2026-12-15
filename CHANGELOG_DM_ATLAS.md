# DM Universe Map & Command Room status update

- Top Command Room status: Hull Integrity and Shields now appear in a single card, stacked vertically with independent percentages and gauges; Armor Class, Helm and Firing Side remain separate cards.
- DM Workshop: choose 0, 1, 2, 3, or 4 planets for newly created systems. Zero-planet systems may still have custom locations and encounters, and are placed using the existing no-overlap algorithm.
- DM Workshop: choose the central object type (Star or Black hole) for each new system.
- DM map: select any system and use **Implode star into black hole** to convert its star, or **Restore star** to reverse it. This is a visual/system-type change; existing planets and discoveries are retained.
- Server: shared atlas updates accept 0–4 planets per system. No-planets black holes and conversions synchronize through the existing room state and save/export.
- Existing randomly generated systems continue to have 1–4 planets, and The Maw remains at the center of the universe.
- The top ship status bar remains hidden while the DM is viewing the atlas, as in the previous request; it is shown elsewhere.

## Deployment

Extract the ZIP and replace the corresponding application contents in your GitHub repository, then redeploy through Render. Back up your existing deployment and saves first. The supplied base is the attached `__Spelljammer Console Multiplayer Release (.zip)__.zip.txt` (v6.15.0 atlas integration); any later custom changes not present in that file cannot be assumed to be included.

## Verification

`npm test`: 82 passing tests, including new tests for zero-planet black holes, player synchronization, and the Workshop/status markup. All three JavaScript files passed `node --check`. Live browser and multiplayer-screen tests were not run.
