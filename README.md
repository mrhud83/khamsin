# Khamsin

A browser dogfight: a dragonfly-winged aircraft over a desert citadel, fighting waves of raider ornithopters. three.js + Vite, WebGL 2.

## Run

    npm install
    npm run dev        # or: npx vite
    npx vite build     # static bundle in dist/

Controls: W/S pitch, A/D roll, Q/E yaw, Space / X climb, descend, Shift dash, click or J machine gun (hold), right-click or K cannon,
mouse look, C camera, G options (top-right icon), T stabiliser. Touch: left stick, Guns / Cannon buttons bottom right.

## Layout

- `src/` – app: `main.js` (loop, input, cameras), `world.js` (terrain, citadel, sky, shadows, shaders),
  `aircraft.js` (cockpit, airframe, wings), `flight.js`, `instruments.js`, `post.js`, `audio.js`.
  Combat: `combat.js` (guns, cannon, rounds, damage, waves, hull, warning lamp, HUD overlay),
  `enemies.js` (instanced raider model and swarm AI: pursuit, break-away, bursts, burning fall, torn wings),
  `fx.js` (CPU-simulated particles drawn as sorted lit smoke + flames and additive tracers/sparks/flashes, debris, wreck fires).
- `public/tex/` – CC0 scanned materials from ambientCG.
- `public/data/` – generated terrain and citadel (built by `pipeline/`).
- `pipeline/` – offline build, Python:
  - `terrain.py` – uplift + droplet erosion + dunes, baked sun shadow and sky occlusion (needs numpy, numba, pillow).
  - `citadel_gen.py` – citadel geometry generator.
  - `citadel_bake.py` – builds the mesh in Blender (`pip install bpy`), path-traces sky light and sun bounce per vertex.
    Run from `pipeline/`: `python3 terrain.py && python3 citadel_bake.py -- 256 && python3 pack.py`
    (`terrain.py` writes `build/terrain_h.npy`, which the bake reads; create `build/` first).
- `tools/` – headless frame capture and scripted runs (Playwright). `combat.cjs` runs a page script that can
  spawn raiders and step the fight (`__combat`, `__sim`, `__step`, `__shot`) before saving frames.
