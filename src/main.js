import './style.css';
import { SceneManager } from './scene/SceneManager.js';
import { CharacterController } from './character/CharacterController.js';
import { FollowCamera } from './camera/FollowCamera.js';
import { TouchControls } from './controls/TouchControls.js';

const canvas = document.getElementById('scene-canvas');
const stateBadge = document.getElementById('state-badge');
const stateLabel = document.getElementById('state-label');
const speedLabel = document.getElementById('speed-label');

const sceneManager = new SceneManager(canvas);
const character = new CharacterController(
  sceneManager.scene,
  sceneManager.colliders,
  sceneManager.arenaBounds
);
const followCamera = new FollowCamera(sceneManager.camera, character.position);
const controls = new TouchControls({
  joystickZone: document.getElementById('joystick-zone'),
  joystickBase: document.getElementById('joystick-base'),
  joystickThumb: document.getElementById('joystick-thumb'),
  orbitZone: document.getElementById('orbit-zone'),
  jumpButton: document.getElementById('jump-button'),
});

// Handle viewport resize, mobile browser bar collapse, and orientation changes
function handleResize() {
  const vv = window.visualViewport;
  const width = vv ? vv.width : window.innerWidth;
  const height = vv ? vv.height : window.innerHeight;
  sceneManager.resize(width, height);
}

window.addEventListener('resize', handleResize);
window.addEventListener('orientationchange', () => {
  setTimeout(handleResize, 120);
});
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', handleResize);
}
handleResize();

// Animation loop with clamped delta time for tab-switching stability
let lastTime = performance.now();
let lastHudUpdate = 0;

function animate(now) {
  requestAnimationFrame(animate);

  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  const input = controls.consumeFrameInput();
  if (input.orbitDeltaX !== 0 || input.orbitDeltaY !== 0) {
    followCamera.orbit(input.orbitDeltaX, input.orbitDeltaY);
  }

  character.update(input, followCamera, dt);
  followCamera.update(character.position, dt);
  sceneManager.updateShadowTarget(character.position.x, character.position.z);
  sceneManager.render();

  // Throttle DOM HUD updates (~12 Hz) to keep mobile frame times clean
  if (now - lastHudUpdate > 80) {
    lastHudUpdate = now;
    if (stateBadge.dataset.state !== character.state) {
      stateBadge.dataset.state = character.state;
      stateLabel.textContent = character.state;
    }
    speedLabel.textContent = `${character.horizontalSpeed.toFixed(1)} m/s`;
  }
}

requestAnimationFrame(animate);
