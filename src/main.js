import './style.css';
import { SceneManager } from './scene/SceneManager.js';
import { CharacterController } from './character/CharacterController.js';
import { ActionEffects } from './character/ActionEffects.js';
import { FollowCamera } from './camera/FollowCamera.js';
import { TouchControls } from './controls/TouchControls.js';
import { ActionWheel } from './controls/ActionWheel.js';

const canvas = document.getElementById('scene-canvas');
const appEl = document.getElementById('app');
const stateBadge = document.getElementById('state-badge');
const stateLabel = document.getElementById('state-label');
const speedLabel = document.getElementById('speed-label');

const sceneManager = new SceneManager(canvas);
const character = new CharacterController(
  sceneManager.scene,
  sceneManager.colliders,
  sceneManager.arenaBounds
);
const actionEffects = new ActionEffects(
  sceneManager.scene,
  character,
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

const ACTION_ICONS = {
  spill_milk: `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 3.5h6l1.5 3.5v12.5a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V7L9 3.5z" fill="#f7fafc" stroke="#2f5f94" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M7.5 7h9M8 11.5h8v4.2H8z" fill="#5aa0e6" stroke="#2f5f94" stroke-width="1.2"/>
    <circle cx="19" cy="18.2" r="1.4" fill="#ffffff"/>
    <circle cx="20.4" cy="15.2" r="1" fill="#ffffff"/>
  </svg>`,
  cry: `<svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="8.5" fill="rgba(160, 214, 255, 0.2)" stroke="currentColor" stroke-width="1.8"/>
    <path d="M8.5 10.2h2.2M13.3 10.2h2.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M9 15.8c.9-1.2 2-1.8 3-1.8s2.1.6 3 1.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M8.2 12.2c-.9 1.6-1.3 2.7-1.3 3.4a1.3 1.3 0 0 0 2.6 0c0-.7-.4-1.8-1.3-3.4zM15.8 12.2c-.9 1.6-1.3 2.7-1.3 3.4a1.3 1.3 0 0 0 2.6 0c0-.7-.4-1.8-1.3-3.4z" fill="#59c8ff"/>
  </svg>`,
  handgun: `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3.5 8h16.2a1 1 0 0 1 1 1v2.6a1 1 0 0 1-1 1H12l-1.5 2.4h-2l.6-2.4H6.5L5.2 18.8H2.8L4 12.5H3.5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" fill="currentColor" stroke="rgba(12,20,30,0.65)" stroke-width="0.9" stroke-linejoin="round"/>
    <rect x="17.2" y="6.8" width="2" height="1.4" rx="0.4" fill="#ff9c54"/>
    <circle cx="9.2" cy="13.6" r="1.1" fill="rgba(12,20,30,0.45)"/>
  </svg>`,
};

const actionWheel = new ActionWheel({
  overlayParent: appEl,
  triggerButton: document.getElementById('actions-button'),
  fireButton: document.getElementById('fire-button'),
  actions: [
    {
      id: 'spill_milk',
      label: 'Spill Milk',
      icon: ACTION_ICONS.spill_milk,
      onTrigger: () => actionEffects.triggerSpillMilk(),
    },
    {
      id: 'cry',
      label: 'Cry',
      icon: ACTION_ICONS.cry,
      onTrigger: () => actionEffects.triggerCry(),
    },
    {
      id: 'handgun',
      label: 'Handgun',
      icon: ACTION_ICONS.handgun,
      onTrigger: () => actionEffects.toggleHandgun(),
    },
  ],
  onFire: () => actionEffects.fireHandgun(followCamera),
});

actionEffects.onHandgunChange = (equipped) => {
  actionWheel.setActionActive('handgun', equipped);
  actionWheel.setFireVisible(equipped);
};

// Desktop keyboard shortcut to fire when handgun is equipped
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyF' && !e.repeat && actionEffects.handgunEquipped) {
    actionEffects.fireHandgun(followCamera);
  }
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
  actionEffects.update(dt);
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
