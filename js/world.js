'use strict';

/* =====================================================================
   WORLD — renderer, light, sky, road, scenery, particles, post-processing
   ===================================================================== */

const canvas = document.getElementById('game');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
} catch (err) {
  document.getElementById('startCta').textContent = 'This browser could not start WebGL, which the game needs.';
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;

const scene = new THREE.Scene();
scene.background = new THREE.Color(PALETTE.haze);
scene.fog = new THREE.Fog(PALETTE.haze, 46, 250);          // cool pre-dawn mist
const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.3, 1500);
scene.add(camera);

// Image-based light: three.js RoomEnvironment, tinted blue to match the pre-dawn.
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const cool = new THREE.Color(0.52, 0.62, 1);
  room.traverse((o) => {
    if (o.isLight) o.color.multiply(cool);
    else if (o.isMesh) {
      const m = o.material;
      if (m.emissive && m.emissiveIntensity > 1) m.emissive.copy(cool);
      else if (m.color) m.color.multiply(cool);
    }
  });
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
}
const envMap = scene.environment;

/* ---------- lights ---------- */
const hemi = new THREE.HemisphereLight(PALETTE.skyLight, PALETTE.groundLight, 1.3);
const ambient = new THREE.AmbientLight(PALETTE.ambient, 0.4);
const sun = new THREE.DirectionalLight(PALETTE.sunLight, 1.6);   // cool light from the sky
const SUN_OFFSET = new THREE.Vector3(-30, 24, 14);     // from the left and a little behind
sun.castShadow = true;
sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 17, bottom: -17, near: 6, far: 84 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.028;
const rim = new THREE.DirectionalLight(PALETTE.rimLight, 1.2);   // the first glow of the day, ahead
rim.position.set(-7, 6, -30);
scene.add(hemi, ambient, sun, sun.target, rim);

/* ---------- pre-dawn sky: a glow behind the hills, twinkling stars, a thin moon and a few clouds ---------- */
const SUN_DIR = new THREE.Vector3(-0.24, -0.03, -0.97).normalize();    // the sun is still below the horizon
const MOON_DIR = new THREE.Vector3(0.2, 0.34, -0.92).normalize();
const skyUniforms = {
  uTop: { value: new THREE.Color(PALETTE.skyTop) },
  uMid: { value: new THREE.Color(PALETTE.skyMid) },
  uGlow: { value: new THREE.Color(PALETTE.glow) },
  uHorizon: { value: new THREE.Color(PALETTE.horizon) },
  uHaze: { value: scene.fog.color },
  uSun: { value: new THREE.Color(PALETTE.sunDisc) },
  uSunDir: { value: SUN_DIR },
  uMoonDir: { value: MOON_DIR },
  uCloudLit: { value: new THREE.Color(PALETTE.cloudLit) },
  uCloudShade: { value: new THREE.Color(PALETTE.cloudShade) },
  uCloud: { value: makeCloudTexture() },
  uTime: { value: 0 },
};
const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 18), new THREE.ShaderMaterial({
  uniforms: skyUniforms,
  side: THREE.BackSide,
  depthWrite: false,
  vertexShader: /* glsl */`
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = (projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0)).xyww;
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 uTop, uMid, uGlow, uHorizon, uHaze, uSun, uSunDir, uMoonDir, uCloudLit, uCloudShade;
    uniform sampler2D uCloud;
    uniform float uTime;
    varying vec3 vDir;
    float hash(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.zyx + 31.32);
      return fract((p.x + p.y) * p.z);
    }
    void main() {
      vec3 d = normalize(vDir);
      float h = max(d.y, 0.0);
      vec3 col = mix(uHorizon, uGlow, smoothstep(0.0, 0.06, h));
      col = mix(col, uMid, smoothstep(0.03, 0.22, h));
      col = mix(col, uTop, smoothstep(0.16, 0.62, h));
      // the first light gathers where the sun will come up
      float sd = max(dot(d, uSunDir), 0.0);
      col = mix(col, uSun, pow(sd, 4.0) * 0.5 * (1.0 - smoothstep(0.0, 0.4, h)));
      vec3 sx = normalize(cross(uSunDir, vec3(0.0, 1.0, 0.0))), sy = cross(sx, uSunDir);
      float ang = atan(dot(d, sy), dot(d, sx));
      float rays = (0.5 + 0.5 * sin(ang * 13.0 + uTime * 0.13)) * (0.5 + 0.5 * sin(ang * 7.0 - uTime * 0.09 + 1.3));
      col += uSun * rays * pow(sd, 18.0) * 0.3;
      // stars: small, twinkling, gone toward the glow
      vec3 cell = floor(d * 80.0), local = fract(d * 80.0) - 0.5;
      float pick = hash(cell);
      vec3 jitter = vec3(hash(cell + 1.7), hash(cell + 3.1), hash(cell + 5.3)) - 0.5;
      float star = step(0.92, pick) * (1.0 - smoothstep(0.0, 0.16, length(local - jitter * 0.45)));
      star *= (0.45 + 0.55 * hash(cell + 9.9)) * (0.72 + 0.28 * sin(uTime * (1.5 + 3.0 * pick) + pick * 60.0));
      col += vec3(0.78, 0.84, 1.0) * star * smoothstep(0.05, 0.3, d.y) * 2.3;
      // a thin moon, its bright edge toward the coming sun
      if (dot(d, uMoonDir) > 0.0) {
        vec3 mx = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0))), my = cross(mx, uMoonDir);
        vec2 q = vec2(dot(d, mx), dot(d, my));
        float R = 0.03;
        float disc = 1.0 - smoothstep(R * 0.9, R, length(q));
        float cut = 1.0 - smoothstep(R * 0.78, R * 0.92, length(q - vec2(R * 0.55, R * 0.12)));
        col += vec3(0.5, 0.58, 0.95) * exp(-length(q) / (R * 3.5)) * 0.16;
        col = mix(col, vec3(1.2, 1.12, 0.92), clamp(disc - cut, 0.0, 1.0));
      }
      vec2 uv = d.xz / (h + 0.2) * vec2(0.13, 0.3) + vec2(uTime * 0.0032, 0.0);
      float n = texture2D(uCloud, uv).r * 0.7 + texture2D(uCloud, uv * 2.7 + 0.37).r * 0.3;
      float cover = smoothstep(0.52, 0.78, n) * smoothstep(0.03, 0.16, d.y) * (1.0 - smoothstep(0.55, 0.95, d.y));
      vec3 cloud = mix(uCloudShade, uCloudLit, clamp(smoothstep(0.55, 0.85, n) * 0.25 + pow(sd, 3.0) * 0.9, 0.0, 1.0));
      col = mix(col, cloud, cover * 0.75);
      col = mix(uHaze, col, smoothstep(-0.01, 0.09, d.y));
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
sky.frustumCulled = false;
sky.renderOrder = 10;
scene.add(sky);

/* ---------- hills: three silhouette layers that fade into the haze ---------- */
function makeHills(z, base, amplitude, color, seed, parallax) {
  const width = 1600, steps = 160;
  const broad = makeNoise(16, seed), detail = makeNoise(64, seed + 7);
  const positions = new Float32Array((steps + 1) * 6), colors = new Float32Array((steps + 1) * 6), indices = [];
  const top = new THREE.Color(color), foot = scene.fog.color;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps, x = -width / 2 + width * u;
    const h = base + amplitude * Math.max(0, (broad(u, 0.3) * 0.8 + detail(u, 0.7) * 0.2 - 0.28) * 1.7);
    positions.set([x, h, z, x, -8, z], i * 6);
    colors.set([top.r, top.g, top.b, foot.r, foot.g, foot.b], i * 6);
    if (i < steps) { const k = i * 2; indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setIndex(indices);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
  mesh.userData.parallax = parallax;
  scene.add(mesh);
  return mesh;
}
const hills = [
  makeHills(-640, 34, 74, 0x7e79b0, 5, 0.985),
  makeHills(-520, 18, 52, 0x555b96, 19, 0.965),
  makeHills(-420, 7, 30, 0x39466f, 31, 0.93),
];

/* ---------- road and verges ---------- */
const ROAD_LENGTH = 380, ROAD_CENTRE_Z = -150;
const roadTextures = makeRoadTextures();
const roadNormal = makeNormalTexture(256, 2.2, 91);
roadTextures.map.anisotropy = roadTextures.roughnessMap.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
roadTextures.map.repeat.set(1, ROAD_LENGTH / ROAD_TILE);
roadTextures.roughnessMap.repeat.set(1, ROAD_LENGTH / ROAD_TILE);
roadNormal.repeat.set(ROAD_HALF * 2 / 2.5, ROAD_LENGTH / 2.5);
const road = new THREE.Mesh(
  new THREE.PlaneGeometry(ROAD_HALF * 2, ROAD_LENGTH).rotateX(-Math.PI / 2).translate(0, 0, ROAD_CENTRE_Z),
  new THREE.MeshStandardMaterial({
    map: roadTextures.map, roughnessMap: roadTextures.roughnessMap, roughness: 1, metalness: 0,
    normalMap: roadNormal, normalScale: new THREE.Vector2(0.32, 0.32), envMap, envMapIntensity: 0.55,
  }),
);
road.receiveShadow = true;
scene.add(road);

const GROUND_TILE = 14;
const groundMap = makeGroundTexture();
groundMap.repeat.set(900 / GROUND_TILE, 700 / GROUND_TILE);
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 700).rotateX(-Math.PI / 2).translate(0, -0.05, -300),
  new THREE.MeshStandardMaterial({ map: groundMap, roughness: 1, envMapIntensity: 0.3 }),
);
ground.receiveShadow = true;
scene.add(ground);

/* ---------- median barrier, guard rails, lamp posts ---------- */
const solid = (color, roughness = 0.8, metalness = 0, extra) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
const scrollers = [];   // evenly spaced scenery only has to slide by (scroll mod spacing)

function addRow(geometry, material, spacing, placements, { from = 26, to = -300, shadow = false } = {}) {
  const per = Math.ceil((from - to) / spacing) + 1;
  const mesh = new THREE.InstancedMesh(geometry, material, per * placements.length);
  let k = 0;
  for (const { x, y = 0, turn = 0, offset = 0 } of placements) {
    for (let i = 0; i < per; i++) mesh.setMatrixAt(k++, _m.makeRotationY(turn).setPosition(x, y, from - offset - i * spacing));
  }
  mesh.frustumCulled = false;
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.userData.spacing = spacing;
  scene.add(mesh);
  scrollers.push(mesh);
  return mesh;
}

{
  const profile = [[-0.3, 0], [-0.3, 0.1], [-0.15, 0.3], [-0.1, 0.8], [0.1, 0.8], [0.15, 0.3], [0.3, 0.1], [0.3, 0]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const barrier = new THREE.Mesh(
    new THREE.ExtrudeGeometry(new THREE.Shape(profile), { depth: 360, bevelEnabled: false }).translate(0, 0, -320),
    solid(0xdcd8cc, 0.85),
  );
  barrier.castShadow = barrier.receiveShadow = true;
  scene.add(barrier);
  addRow(new THREE.BoxGeometry(0.215, 0.56, 0.05).translate(0, 0.53, 0), solid(0x9ba09c, 0.9), 4, [{ x: 0 }]);
  addRow(new THREE.BoxGeometry(0.07, 0.09, 0.14).translate(0, 0.85, 0), solid(0xffc977, 0.4, 0, { emissive: 0xffa24a, emissiveIntensity: 1.6 }), 8, [{ x: 0, offset: 2 }]);

  const steel = solid(0xc9d0d4, 0.4, 0.7);
  const edge = ROAD_HALF + 0.3;
  addRow(new THREE.BoxGeometry(0.09, 0.78, 0.09).translate(0, 0.39, 0), steel, 4, [{ x: -edge }, { x: edge }], { shadow: true });
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 360), steel);
    rail.position.set(side * (edge - 0.06), 0.62, -140);
    rail.castShadow = rail.receiveShadow = true;
    scene.add(rail);
  }

  const pole = merge([
    cylPart(0.07, 0.13, 6.4, 8, 0, 3.2, 0, 0x6c7c86),
    limbPart([0, 6.3, 0], [1.7, 6.62, 0], 0.06, 0.045, 0x6c7c86, 6),
    boxPart(0.56, 0.16, 0.3, 1.86, 6.62, 0, 0x6c7c86),
    cylPart(0.16, 0.2, 0.3, 8, 0, 0.15, 0, 0x8c9aa0),
  ]);
  const lampX = ROAD_HALF + 0.95;
  const lamps = [{ x: -lampX }, { x: lampX, turn: Math.PI, offset: 18 }];
  addRow(pole, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.45 }), 36, lamps, { shadow: true });
  addRow(new THREE.BoxGeometry(0.42, 0.08, 0.24).translate(1.88, 6.5, 0), solid(0xfff0cf, 0.3, 0, { emissive: 0xffc77f, emissiveIntensity: 3.5 }), 36, lamps);

  // a pool of lamplight on the tarmac under every lamp
  const poolTexture = (() => {
    const size = 64, data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const r = Math.hypot(((x + 0.5) / size) * 2 - 1, ((y + 0.5) / size) * 2 - 1), i = (y * size + x) * 4;
        data[i] = 255; data[i + 1] = 206; data[i + 2] = 140;
        data[i + 3] = 255 * Math.pow(Math.max(0, 1 - r), 2.2);
      }
    }
    return dataTexture(data, size);
  })();
  addRow(
    new THREE.PlaneGeometry(11, 14).rotateX(-Math.PI / 2).translate(0, 0.03, 0),
    new THREE.MeshBasicMaterial({ map: poolTexture, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
    36, [{ x: -lampX + 1.88 }, { x: lampX - 1.88, offset: 18 }],
  );
}

/* ---------- trees, bushes and wildflowers (recycled as they pass) ---------- */
const TRUNK = 0x7b5847;
const crown = (detailed) => (r, x, y, z, color) => tinted(new THREE.IcosahedronGeometry(r, detailed ? 1 : 0).translate(x, y, z), color);
function oakGeometry(detailed) {
  const blob = crown(detailed);
  if (!detailed) return merge([cylPart(0.16, 0.2, 1.6, 4, 0, 0.8, 0, TRUNK), blob(1.6, 0, 2.6, 0, 0x8fbb5c)]);
  return merge([
    cylPart(0.13, 0.22, 1.9, 7, 0, 0.95, 0, TRUNK),
    blob(1.2, 0, 2.6, 0, 0x88b556), blob(0.9, 0.86, 2.3, 0.25, 0x74a457), blob(0.86, -0.8, 2.4, -0.25, 0xa9c862), blob(0.74, 0.1, 3.45, 0.1, 0xb4cf6a),
  ]);
}
function poplarGeometry(detailed) {
  return merge([
    cylPart(0.1, 0.16, 1.3, 5, 0, 0.65, 0, TRUNK),
    tinted(new THREE.IcosahedronGeometry(0.86, detailed ? 1 : 0).scale(1, 2.5, 1).translate(0, 3.1, 0), 0x9cc25c),
  ]);
}
function pineGeometry(detailed) {
  const cone = (r, h, y, seg) => cylPart(0, r, h, seg, 0, y, 0, 0x4c8c70);
  const parts = [cylPart(0.12, 0.18, 1.2, 5, 0, 0.6, 0, TRUNK)];
  if (detailed) parts.push(cone(1.35, 1.7, 1.9, 9), cone(1.06, 1.55, 2.85, 9), cone(0.74, 1.35, 3.75, 9));
  else parts.push(cone(1.25, 3.5, 2.6, 5));
  return merge(parts);
}
function blossomGeometry(detailed) {
  const blob = crown(detailed), bark = 0x6e4f48;
  if (!detailed) return merge([cylPart(0.14, 0.18, 1.4, 4, 0, 0.7, 0, bark), blob(1.45, 0, 2.4, 0, 0xf5bfcf)]);
  return merge([
    cylPart(0.11, 0.2, 1.7, 7, 0, 0.85, 0, bark), limbPart([0, 1.2, 0], [0.55, 2.0, 0.1], 0.07, 0.05, bark, 5),
    blob(1.05, 0, 2.45, 0, 0xf6c1d0), blob(0.8, 0.82, 2.25, 0.2, 0xfdebe8), blob(0.74, -0.78, 2.3, -0.2, 0xef9fba), blob(0.66, 0.05, 3.15, 0.05, 0xfbd2dd),
  ]);
}

const foliageMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, flatShading: true, envMapIntensity: 0.35 });
const TREE_SPAN = 330, TREE_COUNT = 134, BUSH_SPAN = 190, BUSH_COUNT = 90, FLOWER_SPAN = 170, FLOWER_COUNT = 230;
const TINTS = [new THREE.Color(1, 1, 1), new THREE.Color(1.07, 1.03, 0.9), new THREE.Color(0.9, 1.02, 1.0), new THREE.Color(1.02, 0.98, 0.95)];

function makeScatter(geometry, capacity, shadow) {
  const mesh = new THREE.InstancedMesh(geometry, foliageMaterial, capacity);
  for (let i = 0; i < capacity; i++) mesh.setColorAt(i, TINTS[0]);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.castShadow = shadow;
  mesh.receiveShadow = false;
  scene.add(mesh);
  return mesh;
}
const treeMeshes = [oakGeometry, poplarGeometry, pineGeometry, blossomGeometry].map((build) => [
  makeScatter(build(true), TREE_COUNT, true),
  makeScatter(build(false), TREE_COUNT, false),
]);
const pickTint = () => TINTS[(Math.random() * TINTS.length) | 0];
const trees = Array.from({ length: TREE_COUNT }, (_, i) => {
  const r = Math.random(), side = i % 2 ? 1 : -1;
  return {
    x: side * (ROAD_HALF + 3.4 + Math.pow(Math.random(), 1.6) * 36),
    z0: (i / TREE_COUNT) * TREE_SPAN + rand(-3, 3),
    scale: rand(0.8, 1.45), rot: rand(0, 6.28),
    variant: r < 0.36 ? 0 : r < 0.55 ? 1 : r < 0.74 ? 2 : 3,
    tint: pickTint(),
  };
});

const bushGeometry = (() => {
  const parts = [tinted(new THREE.IcosahedronGeometry(0.55, 0).scale(1.25, 0.72, 1).translate(0, 0.3, 0), 0x7fa65a)];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, color = i % 3 ? 0xffd2dc : 0xfff4cc;
    parts.push(tinted(new THREE.TetrahedronGeometry(0.09).translate(Math.cos(a) * 0.5, 0.55 + (i % 4) * 0.05, Math.sin(a) * 0.4), color));
  }
  return merge(parts);
})();
/** A tuft of grass with little wildflowers. */
const flowerGeometry = (() => {
  const parts = [], petals = [0xffffff, 0xffcf3f, 0xff93ad, 0xbf9cff, 0xffffff];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.39996, r = 0.14 + (i % 5) * 0.13, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.16 + (i % 3) * 0.08;
    parts.push(tinted(new THREE.CircleGeometry(0.085, 6).rotateX(0.55 - Math.PI / 2).translate(x, h, z), petals[i % 5]));
    parts.push(boxPart(0.014, h, 0.014, x, h / 2, z, 0x6a9a48));
  }
  for (let i = 0; i < 7; i++) {
    const a = i * 1.9, r = 0.1 + (i % 3) * 0.14;
    parts.push(tinted(new THREE.ConeGeometry(0.035, 0.34, 3).translate(Math.cos(a) * r, 0.15, Math.sin(a) * r), 0x80b152));
  }
  return merge(parts);
})();
const bushMesh = makeScatter(bushGeometry, BUSH_COUNT, false);
const flowerMesh = makeScatter(flowerGeometry, FLOWER_COUNT, false);
const verge = (count, span, near, far, small, big) => Array.from({ length: count }, (_, i) => ({
  x: (i % 2 ? 1 : -1) * (ROAD_HALF + near + Math.random() * far),
  z0: (i / count) * span + rand(-2, 2),
  scale: rand(small, big), rot: rand(0, 6.28), tint: pickTint(),
}));
const bushes = verge(BUSH_COUNT, BUSH_SPAN, 1.8, 9, 0.45, 1.15);
const flowers = verge(FLOWER_COUNT, FLOWER_SPAN, 0.6, 11, 0.8, 1.6);

function placeScatter(mesh, item, z) {
  _m.compose(_p.set(item.x, 0, z), _q.setFromAxisAngle(UP, item.rot), _s.setScalar(item.scale));
  mesh.setMatrixAt(mesh.count, _m);
  mesh.setColorAt(mesh.count, item.tint);
  mesh.count++;
}
const flush = (mesh) => { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; };

function updateScatter() {
  for (let v = 0; v < treeMeshes.length; v++) treeMeshes[v][0].count = treeMeshes[v][1].count = 0;
  for (let i = 0; i < trees.length; i++) {
    const t = trees[i], z = wrap(t.z0 + scroll, TREE_SPAN) - (TREE_SPAN - 26);
    placeScatter(treeMeshes[t.variant][z < -72 ? 1 : 0], t, z);
  }
  for (let v = 0; v < treeMeshes.length; v++) { flush(treeMeshes[v][0]); flush(treeMeshes[v][1]); }
  bushMesh.count = flowerMesh.count = 0;
  for (let i = 0; i < bushes.length; i++) placeScatter(bushMesh, bushes[i], wrap(bushes[i].z0 + scroll, BUSH_SPAN) - (BUSH_SPAN - 20));
  for (let i = 0; i < flowers.length; i++) placeScatter(flowerMesh, flowers[i], wrap(flowers[i].z0 + scroll, FLOWER_SPAN) - (FLOWER_SPAN - 18));
  flush(bushMesh);
  flush(flowerMesh);
}

/* ---------- pre-dawn mist lying over the fields ---------- */
const MIST_COUNT = 30, MIST_SPAN = 300;
const mistMesh = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({ color: 0x8e8ac0, map: makeMistTexture(), transparent: true, opacity: 0.5, depthWrite: false }),
  MIST_COUNT,
);
mistMesh.frustumCulled = false;
scene.add(mistMesh);
const mist = Array.from({ length: MIST_COUNT }, (_, i) => ({
  x: (i % 2 ? 1 : -1) * (ROAD_HALF + 12 + Math.random() * 38), y: rand(0.5, 1.5),
  z0: (i / MIST_COUNT) * MIST_SPAN, w: rand(14, 30), h: rand(2.2, 4),
}));
function updateMist() {
  for (let i = 0; i < MIST_COUNT; i++) {
    const m = mist[i];
    _m.makeScale(m.w, m.h, 1).setPosition(m.x, m.y, wrap(m.z0 + scroll, MIST_SPAN) - (MIST_SPAN - 16));
    mistMesh.setMatrixAt(i, _m);
  }
  mistMesh.instanceMatrix.needsUpdate = true;
}

/* ---------- western landmarks: windmills and a barn far out in the fields ---------- */
const LANDMARK_SPAN = 560;
const propMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
function makeWindmill() {
  const wood = 0x8d6b5f, group = new THREE.Group(), parts = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) parts.push(limbPart([sx * 1.35, 0, sz * 1.35], [sx * 0.25, 7, sz * 0.25], 0.2, 0.14, wood, 5));
  for (const [y, r] of [[2.3, 0.9], [4.7, 0.58]]) {
    parts.push(boxPart(r * 2, 0.18, 0.18, 0, y, r, wood), boxPart(r * 2, 0.18, 0.18, 0, y, -r, wood), boxPart(0.18, 0.18, r * 2, r, y, 0, wood), boxPart(0.18, 0.18, r * 2, -r, y, 0, wood));
  }
  parts.push(boxPart(0.7, 0.35, 0.7, 0, 7.1, 0, wood), boxPart(0.06, 0.6, 1.2, 0, 7.5, -1.1, 0xc8705a));
  group.add(new THREE.Mesh(merge(parts), propMaterial));
  const blades = [tinted(new THREE.CylinderGeometry(0.2, 0.2, 0.24, 8).rotateX(Math.PI / 2), 0x74606a)];
  for (let k = 0; k < 12; k++) blades.push(tinted(new THREE.BoxGeometry(0.3, 1.2, 0.04).translate(0, 0.98, 0).rotateZ((k * Math.PI) / 6), 0xbfa49a));
  const rotor = new THREE.Mesh(merge(blades), propMaterial);
  rotor.position.set(0, 7.5, 0.45);
  group.add(rotor);
  group.userData.rotor = rotor;
  return group;
}
function makeBarn() {
  const roof = new THREE.Shape([new THREE.Vector2(-4, 3.35), new THREE.Vector2(0, 5.8), new THREE.Vector2(4, 3.35)]);
  return new THREE.Mesh(merge([
    boxPart(7.2, 3.4, 9, 0, 1.7, 0, 0xb8644f),
    tinted(new THREE.ExtrudeGeometry(roof, { depth: 9.6, bevelEnabled: false }).translate(0, 0, -4.8), 0x6f546a),
    boxPart(2.4, 2.5, 0.12, 0, 1.25, 4.55, 0xf0ddc2), boxPart(0.14, 2.5, 0.14, 0, 1.25, 4.6, 0xb8644f),
    boxPart(0.9, 0.9, 0.12, 0, 4.2, 4.85, 0xf0ddc2),
  ]), propMaterial);
}
const landmarks = [
  { object: makeWindmill(), x: -33, z0: 420 },
  { object: makeBarn(), x: -46, z0: 180 },
  { object: makeWindmill(), x: 44, z0: 300 },
  { object: makeBarn(), x: 56, z0: 40 },
  { object: makeWindmill(), x: -52, z0: 40 },
];
for (const l of landmarks) scene.add(l.object);

function updateScenery(dt) {
  for (let i = 0; i < scrollers.length; i++) scrollers[i].position.z = scroll % scrollers[i].userData.spacing;
  const offset = scroll / ROAD_TILE;
  roadTextures.map.offset.y = roadTextures.roughnessMap.offset.y = offset % 1;
  roadNormal.offset.y = (scroll / 2.5) % 1;
  groundMap.offset.y = (scroll / GROUND_TILE) % 1;
  updateScatter();
  updateMist();
  for (let i = 0; i < landmarks.length; i++) {
    const l = landmarks[i];
    l.object.position.set(l.x, 0, wrap(l.z0 + scroll, LANDMARK_SPAN) - (LANDMARK_SPAN - 40));
    if (l.object.userData.rotor) l.object.userData.rotor.rotation.z += dt * 0.8;
  }
  worldTime += dt;
  skyUniforms.uTime.value = worldTime;
}

/* ---------- hoof dust (pooled points) ---------- */
const DUST_MAX = 240;
const dust = {
  position: new Float32Array(DUST_MAX * 3), velocity: new Float32Array(DUST_MAX * 3),
  life: new Float32Array(DUST_MAX), ttl: new Float32Array(DUST_MAX),
  size: new Float32Array(DUST_MAX), alpha: new Float32Array(DUST_MAX), next: 0,
};
const dustGeometry = new THREE.BufferGeometry();
for (const [name, array, items] of [['position', dust.position, 3], ['aSize', dust.size, 1], ['aAlpha', dust.alpha, 1]]) {
  dustGeometry.setAttribute(name, new THREE.BufferAttribute(array, items).setUsage(THREE.DynamicDrawUsage));
}
const dustUniforms = { uColor: { value: new THREE.Color(0x9aa3c8) }, uScale: { value: 600 } };
const dustPoints = new THREE.Points(dustGeometry, new THREE.ShaderMaterial({
  uniforms: dustUniforms, transparent: true, depthWrite: false,
  vertexShader: /* glsl */`
    attribute float aSize; attribute float aAlpha;
    uniform float uScale;
    varying float vAlpha;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = aSize * uScale / max(0.5, -mv.z);
      vAlpha = aAlpha * smoothstep(1.2, 3.5, -mv.z);
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 uColor;
    varying float vAlpha;
    void main() {
      float a = smoothstep(0.5, 0.06, length(gl_PointCoord - 0.5)) * vAlpha;
      if (a < 0.004) discard;
      gl_FragColor = vec4(uColor, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
dustPoints.frustumCulled = false;
scene.add(dustPoints);

function emitDust(x, y, z, count, spread, forward, size = 1) {
  for (let n = 0; n < count; n++) {
    const i = dust.next, j = i * 3;
    dust.next = (dust.next + 1) % DUST_MAX;
    dust.position[j] = x + rand(-0.12, 0.12) * spread;
    dust.position[j + 1] = y + rand(0.02, 0.14);
    dust.position[j + 2] = z + rand(-0.12, 0.12) * spread;
    dust.velocity[j] = rand(-0.6, 0.6) * spread;
    dust.velocity[j + 1] = rand(0.3, 1.0) * spread;
    dust.velocity[j + 2] = forward * rand(0.2, 0.5);
    dust.life[i] = dust.ttl[i] = rand(0.45, 0.85) * size;
    dust.size[i] = rand(0.14, 0.28) * size;
  }
}
function updateDust(dt) {
  for (let i = 0; i < DUST_MAX; i++) {
    if (dust.life[i] <= 0) { dust.alpha[i] = 0; continue; }
    const j = i * 3;
    dust.life[i] -= dt;
    dust.velocity[j + 2] = damp(dust.velocity[j + 2], speed * 0.8, 2.2, dt);  // left behind on the road
    dust.velocity[j + 1] *= 1 - dt * 1.4;
    dust.position[j] += dust.velocity[j] * dt;
    dust.position[j + 1] += dust.velocity[j + 1] * dt;
    dust.position[j + 2] += dust.velocity[j + 2] * dt;
    dust.size[i] += dt * 0.55;
    const k = Math.max(0, dust.life[i] / dust.ttl[i]);
    dust.alpha[i] = k * 0.34;
  }
  dustGeometry.attributes.position.needsUpdate = true;
  dustGeometry.attributes.aSize.needsUpdate = true;
  dustGeometry.attributes.aAlpha.needsUpdate = true;
}
function clearDust() { dust.life.fill(0); dust.alpha.fill(0); dustGeometry.attributes.aAlpha.needsUpdate = true; }

/* ---------- post-processing: speed blur, subtle bloom, tone mapping, FXAA (vignette is CSS) ---------- */
// Blurs outward from where the road vanishes; on a crash it also splits the colours for a moment.
const SpeedShader = {
  uniforms: { tDiffuse: { value: null }, uCenter: { value: new THREE.Vector2(0.5, 0.66) }, uStrength: { value: 0 }, uPulse: { value: 0 } },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform vec2 uCenter;
    uniform float uStrength, uPulse;
    varying vec2 vUv;
    void main() {
      vec2 d = vUv - uCenter;
      vec4 color = texture2D(tDiffuse, vUv);
      float amount = uStrength * smoothstep(0.2, 0.72, length(d * vec2(1.0, 0.8))) + uPulse * 0.6;
      if (amount > 0.002) {
        vec3 sum = color.rgb;
        for (int i = 1; i <= 5; i++) sum += texture2D(tDiffuse, vUv - d * amount * 0.016 * float(i)).rgb;
        color.rgb = sum / 6.0;
      }
      if (uPulse > 0.002) {
        color.r = mix(color.r, texture2D(tDiffuse, vUv + d * uPulse * 0.035).r, 0.85);
        color.b = mix(color.b, texture2D(tDiffuse, vUv - d * uPulse * 0.035).b, 0.85);
      }
      gl_FragColor = color;
    }`,
};
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const speedPass = new ShaderPass(SpeedShader);
composer.addPass(speedPass);
const bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.7, 0.85);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
const fxaaPass = new ShaderPass(FXAAShader);
composer.addPass(fxaaPass);
