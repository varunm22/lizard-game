# Godot demo: island shore and swim

A standalone Godot 4.8 demo of the lizard game's island stage shore (the beach, the lava ends, the two
rock piles and the sea), to compare how a spring-suspended rigid-body iguana feels against the real
Three.js + Rapier game. It does not touch the game's code.

- World: `assets/terrain.bin`, `rocks.bin`, `algae.bin` are exported from the running game
  (`tools-src/extract.cjs` reads the scene through a temporary `window.__scene`, `tools-src/pack.py`
  packs it). Same ground heights and colours (3.1 cm grid), exact rock hulls, algae spots, sea height.
- Iguana: `scripts/lizard.gd`. A RigidBody3D with a level capsule (yaw only), held up by spring-damper
  rays under the hips, belly and shoulders, driven by acceleration-limited forces to the game's speeds,
  scrambling onto tops up to 7.5 cm ahead, buoyant with water drag when swimming (sinks slowly,
  Space rises). The drawn model leans with the ground. Units are decimetres (`World.S = 10`).
- Controls as in the game: W/S, A/D turn, Shift run, Space jump/rise, Q/E or drag orbit, wheel zoom, R restart.

Run: `godot --path .`. Probes: `tests/run.sh walk|sea|pile|swimout|rough|rough_walk|jump` (headless,
prints positions and jitter stats), `tests/run.sh shot` or `FPS=15 tests/run.sh swimout shoot=4.3,5.0` for screenshots.
Export: `godot --headless --export-release Web build/web/index.html` (needs the 4.8 web templates).
