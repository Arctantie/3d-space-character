import * as THREE from 'three';

const WALK_SPEED = 4.4;
const RUN_SPEED = 7.6;
const GROUND_ACCEL = 22;
const GROUND_DECEL = 18;
const AIR_ACCEL = 10;
const TURN_SPEED = 11;
const GRAVITY = 24;
const JUMP_VELOCITY = 9.4;

const BODY_RADIUS = 0.34;
const BODY_HEIGHT = 1.75;
const STEP_TOLERANCE = 0.38;
const COYOTE_TIME = 0.1;
const JUMP_BUFFER_TIME = 0.12;

export class CharacterController {
  constructor(scene, colliders, arenaBounds = 38.5) {
    this.colliders = colliders;
    this.arenaBounds = arenaBounds;

    this.position = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.yaw = 0; // 0 faces -Z

    this.grounded = true;
    this.coyoteTimer = COYOTE_TIME;
    this.jumpBufferTimer = 0;

    this.animTime = 0;
    this.landSquash = 0;
    this.state = 'Idle';
    this.horizontalSpeed = 0;

    this._moveDir = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();

    this.root = this._buildCharacterMesh();
    scene.add(this.root);
  }

  _buildCharacterMesh() {
    const root = new THREE.Group();
    this.bodyPivot = new THREE.Group();
    root.add(this.bodyPivot);

    const suitMat = new THREE.MeshStandardMaterial({
      color: '#f2f5f8',
      roughness: 0.48,
      metalness: 0.08,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#2f6aa3',
      roughness: 0.45,
      metalness: 0.18,
    });
    const jointMat = new THREE.MeshStandardMaterial({
      color: '#344150',
      roughness: 0.65,
      metalness: 0.25,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: '#1b2938',
      roughness: 0.14,
      metalness: 0.85,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: '#e87d4b',
      roughness: 0.45,
      metalness: 0.1,
    });

    // Torso (capsule centered around y = 1.05m)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.44, 6, 14), suitMat);
    torso.position.y = 1.08;
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.bodyPivot.add(torso);

    // Subtle chest band for clear front-vs-back readability
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.21, 0.11, 14), trimMat);
    belt.position.y = 0.84;
    belt.castShadow = true;
    this.bodyPivot.add(belt);

    // Compact backpack pod on +Z (rear) so facing direction reads effortlessly
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.14), accentMat);
    pack.position.set(0, 1.12, 0.21);
    pack.castShadow = true;
    this.bodyPivot.add(pack);

    // Head sphere + visor facing -Z
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.56, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 14), suitMat);
    head.castShadow = true;
    head.receiveShadow = true;
    this.headGroup.add(head);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.08), visorMat);
    visor.position.set(0, 0.01, -0.155);
    this.headGroup.add(visor);
    this.bodyPivot.add(this.headGroup);

    // Limbs pivoted at shoulders & hips
    const armGeo = new THREE.CapsuleGeometry(0.068, 0.36, 4, 10);
    const legGeo = new THREE.CapsuleGeometry(0.082, 0.46, 4, 10);

    const makeArm = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.295, 1.29, 0);
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.078, 10, 8), jointMat);
      const mesh = new THREE.Mesh(armGeo, trimMat);
      mesh.position.y = -0.22;
      mesh.castShadow = true;
      pivot.add(shoulder, mesh);
      this.bodyPivot.add(pivot);
      return pivot;
    };

    const makeLeg = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.125, 0.72, 0);
      const mesh = new THREE.Mesh(legGeo, jointMat);
      mesh.position.y = -0.34;
      mesh.castShadow = true;
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.24), accentMat);
      boot.position.set(0, -0.66, -0.04);
      boot.castShadow = true;
      pivot.add(mesh, boot);
      this.bodyPivot.add(pivot);
      return pivot;
    };

    this.leftArm = makeArm(-1);
    this.rightArm = makeArm(1);
    this.leftLeg = makeLeg(-1);
    this.rightLeg = makeLeg(1);

    return root;
  }

  _rampSurfaceY(ramp, x, z) {
    let t;
    if (ramp.axis === 'z') {
      const span = ramp.maxZ - ramp.minZ;
      t = ramp.dir === 1 ? (z - ramp.minZ) / span : (ramp.maxZ - z) / span;
    } else {
      const span = ramp.maxX - ramp.minX;
      t = ramp.dir === 1 ? (x - ramp.minX) / span : (ramp.maxX - x) / span;
    }
    const clamped = THREE.MathUtils.clamp(t, 0, 1);
    return ramp.minY + (ramp.maxY - ramp.minY) * clamped;
  }

  _resolveHorizontalCollisions(prevY) {
    const r = BODY_RADIUS;
    const p = this.position;

    for (let i = 0; i < this.colliders.length; i += 1) {
      const c = this.colliders[i];

      const overlapX = p.x + r > c.minX && p.x - r < c.maxX;
      const overlapZ = p.z + r > c.minZ && p.z - r < c.maxZ;
      if (!overlapX || !overlapZ) continue;

      // Ignore obstacles we are cleanly above or below
      if (p.y + BODY_HEIGHT <= c.minY + 0.02) continue;

      const surfaceY = c.type === 'ramp' ? this._rampSurfaceY(c, p.x, p.z) : c.maxY;

      // Allow stepping cleanly up onto ramps or low ledges
      if (prevY >= surfaceY - STEP_TOLERANCE) continue;

      // Push out along the shallowest horizontal penetration axis (AABB slide)
      const pushLeft = (p.x + r) - c.minX;
      const pushRight = c.maxX - (p.x - r);
      const pushBack = (p.z + r) - c.minZ;
      const pushFront = c.maxZ - (p.z - r);

      const minPush = Math.min(pushLeft, pushRight, pushBack, pushFront);
      if (minPush === pushLeft) {
        p.x = c.minX - r;
        if (this.velocity.x > 0) this.velocity.x = 0;
      } else if (minPush === pushRight) {
        p.x = c.maxX + r;
        if (this.velocity.x < 0) this.velocity.x = 0;
      } else if (minPush === pushBack) {
        p.z = c.minZ - r;
        if (this.velocity.z > 0) this.velocity.z = 0;
      } else {
        p.z = c.maxZ + r;
        if (this.velocity.z < 0) this.velocity.z = 0;
      }
    }

    // Clamp to arena perimeter
    p.x = THREE.MathUtils.clamp(p.x, -this.arenaBounds, this.arenaBounds);
    p.z = THREE.MathUtils.clamp(p.z, -this.arenaBounds, this.arenaBounds);
  }

  _findGroundY(prevY) {
    let highest = 0;
    const r = BODY_RADIUS * 0.85;
    const px = this.position.x;
    const pz = this.position.z;

    for (let i = 0; i < this.colliders.length; i += 1) {
      const c = this.colliders[i];
      if (px + r <= c.minX || px - r >= c.maxX) continue;
      if (pz + r <= c.minZ || pz - r >= c.maxZ) continue;

      const surfaceY = c.type === 'ramp' ? this._rampSurfaceY(c, px, pz) : c.maxY;
      // Only snap to surfaces below or within step-up tolerance of previous feet height
      if (surfaceY <= prevY + STEP_TOLERANCE && surfaceY > highest) {
        highest = surfaceY;
      }
    }
    return highest;
  }

  _findCeilingY() {
    let lowest = Infinity;
    const r = BODY_RADIUS * 0.8;
    const px = this.position.x;
    const pz = this.position.z;
    const headY = this.position.y + BODY_HEIGHT;

    for (let i = 0; i < this.colliders.length; i += 1) {
      const c = this.colliders[i];
      if (c.type !== 'box') continue;
      if (px + r <= c.minX || px - r >= c.maxX) continue;
      if (pz + r <= c.minZ || pz - r >= c.maxZ) continue;
      if (c.minY >= this.position.y + 0.5 && c.minY <= headY && c.minY < lowest) {
        lowest = c.minY;
      }
    }
    return lowest;
  }

  update(input, followCamera, dt) {
    // 1. Camera-relative desired movement vector
    followCamera.getForwardVector(this._forward);
    followCamera.getRightVector(this._right);

    this._moveDir
      .set(0, 0, 0)
      .addScaledVector(this._forward, input.moveY)
      .addScaledVector(this._right, input.moveX);

    const inputMag = Math.min(this._moveDir.length(), 1);
    if (inputMag > 0.001) {
      this._moveDir.normalize();
    }

    const maxSpeed = input.sprint ? RUN_SPEED : WALK_SPEED;
    const targetVx = this._moveDir.x * maxSpeed * inputMag;
    const targetVz = this._moveDir.z * maxSpeed * inputMag;

    // 2. Smooth acceleration / deceleration
    const rate = this.grounded
      ? (inputMag > 0.01 ? GROUND_ACCEL : GROUND_DECEL)
      : AIR_ACCEL;
    const accelAlpha = 1 - Math.exp(-rate * dt);

    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, targetVx, accelAlpha);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, targetVz, accelAlpha);

    // 3. Smooth rotation toward movement direction (character local -Z is forward)
    if (inputMag > 0.04) {
      const targetYaw = Math.atan2(-this._moveDir.x, -this._moveDir.z);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const turnAlpha = 1 - Math.exp(-TURN_SPEED * dt);
      this.yaw += diff * turnAlpha;
    }

    // 4. Jump buffering + coyote time for responsive touch jumping
    if (input.jumpPressed) {
      this.jumpBufferTimer = JUMP_BUFFER_TIME;
    } else {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }

    if (this.grounded) {
      this.coyoteTimer = COYOTE_TIME;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.velocity.y = JUMP_VELOCITY;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.landSquash = -0.12; // subtle launch stretch
    }

    // 5. Integrate horizontal position & resolve AABB collisions
    const prevY = this.position.y;
    const wasGrounded = this.grounded;

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this._resolveHorizontalCollisions(prevY);

    // 6. Integrate vertical motion & check ground / ceiling
    this.velocity.y -= GRAVITY * dt;
    this.position.y += this.velocity.y * dt;

    if (this.velocity.y > 0) {
      const ceilingY = this._findCeilingY();
      if (ceilingY !== Infinity) {
        this.position.y = ceilingY - BODY_HEIGHT;
        this.velocity.y = 0;
      }
    }

    const groundY = this._findGroundY(prevY);
    const snapMargin = wasGrounded ? 0.14 : 0.0;
    if (this.position.y <= groundY + snapMargin && this.velocity.y <= 0) {
      if (!wasGrounded && this.velocity.y < -3.5) {
        this.landSquash = Math.min(0.22, Math.abs(this.velocity.y) * 0.015);
      }
      this.position.y = groundY;
      this.velocity.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // Update transform & animation
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yaw;

    this.horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (!this.grounded) {
      this.state = this.velocity.y > 0 ? 'Jump' : 'Fall';
    } else if (this.horizontalSpeed < 0.25) {
      this.state = 'Idle';
    } else if (this.horizontalSpeed > WALK_SPEED + 0.9) {
      this.state = 'Run';
    } else {
      this.state = 'Walk';
    }

    this._animate(dt);
  }

  _animate(dt) {
    const speedRatio = Math.min(this.horizontalSpeed / RUN_SPEED, 1);
    const lerpRate = 1 - Math.exp(-12 * dt);

    // Decay landing squash & stretch
    this.landSquash = THREE.MathUtils.lerp(this.landSquash, 0, 1 - Math.exp(-14 * dt));
    const scaleY = 1 - this.landSquash;
    const scaleXZ = 1 + this.landSquash * 0.5;
    this.bodyPivot.scale.set(scaleXZ, scaleY, scaleXZ);

    if (!this.grounded) {
      // Airborne pose: slight upward tuck when rising, ready spread when falling
      const rising = this.velocity.y > 0;
      const targetLegL = rising ? 0.45 : -0.35;
      const targetLegR = rising ? -0.45 : 0.25;
      const targetArmL = rising ? -0.9 : -0.45;
      const targetArmR = rising ? 0.55 : -0.45;

      this.leftLeg.rotation.x = THREE.MathUtils.lerp(this.leftLeg.rotation.x, targetLegL, lerpRate);
      this.rightLeg.rotation.x = THREE.MathUtils.lerp(this.rightLeg.rotation.x, targetLegR, lerpRate);
      this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, targetArmL, lerpRate);
      this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, targetArmR, lerpRate);
      this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, rising ? -0.06 : 0.1, lerpRate);
      this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, 0.04, lerpRate);
      return;
    }

    if (this.horizontalSpeed > 0.15) {
      // Sync stride frequency directly to actual movement speed
      const freq = 2.6 + speedRatio * 9.8;
      this.animTime += dt * freq;

      const swing = Math.sin(this.animTime);
      const legAmp = 0.22 + speedRatio * 0.68;
      const armAmp = 0.2 + speedRatio * 0.72;
      const bounce = Math.abs(Math.cos(this.animTime)) * (0.03 + speedRatio * 0.07);
      const forwardLean = -(0.04 + speedRatio * 0.16);

      this.leftLeg.rotation.x = THREE.MathUtils.lerp(this.leftLeg.rotation.x, swing * legAmp, lerpRate);
      this.rightLeg.rotation.x = THREE.MathUtils.lerp(this.rightLeg.rotation.x, -swing * legAmp, lerpRate);
      this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, -swing * armAmp, lerpRate);
      this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, swing * armAmp, lerpRate);
      this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bounce, lerpRate);
      this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, forwardLean, lerpRate);
    } else {
      // Subtle idle breathing cycle
      this.animTime += dt * 1.9;
      const breathe = Math.sin(this.animTime) * 0.015;

      this.leftLeg.rotation.x = THREE.MathUtils.lerp(this.leftLeg.rotation.x, 0, lerpRate);
      this.rightLeg.rotation.x = THREE.MathUtils.lerp(this.rightLeg.rotation.x, 0, lerpRate);
      this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, breathe * 1.2, lerpRate);
      this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, -breathe * 1.2, lerpRate);
      this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, breathe, lerpRate);
      this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, 0, lerpRate);
    }
  }
}
