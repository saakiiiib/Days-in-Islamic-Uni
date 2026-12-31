# Hero movement changes
- Idle, Walk, Run, Jump (new) and Land (new) are built from CMU motion capture (takes 08_01, 09_01, 16_01, 16_05).
  Data from mocap.cs.cmu.edu; the database was created with funding from NSF EIA-0196217.
- src/player/hujurHeroRig.js: new clips, playback matched to ground speed, walk/run foot sync.
- src/player/character.js: slight banking into turns.
- src/config.js: walk 2.8 -> 1.9, sprint 7.0 -> 5.0, acceleration 20 -> 12, deceleration 14 -> 12, turn 24 -> 18.
- tests: player.test.js and hujurHero.test.js updated for the new speeds.
- Hammer, breaker, spray and seated clips are unchanged.
- tools/: the scripts used to build the clips (paths are relative to the original work folder).
