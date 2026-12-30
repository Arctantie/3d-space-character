# 3D Space Character Sandbox

A lean, modular, mobile-first 3D third-person character movement sandbox built with **Vite** and **Three.js**.

## Structure

- `src/main.js` — Entry point, animation loop, viewport resize/orientation handling, and throttled HUD updates.
- `src/scene/SceneManager.js` — `WebGLRenderer` (DPR capped at 2, `ACESFilmicToneMapping`, soft texel-snapped shadows), sky dome shader, lighting, 1m gridded floor plane, and box/ramp test arena.
- `src/character/CharacterController.js` — Articulated character placeholder with procedural idle/walk/run/air animations, smooth turning, acceleration/deceleration, gravity, jumping (with coyote time + jump buffering), and simple AABB + ramp collision.
- `src/controls/TouchControls.js` — Multi-touch Pointer Events input handler with pointer capture (virtual joystick with deadzone & sprint ring, camera orbit area, and jump button), plus desktop keyboard fallback.
- `src/camera/FollowCamera.js` — Smooth third-person follow camera with clamped pitch and camera-relative movement basis vectors.
- `src/style.css` — Full-screen locked viewport (`100dvw` / `100dvh`), safe-area inset support, and translucent glassmorphic touch controls.
- `server.js` — Minimal zero-dependency static server for Cloud Run.

## Controls

- **Mobile / Touch**: Left thumb virtual joystick (push outer edge to sprint), right-side drag to orbit camera, bottom-right button to jump (all usable simultaneously).
- **Desktop**: `WASD` / Arrow keys to move, `Shift` to sprint, `Space` to jump, drag right area to orbit camera.

## Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
npm start
```