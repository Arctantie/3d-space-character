import * as THREE from 'three';

const MIN_PITCH = 0.1;   // ~6 deg above horizontal (never clips under floor)
const MAX_PITCH = 1.12;  // ~64 deg elevated view
const PITCH_DEFAULT = 0.36;

export class FollowCamera {
  constructor(camera, targetPosition) {
    this.camera = camera;

    this.yaw = 0;               // 0 puts camera at +Z looking toward -Z
    this.pitch = PITCH_DEFAULT;
    this.distance = 6.2;
    this.targetHeight = 1.35;
    this.followSmoothness = 10;

    this.currentTarget = new THREE.Vector3(
      targetPosition.x,
      targetPosition.y + this.targetHeight,
      targetPosition.z
    );
    this._desiredTarget = new THREE.Vector3();
    this._desiredPos = new THREE.Vector3();

    this._applyImmediate();
  }

  orbit(deltaYaw, deltaPitch) {
    this.yaw -= deltaYaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + deltaPitch, MIN_PITCH, MAX_PITCH);
  }

  /** Horizontal forward vector pointing away from the camera into the scene. */
  getForwardVector(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  /** Horizontal right vector perpendicular to camera forward. */
  getRightVector(out = new THREE.Vector3()) {
    return out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  _computeOffset(out) {
    const horiz = Math.cos(this.pitch) * this.distance;
    out.set(
      Math.sin(this.yaw) * horiz,
      Math.sin(this.pitch) * this.distance,
      Math.cos(this.yaw) * horiz
    );
    return out;
  }

  _applyImmediate() {
    this._computeOffset(this._desiredPos);
    this.camera.position.copy(this.currentTarget).add(this._desiredPos);
    this.camera.lookAt(this.currentTarget);
  }

  update(targetPosition, dt) {
    this._desiredTarget.set(
      targetPosition.x,
      targetPosition.y + this.targetHeight,
      targetPosition.z
    );

    // Frame-rate independent exponential smoothing
    const alpha = 1 - Math.exp(-this.followSmoothness * dt);
    this.currentTarget.lerp(this._desiredTarget, alpha);

    this._computeOffset(this._desiredPos);
    this._desiredPos.add(this.currentTarget);

    // Keep camera safely above floor height even when descending below ground reference
    if (this._desiredPos.y < 0.4) {
      this._desiredPos.y = 0.4;
    }

    this.camera.position.copy(this._desiredPos);
    this.camera.lookAt(this.currentTarget);
  }
}
