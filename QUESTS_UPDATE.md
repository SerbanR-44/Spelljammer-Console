# Quest Journal integration

- New **Quests** station for DM and crew, grouped by actual atlas system and habitable planet.
- The quest bank contains 720 provisional themed concepts, 15 per one of the 48 default atlas slots. A system receives its 15 quests only when its atlas data contains at least one `hab: true` planet. All start hidden.
- Five orbit quests per eligible system; eight planet quests and two linked planet/orbit quests assigned across habitable planets. The quest themes are provisional and may need manual story adaptation to the actual worlds.
- DM can reveal/hide individual quests, set Available/Active/Completed, and create/edit/delete custom quests with system, planet or orbit, description and reward.
- Non-DM network state excludes unrevealed quests. Player visibility also requires the system and assigned planet to be revealed in the atlas.
- Quests are included in campaign save, restore, DM autosave and New Encounter preservation.
- No other station or atlas rendering was intentionally changed.

Run `npm test` to verify existing and new server tests. On Render, deploy the entire updated project and refresh the browser/PWA.
