const DEADZONE = 0.14;
const SPRINT_THRESHOLD = 0.82;
const ORBIT_SENSITIVITY_X = 0.0062;
const ORBIT_SENSITIVITY_Y = 0.0048;

export class TouchControls {
  constructor({ joystickZone, joystickBase, joystickThumb, orbitZone, jumpButton }) {
    this.joystickZone = joystickZone;
    this.joystickBase = joystickBase;
    this.joystickThumb = joystickThumb;
    this.orbitZone = orbitZone;
    this.jumpButton = jumpButton;

    // Public movement state
    this.moveX = 0;
    this.moveY = 0;
    this.sprint = false;
    this._jumpQueued = false;
    this._orbitDeltaX = 0;
    this._orbitDeltaY = 0;

    // Pointer tracking IDs keep simultaneous multi-touch inputs isolated
    this._joystickPointerId = null;
    this._joystickOriginX = 0;
    this._joystickOriginY = 0;
    this._maxRadius = 46;

    this._orbitPointerId = null;
    this._lastOrbitX = 0;
    this._lastOrbitY = 0;

    this._jumpPointerId = null;

    // Keyboard fallback state (desktop testing)
    this._keys = new Set();

    this._bound = [];
    this._bindEvents();
  }

  _on(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    this._bound.push(() => target.removeEventListener(type, handler, options));
  }

  _bindEvents() {
    // 1. Virtual Joystick (bottom-left)
    this._on(this.joystickZone, 'pointerdown', (e) => {
      if (this._joystickPointerId !== null) return;
      e.preventDefault();
      this._joystickPointerId = e.pointerId;
      this.joystickZone.setPointerCapture(e.pointerId);

      const rect = this.joystickBase.getBoundingClientRect();
      this._joystickOriginX = rect.left + rect.width / 2;
      this._joystickOriginY = rect.top + rect.height / 2;
      this._maxRadius = Math.max(rect.width * 0.4, 34);

      this.joystickBase.classList.add('is-active');
      this.joystickThumb.classList.add('is-dragging');
      this._updateJoystickFromPointer(e.clientX, e.clientY);
    });

    this._on(this.joystickZone, 'pointermove', (e) => {
      if (e.pointerId !== this._joystickPointerId) return;
      e.preventDefault();
      this._updateJoystickFromPointer(e.clientX, e.clientY);
    });

    const releaseJoystick = (e) => {
      if (e.pointerId !== this._joystickPointerId) return;
      this._joystickPointerId = null;
      if (this.joystickZone.hasPointerCapture(e.pointerId)) {
        this.joystickZone.releasePointerCapture(e.pointerId);
      }
      this.moveX = 0;
      this.moveY = 0;
      this.sprint = false;
      this.joystickBase.classList.remove('is-active', 'is-sprinting');
      this.joystickThumb.classList.remove('is-dragging');
      this.joystickThumb.style.transform = 'translate3d(0px, 0px, 0px)';
    };
    this._on(this.joystickZone, 'pointerup', releaseJoystick);
    this._on(this.joystickZone, 'pointercancel', releaseJoystick);
    this._on(this.joystickZone, 'lostpointercapture', releaseJoystick);

    // 2. Camera Orbit Area (right side of screen)
    this._on(this.orbitZone, 'pointerdown', (e) => {
      if (this._orbitPointerId !== null) return;
      e.preventDefault();
      this._orbitPointerId = e.pointerId;
      this._lastOrbitX = e.clientX;
      this._lastOrbitY = e.clientY;
      this.orbitZone.setPointerCapture(e.pointerId);
    });

    this._on(this.orbitZone, 'pointermove', (e) => {
      if (e.pointerId !== this._orbitPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this._lastOrbitX;
      const dy = e.clientY - this._lastOrbitY;
      this._lastOrbitX = e.clientX;
      this._lastOrbitY = e.clientY;

      this._orbitDeltaX += dx * ORBIT_SENSITIVITY_X;
      this._orbitDeltaY += dy * ORBIT_SENSITIVITY_Y;
    });

    const releaseOrbit = (e) => {
      if (e.pointerId !== this._orbitPointerId) return;
      this._orbitPointerId = null;
      if (this.orbitZone.hasPointerCapture(e.pointerId)) {
        this.orbitZone.releasePointerCapture(e.pointerId);
      }
    };
    this._on(this.orbitZone, 'pointerup', releaseOrbit);
    this._on(this.orbitZone, 'pointercancel', releaseOrbit);
    this._on(this.orbitZone, 'lostpointercapture', releaseOrbit);

    // 3. Jump Button (bottom-right)
    this._on(this.jumpButton, 'pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this._jumpPointerId !== null) return;
      this._jumpPointerId = e.pointerId;
      this.jumpButton.setPointerCapture(e.pointerId);
      this.jumpButton.classList.add('is-pressed');
      this._jumpQueued = true;
    });

    const releaseJump = (e) => {
      if (e.pointerId !== this._jumpPointerId) return;
      this._jumpPointerId = null;
      if (this.jumpButton.hasPointerCapture(e.pointerId)) {
        this.jumpButton.releasePointerCapture(e.pointerId);
      }
      this.jumpButton.classList.remove('is-pressed');
    };
    this._on(this.jumpButton, 'pointerup', releaseJump);
    this._on(this.jumpButton, 'pointercancel', releaseJump);
    this._on(this.jumpButton, 'lostpointercapture', releaseJump);

    // Prevent iOS context menu / long-press callout on touch controls
    this._on(document, 'contextmenu', (e) => e.preventDefault());

    // Keyboard fallback for desktop browsers
    this._on(window, 'keydown', (e) => {
      if (e.code === 'Space' && !e.repeat) {
        this._jumpQueued = true;
        this.jumpButton.classList.add('is-pressed');
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      this._keys.add(e.code);
    });

    this._on(window, 'keyup', (e) => {
      if (e.code === 'Space') {
        this.jumpButton.classList.remove('is-pressed');
      }
      this._keys.delete(e.code);
    });

    this._on(window, 'blur', () => {
      this._keys.clear();
      this._joystickPointerId = null;
      this._orbitPointerId = null;
      this._jumpPointerId = null;
      this.moveX = 0;
      this.moveY = 0;
      this.sprint = false;
      this.joystickBase.classList.remove('is-active', 'is-sprinting');
      this.joystickThumb.classList.remove('is-dragging');
      this.joystickThumb.style.transform = 'translate3d(0px, 0px, 0px)';
      this.jumpButton.classList.remove('is-pressed');
    });
  }

  _updateJoystickFromPointer(clientX, clientY) {
    const rawDx = clientX - this._joystickOriginX;
    const rawDy = clientY - this._joystickOriginY;
    const dist = Math.hypot(rawDx, rawDy);
    const clampedDist = Math.min(dist, this._maxRadius);

    const nx = dist > 0.001 ? rawDx / dist : 0;
    const ny = dist > 0.001 ? rawDy / dist : 0;

    // Move visual thumb smoothly inside base ring
    const thumbX = nx * clampedDist;
    const thumbY = ny * clampedDist;
    this.joystickThumb.style.transform = `translate3d(${thumbX.toFixed(1)}px, ${thumbY.toFixed(1)}px, 0px)`;

    // Apply deadzone and rescale remaining travel smoothly from 0..1
    const rawMag = clampedDist / this._maxRadius;
    if (rawMag < DEADZONE) {
      this.moveX = 0;
      this.moveY = 0;
      this.sprint = false;
      this.joystickBase.classList.remove('is-sprinting');
      return;
    }

    const rescaled = (rawMag - DEADZONE) / (1 - DEADZONE);
    this.moveX = nx * rescaled;
    this.moveY = -ny * rescaled; // Pushing up yields positive forward movement
    this.sprint = rawMag >= SPRINT_THRESHOLD;
    this.joystickBase.classList.toggle('is-sprinting', this.sprint);
  }

  /** Returns merged touch + keyboard input snapshot and consumes frame deltas. */
  consumeFrameInput() {
    let moveX = this.moveX;
    let moveY = this.moveY;
    let sprint = this.sprint;

    if (this._joystickPointerId === null && this._keys.size > 0) {
      let kx = 0;
      let ky = 0;
      if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) kx -= 1;
      if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) kx += 1;
      if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) ky += 1;
      if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) ky -= 1;
      const len = Math.hypot(kx, ky);
      if (len > 0) {
        moveX = kx / len;
        moveY = ky / len;
        sprint = this._keys.has('ShiftLeft') || this._keys.has('ShiftRight');
      }
    }

    const input = {
      moveX,
      moveY,
      sprint,
      jumpPressed: this._jumpQueued,
      orbitDeltaX: this._orbitDeltaX,
      orbitDeltaY: this._orbitDeltaY,
    };

    this._jumpQueued = false;
    this._orbitDeltaX = 0;
    this._orbitDeltaY = 0;

    return input;
  }

  dispose() {
    for (const unbind of this._bound) unbind();
    this._bound.length = 0;
  }
}
