# Khamsin

A browser flight simulation: a dragonfly-winged aircraft over a desert citadel. three.js + Vite, WebGL 2.

## Run

    npm install
    npm run dev        # or: npx vite
    npx vite build     # static bundle in dist/

Controls: W/S pitch, A/D roll, Q/E yaw, Space / Ctrl lift, Shift boost, C view, R respawn, H hints.

## Layout

- `src/` – app: `main.js` (loop, input, cameras), `world.js` (terrain, citadel, sky, shadows, shaders),
  `aircraft.js` (cockpit, airframe, wings), `flight.js`, `instruments.js`, `post.js`, `audio.js`.
- `public/tex/` – CC0 scanned materials from ambientCG.
- `public/data/` – generated terrain and citadel (built by `pipeline/`).
- `pipeline/` – offline build, Python:
  - `terrain.py` – uplift + droplet erosion + dunes, baked sun shadow and sky occlusion (needs numpy, numba, pillow).
  - `citadel_gen.py` – citadel geometry generator.
  - `citadel_bake.py` – builds the mesh in Blender (`pip install bpy`), path-traces sky light and sun bounce per vertex.
    Run from `pipeline/`: `python3 terrain.py && python3 citadel_bake.py -- 256 && python3 pack.py`
    (`terrain.py` writes `build/terrain_h.npy`, which the bake reads; create `build/` first).
- `tools/` – headless frame capture and a scripted run (Playwright).
