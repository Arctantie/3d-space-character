import * as THREE from 'three';

const MILK_DURATION = 2.6;
const MILK_POOL_SIZE = 28;
const MILK_EMIT_RATE = 20;
const MILK_PUDDLE_POOL = 3;
const MILK_PUDDLE_LIFETIME = 7.5;

const CRY_DURATION = 3.6;
const TEAR_POOL_SIZE = 26;
const TEAR_EMIT_RATE = 14;

const PROJECTILE_POOL_SIZE = 12;
const PROJECTILE_SPEED = 36;
const PROJECTILE_MAX_DIST = 42;
const FIRE_COOLDOWN = 0.14;
const MUZZLE_FLASH_DURATION = 0.085;
const SPARK_POOL_SIZE = 18;

const GRAVITY = 15.5;

function createPuddleTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(255, 255, 252, 0.92)';

  // Organic multi-lobed milk splash silhouette
  ctx.beginPath();
  const lobes = 28;
  for (let i = 0; i <= lobes; i += 1) {
    const a = (i / lobes) * Math.PI * 2;
    const wobble =
      0.82 + Math.sin(a * 3 + 0.4) * 0.1 + Math.cos(a * 5 - 0.8) * 0.06 + Math.sin(a * 2) * 0.05;
    const r = c * 0.78 * wobble;
    const x = c + Math.cos(a) * r;
    const y = c + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  // Small detached milk droplets around puddle edge
  const drops = [
    [0.18, 0.24, 0.05],
    [0.84, 0.28, 0.04],
    [0.82, 0.78, 0.055],
    [0.2, 0.82, 0.045],
  ];
  for (const [rx, ry, rr] of drops) {
    ctx.beginPath();
    ctx.arc(rx * size, ry * size, rr * size, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMuzzleBurstTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;

  ctx.clearRect(0, 0, size, size);
  const grad = ctx.createRadialGradient(c, c, 2, c, c, c);
  grad.addColorStop(0, 'rgba(255, 255, 235, 1)');
  grad.addColorStop(0.28, 'rgba(255, 214, 102, 0.95)');
  grad.addColorStop(0.65, 'rgba(255, 128, 42, 0.45)');
  grad.addColorStop(1, 'rgba(255, 90, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Crisp 4-point star spikes
  ctx.save();
  ctx.translate(c, c);
  ctx.fillStyle = 'rgba(255, 250, 210, 0.92)';
  for (let i = 0; i < 4; i += 1) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, -c * 0.94);
    ctx.lineTo(c * 0.12, 0);
    ctx.lineTo(-c * 0.12, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePool(count) {
  const items = new Array(count);
  for (let i = 0; i < count; i += 1) {
    items[i] = {
      active: false,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      age: 0,
      life: 0,
      scale: 1,
      dist: 0,
    };
  }
  return items;
}

export class ActionEffects {
  constructor(scene, character, colliders = [], arenaBounds = 38.5) {
    this.scene = scene;
    this.character = character;
    this.colliders = colliders;
    this.arenaBounds = arenaBounds;

    // Action timers & blend weights
    this.milkTimer = 0;
    this.milkAccum = 0;
    this.milkBlend = 0;
    this.activePuddle = null;
    this.puddleIndex = 0;

    this.cryTimer = 0;
    this.cryAccum = 0;
    this.cryBlend = 0;

    this.handgunEquipped = false;
    this.handgunBlend = 0;
    this.recoilAmount = 0;
    this.fireCooldown = 0;
    this.muzzleFlashTimer = 0;
    this.aimYawTarget = null;

    this.onHandgunChange = null;

    // Shared scratch math objects to prevent GC churn on mobile
    this._dummy = new THREE.Object3D();
    this._tmpVecA = new THREE.Vector3();
    this._tmpVecB = new THREE.Vector3();
    this._tmpVecC = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._forwardAxis = new THREE.Vector3(0, 0, -1);

    this._buildMilkProp();
    this._buildHandgunProp();
    this._buildParticlePools();
  }

  _buildMilkProp() {
    const group = new THREE.Group();
    group.visible = false;

    const cartonWhite = new THREE.MeshStandardMaterial({
      color: '#fbfcfa',
      roughness: 0.42,
      metalness: 0.02,
    });
    const labelBlue = new THREE.MeshStandardMaterial({
      color: '#4a90d9',
      roughness: 0.48,
      metalness: 0.04,
    });
    const capBlue = new THREE.MeshStandardMaterial({
      color: '#2d629c',
      roughness: 0.36,
      metalness: 0.1,
    });

    // Carton body
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 0.14), cartonWhite);
    body.castShadow = true;
    group.add(body);

    // Blue dairy label wrap
    const label = new THREE.Mesh(new THREE.BoxGeometry(0.146, 0.09, 0.146), labelBlue);
    label.position.y = -0.01;
    group.add(label);

    // Gable roof ridge
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.0, 0.1, 0.08, 4), cartonWhite);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 0.16;
    group.add(roof);

    // Pour spout cap
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.028, 0.032, 10), capBlue);
    cap.position.set(0, 0.175, -0.045);
    cap.rotation.x = -0.45;
    group.add(cap);

    this.milkSpout = new THREE.Object3D();
    this.milkSpout.position.set(0, 0.19, -0.068);
    group.add(this.milkSpout);

    // Positioned at the character's right hand; tilted forward to pour when raised
    group.position.set(0, -0.46, -0.04);
    group.rotation.set(0.7, 0, -0.18);
    this.milkCarton = group;
    this.character.rightArm.add(group);
  }

  _buildHandgunProp() {
    const pivot = new THREE.Group();
    pivot.visible = false;
    // Right hand hangs along local -Y and faces forward (-Z).
    // When rightArm.rotation.x = +PI/2, rotating gun pivot by -PI/2 aligns
    // gun local -Z straight forward along world aim direction and +Y straight up.
    pivot.position.set(0, -0.47, -0.01);
    pivot.rotation.set(-Math.PI / 2, 0, 0);

    const gunBody = new THREE.Group();

    const slideMat = new THREE.MeshStandardMaterial({
      color: '#2d3743',
      roughness: 0.34,
      metalness: 0.72,
    });
    const barrelMat = new THREE.MeshStandardMaterial({
      color: '#8896a6',
      roughness: 0.25,
      metalness: 0.85,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: '#1f262e',
      roughness: 0.78,
      metalness: 0.15,
    });
    const sightMat = new THREE.MeshStandardMaterial({
      color: '#f08a4b',
      roughness: 0.35,
      emissive: '#f08a4b',
      emissiveIntensity: 0.35,
    });

    // Slide
    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.068, 0.27), slideMat);
    slide.position.set(0, 0.055, -0.12);
    slide.castShadow = true;
    gunBody.add(slide);

    // Slight extended barrel tip
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.06, 8), barrelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.058, -0.265);
    gunBody.add(barrel);

    // Front orange iron sight for crisp silhouette readability
    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.018, 0.018), sightMat);
    frontSight.position.set(0, 0.095, -0.235);
    gunBody.add(frontSight);

    // Lower receiver frame
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.036, 0.22), gripMat);
    frame.position.set(0, 0.012, -0.09);
    gunBody.add(frame);

    // Grip angled comfortably back
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.14, 0.072), gripMat);
    grip.position.set(0, -0.06, -0.01);
    grip.rotation.x = -0.2;
    grip.castShadow = true;
    gunBody.add(grip);

    // Compact trigger guard
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.035, 0.065), gripMat);
    guard.position.set(0, -0.018, -0.075);
    gunBody.add(guard);

    // Muzzle anchor + flash sprite + lightweight flash light
    this.muzzlePoint = new THREE.Object3D();
    this.muzzlePoint.position.set(0, 0.058, -0.32);
    gunBody.add(this.muzzlePoint);

    this.muzzleTex = createMuzzleBurstTexture();
    const flashMat = new THREE.SpriteMaterial({
      map: this.muzzleTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0,
    });
    this.muzzleSprite = new THREE.Sprite(flashMat);
    this.muzzleSprite.scale.set(0.38, 0.38, 0.38);
    this.muzzleSprite.visible = false;
    this.muzzlePoint.add(this.muzzleSprite);

    this.muzzleLight = new THREE.PointLight('#ffca68', 0, 5.5, 2);
    this.muzzlePoint.add(this.muzzleLight);

    pivot.add(gunBody);
    this.handgunPivot = pivot;
    this.handgunBody = gunBody;
    this.character.rightArm.add(pivot);
  }

  _buildParticlePools() {
    // 1. Milk droplets (pooled InstancedMesh)
    const milkDropGeo = new THREE.SphereGeometry(0.036, 6, 5);
    const milkDropMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.25,
      metalness: 0.02,
      emissive: '#f5f8fc',
      emissiveIntensity: 0.22,
    });
    this.milkPool = makePool(MILK_POOL_SIZE);
    this.milkMesh = new THREE.InstancedMesh(milkDropGeo, milkDropMat, MILK_POOL_SIZE);
    this.milkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.milkMesh.frustumCulled = false;
    this.milkMesh.count = MILK_POOL_SIZE;
    this.scene.add(this.milkMesh);

    // 2. Pooled white puddle decals beneath spilled milk
    this.puddleTex = createPuddleTexture();
    const puddleGeo = new THREE.PlaneGeometry(1.18, 1.18);
    puddleGeo.rotateX(-Math.PI / 2);
    this.puddles = [];
    for (let i = 0; i < MILK_PUDDLE_POOL; i += 1) {
      const mat = new THREE.MeshStandardMaterial({
        map: this.puddleTex,
        color: '#fffffd',
        transparent: true,
        opacity: 0,
        roughness: 0.14,
        metalness: 0.04,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const mesh = new THREE.Mesh(puddleGeo, mat);
      mesh.visible = false;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.puddles.push({
        mesh,
        mat,
        active: false,
        age: 0,
        scale: 0.15,
        targetScale: 0.15,
        rotationY: 0,
      });
    }

    // 3. Blue tear particles (pooled InstancedMesh)
    const tearGeo = new THREE.SphereGeometry(0.032, 6, 5);
    const tearMat = new THREE.MeshBasicMaterial({
      color: '#5ec8ff',
      transparent: true,
      opacity: 0.9,
    });
    this.tearPool = makePool(TEAR_POOL_SIZE);
    this.tearMesh = new THREE.InstancedMesh(tearGeo, tearMat, TEAR_POOL_SIZE);
    this.tearMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tearMesh.frustumCulled = false;
    this.tearMesh.count = TEAR_POOL_SIZE;
    this.scene.add(this.tearMesh);

    // 4. Handgun projectiles (fast glowing tracer bolts)
    const projGeo = new THREE.BoxGeometry(0.042, 0.042, 0.42);
    const projMat = new THREE.MeshBasicMaterial({
      color: '#ffe285',
    });
    this.projectilePool = makePool(PROJECTILE_POOL_SIZE);
    this.projectileMesh = new THREE.InstancedMesh(projGeo, projMat, PROJECTILE_POOL_SIZE);
    this.projectileMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.projectileMesh.frustumCulled = false;
    this.projectileMesh.count = PROJECTILE_POOL_SIZE;
    this.scene.add(this.projectileMesh);

    // 5. Tiny impact spark particles
    const sparkGeo = new THREE.OctahedronGeometry(0.045, 0);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: '#ffbe55',
    });
    this.sparkPool = makePool(SPARK_POOL_SIZE);
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_POOL_SIZE);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.count = SPARK_POOL_SIZE;
    this.scene.add(this.sparkMesh);

    // Initialize all instances hidden (scale 0)
    this._dummy.scale.set(0, 0, 0);
    this._dummy.updateMatrix();
    for (let i = 0; i < MILK_POOL_SIZE; i += 1) this.milkMesh.setMatrixAt(i, this._dummy.matrix);
    for (let i = 0; i < TEAR_POOL_SIZE; i += 1) this.tearMesh.setMatrixAt(i, this._dummy.matrix);
    for (let i = 0; i < PROJECTILE_POOL_SIZE; i += 1) {
      this.projectileMesh.setMatrixAt(i, this._dummy.matrix);
    }
    for (let i = 0; i < SPARK_POOL_SIZE; i += 1) this.sparkMesh.setMatrixAt(i, this._dummy.matrix);
    this.milkMesh.instanceMatrix.needsUpdate = true;
    this.tearMesh.instanceMatrix.needsUpdate = true;
    this.projectileMesh.instanceMatrix.needsUpdate = true;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  /** Trigger the Spill Milk action (carton prop + falling white droplets + floor puddle). */
  triggerSpillMilk() {
    this.milkTimer = MILK_DURATION;
    this.milkAccum = 0.06; // emit first droplet immediately
    this.milkCarton.visible = true;

    // Recycle next pooled puddle decal beneath the character
    const puddle = this.puddles[this.puddleIndex % this.puddles.length];
    this.puddleIndex += 1;
    const floorY = this._getGroundYAt(this.character.position.x, this.character.position.z, this.character.position.y);
    puddle.active = true;
    puddle.age = 0;
    puddle.scale = 0.14;
    puddle.targetScale = 0.24;
    puddle.rotationY = Math.random() * Math.PI * 2;
    puddle.mesh.position.set(this.character.position.x, floorY + 0.014, this.character.position.z);
    puddle.mesh.rotation.y = puddle.rotationY;
    puddle.mesh.scale.set(puddle.scale, 1, puddle.scale);
    puddle.mesh.visible = true;
    puddle.mat.opacity = 0;
    this.activePuddle = puddle;
  }

  /** Trigger the Cry action (two arcing blue tear streams + slumped downward head tilt). */
  triggerCry() {
    this.cryTimer = CRY_DURATION;
    this.cryAccum = 0.08;
  }

  /** Toggle equipping/stowing the low-poly handgun prop. */
  toggleHandgun() {
    this.handgunEquipped = !this.handgunEquipped;
    if (this.handgunEquipped) {
      this.handgunPivot.visible = true;
    } else {
      this.aimYawTarget = null;
      this.muzzleFlashTimer = 0;
      this.muzzleSprite.visible = false;
      this.muzzleLight.intensity = 0;
    }
    if (typeof this.onHandgunChange === 'function') {
      this.onHandgunChange(this.handgunEquipped);
    }
    return this.handgunEquipped;
  }

  /** Fire a fast projectile forward along camera/character aim direction. */
  fireHandgun(followCamera = null) {
    if (!this.handgunEquipped || this.fireCooldown > 0) return false;
    this.fireCooldown = FIRE_COOLDOWN;

    // Align character cleanly toward the camera horizontal aim so shots go where the player looks
    let aimYaw = this.character.yaw;
    if (followCamera) {
      const fwd = followCamera.getForwardVector(this._tmpVecA);
      aimYaw = Math.atan2(-fwd.x, -fwd.z);
      this.character.yaw = aimYaw;
      this.character.root.rotation.y = aimYaw;
      this.aimYawTarget = aimYaw;
    }

    // Ensure world matrices reflect the just-snapped yaw & aim pose before reading muzzle position
    this.character.rightArm.rotation.x = Math.PI / 2;
    this.character.root.updateMatrixWorld(true);

    // Muzzle flash
    this.muzzleFlashTimer = MUZZLE_FLASH_DURATION;
    this.recoilAmount = 1.0;
    this.muzzleSprite.visible = true;
    this.muzzleSprite.material.opacity = 1;
    this.muzzleSprite.material.rotation = Math.random() * Math.PI * 2;
    const flashScale = 0.34 + Math.random() * 0.14;
    this.muzzleSprite.scale.set(flashScale, flashScale, flashScale);
    this.muzzleLight.intensity = 4.2;

    // Spawn projectile from muzzle tip moving straight along aim direction
    const slot = this._findFreeSlot(this.projectilePool);
    if (!slot) return true;

    this.muzzlePoint.getWorldPosition(slot.pos);
    const dir = this._tmpVecB.set(-Math.sin(aimYaw), 0, -Math.cos(aimYaw)).normalize();
    slot.active = true;
    slot.vel.copy(dir).multiplyScalar(PROJECTILE_SPEED);
    slot.age = 0;
    slot.dist = 0;
    slot.life = PROJECTILE_MAX_DIST / PROJECTILE_SPEED;
    slot.scale = 1;
    return true;
  }

  _findFreeSlot(pool) {
    for (let i = 0; i < pool.length; i += 1) {
      if (!pool[i].active) return pool[i];
    }
    return pool[0]; // recycle oldest slot cleanly if saturated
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

  _getGroundYAt(x, z, referenceY = 100) {
    let highest = 0;
    for (let i = 0; i < this.colliders.length; i += 1) {
      const c = this.colliders[i];
      if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
      const surfaceY = c.type === 'ramp' ? this._rampSurfaceY(c, x, z) : c.maxY;
      if (surfaceY <= referenceY + 0.5 && surfaceY > highest) {
        highest = surfaceY;
      }
    }
    return highest;
  }

  _hitsCollider(x, y, z) {
    if (y <= 0.02) return true;
    if (Math.abs(x) >= this.arenaBounds + 0.7 || Math.abs(z) >= this.arenaBounds + 0.7) {
      return true;
    }
    for (let i = 0; i < this.colliders.length; i += 1) {
      const c = this.colliders[i];
      if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
      if (y < c.minY) continue;
      const maxY = c.type === 'ramp' ? this._rampSurfaceY(c, x, z) : c.maxY;
      if (y <= maxY) return true;
    }
    return false;
  }

  _spawnSparks(pos) {
    for (let n = 0; n < 5; n += 1) {
      const s = this._findFreeSlot(this.sparkPool);
      s.active = true;
      s.pos.copy(pos);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 4.5;
      s.vel.set(Math.cos(a) * spd, 1.8 + Math.random() * 3.5, Math.sin(a) * spd);
      s.age = 0;
      s.life = 0.16 + Math.random() * 0.12;
      s.scale = 0.8 + Math.random() * 0.6;
    }
  }

  _emitMilkDroplet() {
    const slot = this._findFreeSlot(this.milkPool);
    this.milkSpout.getWorldPosition(slot.pos);

    const yaw = this.character.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);

    const spread = (Math.random() - 0.5) * 0.45;
    const fwdSpd = 0.45 + Math.random() * 0.35;
    slot.active = true;
    slot.vel.set(
      fx * fwdSpd + rx * spread,
      -0.3 + Math.random() * 0.25,
      fz * fwdSpd + rz * spread
    );
    slot.age = 0;
    slot.life = 1.1;
    slot.scale = 0.8 + Math.random() * 0.65;
  }

  _emitTearPair() {
    this.character.headGroup.updateMatrixWorld(true);
    const eyeOffsets = [
      [-0.088, 0.0, -0.185, -1],
      [0.088, 0.0, -0.185, 1],
    ];
    for (const [lx, ly, lz, side] of eyeOffsets) {
      const slot = this._findFreeSlot(this.tearPool);
      slot.pos.set(lx, ly, lz);
      this.character.headGroup.localToWorld(slot.pos);

      // Compute outward+forward arc velocity in world space
      slot.vel.set(side * (1.2 + Math.random() * 0.45), 1.35 + Math.random() * 0.35, -0.55);
      slot.vel.applyQuaternion(this.character.headGroup.getWorldQuaternion(this._tmpQuat));
      slot.active = true;
      slot.age = 0;
      slot.life = 0.95;
      slot.scale = 0.85 + Math.random() * 0.35;
    }
  }

  update(dt) {
    // Cooldowns & timers
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.milkTimer = Math.max(0, this.milkTimer - dt);
    this.cryTimer = Math.max(0, this.cryTimer - dt);

    const blendRate = 1 - Math.exp(-14 * dt);
    this.milkBlend = THREE.MathUtils.lerp(this.milkBlend, this.milkTimer > 0 ? 1 : 0, blendRate);
    this.cryBlend = THREE.MathUtils.lerp(this.cryBlend, this.cryTimer > 0 ? 1 : 0, blendRate);
    this.handgunBlend = THREE.MathUtils.lerp(
      this.handgunBlend,
      this.handgunEquipped ? 1 : 0,
      blendRate
    );
    this.recoilAmount = Math.max(0, this.recoilAmount - dt * 8.5);

    // Character poses driven cleanly after CharacterController._animate(dt)
    this._applyCharacterPoses();

    // Update milk carton prop & droplet emissions
    if (this.milkBlend > 0.02 || this.milkTimer > 0) {
      this.milkCarton.visible = true;
      const s = THREE.MathUtils.clamp(this.milkBlend, 0.01, 1);
      this.milkCarton.scale.set(s, s, s);
      // Slight gentle pour shake while spilling
      const wobble = this.milkTimer > 0 ? Math.sin(performance.now() * 0.014) * 0.08 : 0;
      this.milkCarton.rotation.x = 0.55 + this.milkBlend * 0.45 + wobble;
    } else if (this.milkCarton.visible) {
      this.milkCarton.visible = false;
    }

    if (this.milkTimer > 0 && this.milkBlend > 0.45) {
      this.milkAccum += dt * MILK_EMIT_RATE;
      while (this.milkAccum >= 1) {
        this.milkAccum -= 1;
        this._emitMilkDroplet();
      }
    }

    // Update crying tear emissions
    if (this.cryTimer > 0 && this.cryBlend > 0.35) {
      this.cryAccum += dt * TEAR_EMIT_RATE;
      while (this.cryAccum >= 1) {
        this.cryAccum -= 1;
        this._emitTearPair();
      }
    }

    // Update handgun visibility & muzzle flash
    if (this.handgunBlend > 0.03 || this.handgunEquipped) {
      this.handgunPivot.visible = true;
      const s = THREE.MathUtils.clamp(this.handgunBlend, 0.01, 1);
      this.handgunPivot.scale.set(s, s, s);
      this.handgunBody.position.z = this.recoilAmount * 0.075;
      this.handgunBody.rotation.x = this.recoilAmount * 0.24;
    } else if (this.handgunPivot.visible) {
      this.handgunPivot.visible = false;
    }

    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - dt);
      const t = this.muzzleFlashTimer / MUZZLE_FLASH_DURATION;
      this.muzzleSprite.visible = t > 0;
      this.muzzleSprite.material.opacity = t;
      this.muzzleLight.intensity = t * 4.5;
    } else if (this.muzzleSprite.visible) {
      this.muzzleSprite.visible = false;
      this.muzzleLight.intensity = 0;
    }

    // Update pooled particles & decals
    this._updateMilkPool(dt);
    this._updatePuddles(dt);
    this._updateTearPool(dt);
    this._updateProjectiles(dt);
    this._updateSparks(dt);
  }

  _applyCharacterPoses() {
    const ch = this.character;

    // Right arm priority: Handgun aim > Spill Milk pour
    if (this.handgunBlend > 0.01) {
      const aimX = Math.PI / 2 + this.recoilAmount * 0.28;
      ch.rightArm.rotation.x = THREE.MathUtils.lerp(ch.rightArm.rotation.x, aimX, this.handgunBlend);
      ch.rightArm.rotation.z = THREE.MathUtils.lerp(ch.rightArm.rotation.z, 0.04, this.handgunBlend);
    } else if (this.milkBlend > 0.01) {
      const pourArmX = 1.18 + (this.milkTimer > 0 ? Math.sin(performance.now() * 0.01) * 0.05 : 0);
      ch.rightArm.rotation.x = THREE.MathUtils.lerp(ch.rightArm.rotation.x, pourArmX, this.milkBlend);
      ch.rightArm.rotation.z = THREE.MathUtils.lerp(ch.rightArm.rotation.z, -0.22, this.milkBlend);
    } else {
      ch.rightArm.rotation.z = THREE.MathUtils.lerp(ch.rightArm.rotation.z, 0, 0.25);
    }

    // Crying downward head tilt + subtle slump + gentle sob tremble
    if (this.cryBlend > 0.01) {
      const sob = this.cryTimer > 0 ? Math.sin(performance.now() * 0.024) * 0.032 : 0;
      ch.headGroup.rotation.x = (-0.4 + sob) * this.cryBlend;
      ch.bodyPivot.rotation.x -= 0.14 * this.cryBlend;
    } else {
      ch.headGroup.rotation.x = THREE.MathUtils.lerp(ch.headGroup.rotation.x, 0, 0.2);
    }
  }

  _updateMilkPool(dt) {
    let dirty = false;
    for (let i = 0; i < this.milkPool.length; i += 1) {
      const p = this.milkPool[i];
      if (!p.active) continue;
      dirty = true;

      p.age += dt;
      p.vel.y -= GRAVITY * dt;
      p.pos.addScaledVector(p.vel, dt);

      const groundY = this._getGroundYAt(p.pos.x, p.pos.z, p.pos.y + 0.25);
      if (p.pos.y <= groundY + 0.025 || p.age >= p.life) {
        if (p.pos.y <= groundY + 0.05 && this.activePuddle) {
          this.activePuddle.targetScale = Math.min(1.15, this.activePuddle.targetScale + 0.032);
          this.activePuddle.mesh.position.x = THREE.MathUtils.lerp(
            this.activePuddle.mesh.position.x,
            p.pos.x,
            0.08
          );
          this.activePuddle.mesh.position.z = THREE.MathUtils.lerp(
            this.activePuddle.mesh.position.z,
            p.pos.z,
            0.08
          );
          this.activePuddle.mesh.position.y = groundY + 0.014;
        }
        p.active = false;
        this._dummy.scale.set(0, 0, 0);
      } else {
        const stretch = Math.min(1.8, 1 + Math.abs(p.vel.y) * 0.09);
        this._dummy.position.copy(p.pos);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(p.scale, p.scale * stretch, p.scale);
      }
      this._dummy.updateMatrix();
      this.milkMesh.setMatrixAt(i, this._dummy.matrix);
    }
    if (dirty) this.milkMesh.instanceMatrix.needsUpdate = true;
  }

  _updatePuddles(dt) {
    for (let i = 0; i < this.puddles.length; i += 1) {
      const puddle = this.puddles[i];
      if (!puddle.active) continue;

      puddle.age += dt;
      puddle.scale = THREE.MathUtils.lerp(
        puddle.scale,
        puddle.targetScale,
        1 - Math.exp(-6 * dt)
      );
      puddle.mesh.scale.set(puddle.scale, 1, puddle.scale);

      const fadeIn = Math.min(1, puddle.age / 0.35);
      const remaining = MILK_PUDDLE_LIFETIME - puddle.age;
      const fadeOut = remaining < 1.8 ? Math.max(0, remaining / 1.8) : 1;
      puddle.mat.opacity = 0.86 * fadeIn * fadeOut;

      if (puddle.age >= MILK_PUDDLE_LIFETIME) {
        puddle.active = false;
        puddle.mesh.visible = false;
        if (this.activePuddle === puddle) {
          this.activePuddle = null;
        }
      }
    }
  }

  _updateTearPool(dt) {
    let dirty = false;
    for (let i = 0; i < this.tearPool.length; i += 1) {
      const p = this.tearPool[i];
      if (!p.active) continue;
      dirty = true;

      p.age += dt;
      p.vel.y -= (GRAVITY * 0.85) * dt;
      p.pos.addScaledVector(p.vel, dt);

      const groundY = this._getGroundYAt(p.pos.x, p.pos.z, p.pos.y + 0.25);
      if (p.pos.y <= groundY + 0.02 || p.age >= p.life) {
        p.active = false;
        this._dummy.scale.set(0, 0, 0);
      } else {
        const fadeScale = p.scale * (1 - p.age / (p.life * 1.35));
        this._dummy.position.copy(p.pos);
        this._dummy.quaternion.setFromUnitVectors(
          this._forwardAxis,
          this._tmpVecC.copy(p.vel).normalize()
        );
        this._dummy.scale.set(fadeScale, fadeScale, fadeScale * 1.65);
      }
      this._dummy.updateMatrix();
      this.tearMesh.setMatrixAt(i, this._dummy.matrix);
    }
    if (dirty) this.tearMesh.instanceMatrix.needsUpdate = true;
  }

  _updateProjectiles(dt) {
    let dirty = false;
    for (let i = 0; i < this.projectilePool.length; i += 1) {
      const p = this.projectilePool[i];
      if (!p.active) continue;
      dirty = true;

      p.age += dt;
      const prevX = p.pos.x;
      const prevY = p.pos.y;
      const prevZ = p.pos.z;
      const stepDist = p.vel.length() * dt;
      const steps = Math.max(1, Math.ceil(stepDist / 0.35));

      let hit = false;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps;
        const tx = prevX + (p.vel.x * dt) * t;
        const ty = prevY + (p.vel.y * dt) * t;
        const tz = prevZ + (p.vel.z * dt) * t;
        if (this._hitsCollider(tx, ty, tz)) {
          p.pos.set(tx, ty, tz);
          hit = true;
          break;
        }
      }
      if (!hit) {
        p.pos.addScaledVector(p.vel, dt);
      }
      p.dist += stepDist;

      if (hit || p.dist >= PROJECTILE_MAX_DIST || p.age >= p.life) {
        if (hit) {
          this._spawnSparks(p.pos);
        }
        p.active = false;
        this._dummy.scale.set(0, 0, 0);
      } else {
        this._dummy.position.copy(p.pos);
        this._dummy.quaternion.setFromUnitVectors(
          this._forwardAxis,
          this._tmpVecC.copy(p.vel).normalize()
        );
        this._dummy.scale.set(1, 1, 1);
      }
      this._dummy.updateMatrix();
      this.projectileMesh.setMatrixAt(i, this._dummy.matrix);
    }
    if (dirty) this.projectileMesh.instanceMatrix.needsUpdate = true;
  }

  _updateSparks(dt) {
    let dirty = false;
    for (let i = 0; i < this.sparkPool.length; i += 1) {
      const s = this.sparkPool[i];
      if (!s.active) continue;
      dirty = true;

      s.age += dt;
      s.vel.y -= 12 * dt;
      s.pos.addScaledVector(s.vel, dt);

      if (s.age >= s.life) {
        s.active = false;
        this._dummy.scale.set(0, 0, 0);
      } else {
        const k = s.scale * (1 - s.age / s.life);
        this._dummy.position.copy(s.pos);
        this._dummy.rotation.set(s.age * 14, s.age * 10, 0);
        this._dummy.scale.set(k, k, k);
      }
      this._dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this._dummy.matrix);
    }
    if (dirty) this.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.milkCarton?.removeFromParent();
    this.handgunPivot?.removeFromParent();
    this.milkMesh?.removeFromParent();
    this.tearMesh?.removeFromParent();
    this.projectileMesh?.removeFromParent();
    this.sparkMesh?.removeFromParent();
    for (const puddle of this.puddles) {
      puddle.mesh.removeFromParent();
      puddle.mat.dispose();
    }
    this.puddleTex?.dispose();
    this.muzzleTex?.dispose();
  }
}
