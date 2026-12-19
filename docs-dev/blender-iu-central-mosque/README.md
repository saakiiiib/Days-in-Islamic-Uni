# IU Central Mosque — Blender model v2 (Muse VM, 2026-12-19)

Revised from Boss's 3 reference photos (aerial front, ground front with wide
stairs, side from lawn). Quality over speed, less cartoon: 4 render rounds
compared front/aerial/side against the photos. Not photoreal.

## What changed vs v1 (backed up as *_v1.*)
- Small domes: inner pair DARK grey-green, outer pair light grey (v1 tan/gold gone)
- Front reads 4 towers (2 tall outer corners + 2 smaller inner flanking centre);
  rear gold towers removed
- Central dome slightly pointed/onion lathe profile, tall drum with 20-arch
  band, set back; small shallow white dome centred in front of it
- Stairs 27 m wide, 15 shallow marble steps with dark edge strips, two railing
  lines, dark side wall right, plaza at bottom
- Entrance arch smaller (5.5 x 8.55 m), sharply pointed, dark interior + grille
- Wing pattern per side: upper 2 pointed arches, lower 3 tall narrow arches
  with 3 horizontal floor bands; outer towers stacked front windows
- Side elevation: 5 repeated tall arch bays per long side
- Materials: blue-white plaster with noise colour variation/streaks, blue-grey
  trim, dark glass, weathered grey-brown flat roof, marble/plaza variation,
  dome tile-grid bump hint
- Environment (render-only, excluded from GLB): muted Filmic grade, Nishita
  sky + aligned sun, patchy lawn with dirt edges/patches, slab-jointed plaza,
  irregular dark trees spaced clear of plaza/paths, background tree line

Principles adapted manually from EL4CTEO/blender-skills (MIT) lighting-lookdev,
environment-kits and asset-qa skills (aligned sun/sky, 50 mm neutral lenses,
tree spacing, thumbnail+detail checks, bbox/tri/GLB QA). Its scripts were NOT
run/installed: requires Blender 5.2+, this VM has 4.2.3.

## Files
- build_mosque.py (= build_mosque_v2.py) — headless build
- parts.json / RULES.md — dimensions, estimates stated
- iu_central_mosque_preview.png / _front.png / _side.png / _aerial.png
- iu_central_mosque.blend — full scene incl. environment
- iu_central_mosque_game.glb — mosque+stairs only, environment excluded

## Dimensions / placement
- BBox incl. stairs/finials approx 56.9 wide x 47.4 deep x 26.3 high;
  main roof 12.5, central block 13.6, dome apex ~24.6 + finial.
- Verified inputs: OSM way/1317423259 bbox 56.2 x 69.2 m, centroid
  23.722732, 89.149358; 4 storeys; Open Buildings median 13.0 / max 25.5 m.
- Model depth shorter than OSM bbox (courtyard/attached parts not modelled).
- Origin base centre, ground z=0, entrance faces -Y; rotate to real stair
  side at centroid — entrance orientation vs map NOT verified.
- Procedural noise colour mixes are render materials; GLB carries base
  colours/materials (check in engine), no external textures.

## Known gaps
- Interior not modelled; rear elevation simplified; dome tile is bump hint.
- Trees/environment are preview dressing only.
