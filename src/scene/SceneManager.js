import * as THREE from 'three';

const ARENA_SIZE = 80;
const ARENA_HALF = ARENA_SIZE / 2;

export class SceneManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.colliders = [];
    this.arenaBounds = ARENA_HALF - 1.5;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#a8d0f2');
    this.scene.fog = new THREE.Fog('#dce9f5', 38, 102);

    this.camera = new THREE.PerspectiveCamera(56, 1, 0.15, 220);

    this.sunOffset = new THREE.Vector3(16, 26, 14);
    this._setupSky();
    this._setupLights();
    this._setupFloor();
    this._setupTestEnvironment();

    this.resize(window.innerWidth, window.innerHeight);
  }

  _setupSky() {
    const skyGeo = new THREE.SphereGeometry(140, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color('#4f8fd4') },
        midColor: { value: new THREE.Color('#9ec9ef') },
        horizonColor: { value: new THREE.Color('#ebf2f8') },
        sunDir: { value: this.sunOffset.clone().normalize() },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 sunDir;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y, 0.0, 1.0);
          vec3 sky = mix(horizonColor, midColor, smoothstep(0.0, 0.28, h));
          sky = mix(sky, topColor, smoothstep(0.22, 0.85, h));
          float sunDot = max(dot(normalize(vWorldDir), sunDir), 0.0);
          sky += vec3(1.0, 0.95, 0.85) * pow(sunDot, 220.0) * 0.55;
          sky += vec3(1.0, 0.93, 0.82) * pow(sunDot, 16.0) * 0.14;
          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));
  }

  _setupLights() {
    const hemiLight = new THREE.HemisphereLight('#c6e2ff', '#9c9285', 0.95);
    this.scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight('#fff5e4', 2.15);
    sunLight.position.copy(this.sunOffset);
    sunLight.castShadow = true;

    const isTouch = window.matchMedia('(pointer: coarse)').matches;
    const shadowSize = isTouch ? 1024 : 2048;
    sunLight.shadow.mapSize.set(shadowSize, shadowSize);

    const d = 18;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.camera.near = 4;
    sunLight.shadow.camera.far = 70;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.03;

    this.sunLight = sunLight;
    this.scene.add(sunLight);
    this.scene.add(sunLight.target);
    this.shadowTexelStep = (d * 2) / shadowSize;
  }

  _createGridTexture() {
    const size = 512;
    const cells = 4; // 4m x 4m repeating tile -> 1 unit = 1m
    const pxPerMeter = size / cells;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    for (let z = 0; z < cells; z += 1) {
      for (let x = 0; x < cells; x += 1) {
        const isAlt = (x + z) % 2 === 0;
        ctx.fillStyle = isAlt ? '#e3e8ed' : '#dbe1e8';
        ctx.fillRect(x * pxPerMeter, z * pxPerMeter, pxPerMeter, pxPerMeter);
      }
    }

    // Subtle surface speckle so movement speed reads clearly on mobile screens
    ctx.fillStyle = 'rgba(72, 88, 108, 0.035)';
    for (let i = 0; i < 900; i += 1) {
      const rx = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      const ry = (Math.sin(i * 78.233) * 43758.5453) % 1;
      const px = Math.abs(rx) * size;
      const py = Math.abs(ry) * size;
      ctx.fillRect(px, py, 2, 2);
    }

    // 1m minor grid lines
    ctx.strokeStyle = 'rgba(92, 112, 134, 0.28)';
    ctx.lineWidth = 2;
    for (let i = 1; i < cells; i += 1) {
      const pos = i * pxPerMeter;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
      ctx.stroke();
    }

    // 4m major border lines
    ctx.strokeStyle = 'rgba(66, 86, 110, 0.48)';
    ctx.lineWidth = 4;
    ctx.strokeRect(0, 0, size, size);

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(ARENA_SIZE / cells, ARENA_SIZE / cells);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 4);
    return texture;
  }

  _setupFloor() {
    const floorGeo = new THREE.PlaneGeometry(ARENA_SIZE, ARENA_SIZE);
    const floorMat = new THREE.MeshStandardMaterial({
      map: this._createGridTexture(),
      roughness: 0.9,
      metalness: 0.02,
    });

    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Subtle origin cross marker (shows spawn point & scale)
    const ringGeo = new THREE.RingGeometry(0.92, 1.0, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#4e7ca8',
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    });
    const spawnRing = new THREE.Mesh(ringGeo, ringMat);
    spawnRing.rotation.x = -Math.PI / 2;
    spawnRing.position.y = 0.01;
    this.scene.add(spawnRing);

    // Low perimeter curb to ground the arena boundaries visually
    const curbMat = new THREE.MeshStandardMaterial({
      color: '#b8c3ce',
      roughness: 0.85,
      metalness: 0.05,
    });
    const curbHeight = 0.45;
    const curbThickness = 0.8;
    const offset = ARENA_HALF - curbThickness / 2;

    const north = new THREE.Mesh(new THREE.BoxGeometry(ARENA_SIZE, curbHeight, curbThickness), curbMat);
    north.position.set(0, curbHeight / 2, -offset);
    north.receiveShadow = true;
    const south = north.clone();
    south.position.z = offset;
    const east = new THREE.Mesh(new THREE.BoxGeometry(curbThickness, curbHeight, ARENA_SIZE), curbMat);
    east.position.set(offset, curbHeight / 2, 0);
    east.receiveShadow = true;
    const west = east.clone();
    west.position.x = -offset;

    this.scene.add(north, south, east, west);
  }

  _addBox(w, h, d, x, z, color, baseY = 0) {
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.72,
      metalness: 0.05,
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, baseY + h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    this.colliders.push({
      type: 'box',
      minX: x - w / 2,
      maxX: x + w / 2,
      minY: baseY,
      maxY: baseY + h,
      minZ: z - d / 2,
      maxZ: z + d / 2,
    });
    return mesh;
  }

  /**
   * Adds a wedge ramp rising linearly along `axis` ('x' | 'z') in direction `dir` (1 | -1).
   * Example: axis='z', dir=-1 rises from baseY at maxZ up to baseY+h at minZ.
   */
  _addRamp(spanX, h, spanZ, x, z, axis, dir, color, baseY = 0) {
    const isAlongZ = axis === 'z';
    const width = isAlongZ ? spanX : spanZ;
    const length = isAlongZ ? spanZ : spanX;

    const hw = width / 2;
    const hl = length / 2;

    // Base wedge rises toward -Z (hl -> -hl)
    const positions = new Float32Array([
      // Slope face (+Y, +Z)
      -hw, 0, hl,   hw, 0, hl,   hw, h, -hl,
      -hw, 0, hl,   hw, h, -hl,  -hw, h, -hl,
      // Back wall (-Z)
      hw, 0, -hl,  -hw, 0, -hl,  -hw, h, -hl,
      hw, 0, -hl,  -hw, h, -hl,   hw, h, -hl,
      // Left triangle (-X)
      -hw, 0, -hl, -hw, 0, hl,   -hw, h, -hl,
      // Right triangle (+X)
      hw, 0, hl,    hw, 0, -hl,   hw, h, -hl,
      // Bottom face (-Y)
      -hw, 0, -hl,  hw, 0, -hl,   hw, 0, hl,
      -hw, 0, -hl,  hw, 0, hl,   -hw, 0, hl,
    ]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    if (isAlongZ && dir === 1) {
      geo.rotateY(Math.PI);
    } else if (!isAlongZ && dir === 1) {
      geo.rotateY(-Math.PI / 2);
    } else if (!isAlongZ && dir === -1) {
      geo.rotateY(Math.PI / 2);
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.72,
      metalness: 0.04,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, baseY, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    this.colliders.push({
      type: 'ramp',
      minX: x - spanX / 2,
      maxX: x + spanX / 2,
      minY: baseY,
      maxY: baseY + h,
      minZ: z - spanZ / 2,
      maxZ: z + spanZ / 2,
      axis,
      dir,
    });
    return mesh;
  }

  _setupTestEnvironment() {
    // Palette: cohesive architectural prototyping tones
    const deckBlue = '#5b82a8';
    const rampCoral = '#e37e4f';
    const stepTeal = '#4c9a87';
    const stone = '#cfd6de';
    const slate = '#7d8e9f';
    const amber = '#d9a441';

    // Central raised deck ahead of spawn (-Z) with two ramps forming a run loop
    this._addBox(5, 2, 5, 0, -10, deckBlue);
    // Gentle front ramp rising toward -Z onto the deck
    this._addRamp(3.4, 2, 5.5, 0, -4.75, 'z', -1, rampCoral);
    // Side exit ramp rising toward -X onto the deck's east edge
    this._addRamp(5.2, 2, 3.2, 5.1, -10, 'x', -1, rampCoral);
    // Extra jump block on top of the deck
    this._addBox(1.8, 0.9, 1.8, -1.2, -11.2, amber, 2);

    // Jump & scale test blocks (left of spawn)
    this._addBox(2.2, 0.5, 2.2, -5.5, -3.5, stone);
    this._addBox(2.2, 1.0, 2.2, -8.5, -3.5, stone);
    this._addBox(2.2, 1.5, 2.2, -11.5, -3.5, stone);

    // Parkour staircase (back-left)
    this._addBox(2.6, 0.4, 1.4, -7, -9, stepTeal);
    this._addBox(2.6, 0.8, 1.4, -7, -10.4, stepTeal);
    this._addBox(2.6, 1.2, 1.4, -7, -11.8, stepTeal);
    this._addBox(2.6, 1.6, 1.4, -7, -13.2, stepTeal);

    // Steeper ramp & jump-gap platform (right of spawn)
    this._addRamp(3, 1.6, 3.2, 6.5, -3.2, 'z', -1, amber);
    this._addBox(3.4, 1.6, 3.4, 6.5, -7.2, slate); // 0.8m gap? Wait: ramp ends at -4.8, box starts at -5.5 -> 0.7m gap

    // Second wider jump-gap platform (further right)
    this._addBox(3, 1.2, 3, 11.5, -7.2, stepTeal);
    this._addBox(3, 2.2, 3, 15.8, -7.2, deckBlue);

    // Collision / wall-sliding pillars and walls
    this._addBox(1.6, 4.2, 1.6, -9, 3.5, slate);
    this._addBox(1.6, 3.2, 1.6, 9, 3.5, slate);
    this._addBox(5, 1.8, 0.9, 0, 7.5, stone);
    this._addBox(0.9, 2.6, 5.5, -15, -9, stone);
    this._addBox(2.5, 3.6, 2.5, 12, 6, rampCoral);
  }

  /** Keep directional shadow map centered on the player, snapped to texels to prevent shimmer. */
  updateShadowTarget(x, z) {
    const step = this.shadowTexelStep;
    const sx = Math.round(x / step) * step;
    const sz = Math.round(z / step) * step;
    this.sunLight.target.position.set(sx, 0, sz);
    this.sunLight.position.set(
      sx + this.sunOffset.x,
      this.sunOffset.y,
      sz + this.sunOffset.z
    );
  }

  resize(width, height) {
    const safeW = Math.max(width, 1);
    const safeH = Math.max(height, 1);
    const aspect = safeW / safeH;

    // Slightly widen FOV on tall portrait phones so the character & arena stay well framed
    this.camera.fov = aspect < 0.8 ? 68 : aspect < 1.15 ? 62 : 55;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(safeW, safeH, false);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
