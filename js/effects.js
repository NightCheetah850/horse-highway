'use strict';

/* =====================================================================
   EFFECTS — rushing wind, leaves on the breeze, birds, balloons and impacts
   ===================================================================== */

/** Soft round glow, for flashes and lamps. */
function makeGlowTexture() {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot((x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = 255 * Math.pow(Math.max(0, 1 - r), 2);
    }
  }
  return dataTexture(data, size);
}
const glowTexture = makeGlowTexture();

/* ---------- air rushing past the horse: soft streaks that part around it and trail behind ---------- */
const RIBBONS = 34, RIBBON_SEGMENTS = 14;
const ribbons = Array.from({ length: RIBBONS }, (_, i) => ({
  side: i % 2 ? 1 : -1, wide: i >= 18, off: 0, y: 0, head: 0, length: 0, width: 0, phase: 0, rate: 1,
}));
function respawnRibbon(r, first) {
  r.off = r.wide ? rand(1.5, 4) : rand(0.55, 1);
  r.y = r.wide ? rand(0.6, 3.4) : rand(0.7, 2.1);
  r.head = first ? rand(-14, 4) : rand(-17, -7);
  r.length = r.wide ? rand(2.6, 5.5) : rand(2, 3.6);
  r.width = r.wide ? rand(0.022, 0.044) : rand(0.017, 0.032);
  r.phase = rand(0, 6.28);
  r.rate = rand(0.8, 1.2);
}
for (const r of ribbons) respawnRibbon(r, true);
// three vertices across, clear at both edges, so each streak is soft rather than a drawn line
const ribbonPositions = new Float32Array(RIBBONS * (RIBBON_SEGMENTS + 1) * 9);
const ribbonAlpha = new Float32Array(RIBBONS * (RIBBON_SEGMENTS + 1) * 3);
const ribbonGeometry = new THREE.BufferGeometry();
ribbonGeometry.setAttribute('position', new THREE.BufferAttribute(ribbonPositions, 3).setUsage(THREE.DynamicDrawUsage));
ribbonGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(ribbonAlpha, 1).setUsage(THREE.DynamicDrawUsage));
{
  const index = [];
  for (let i = 0; i < RIBBONS; i++) {
    for (let k = 0; k < RIBBON_SEGMENTS; k++) {
      const a = (i * (RIBBON_SEGMENTS + 1) + k) * 3;
      for (const j of [0, 1]) index.push(a + j, a + j + 1, a + j + 3, a + j + 3, a + j + 1, a + j + 4);
    }
  }
  ribbonGeometry.setIndex(index);
}
const ribbonMaterial = new THREE.ShaderMaterial({
  uniforms: { uOpacity: { value: 0 } },
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  vertexShader: /* glsl */`
    attribute float aAlpha;
    varying float vAlpha;
    void main() { vAlpha = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform float uOpacity;
    varying float vAlpha;
    void main() {
      gl_FragColor = vec4(0.62, 0.72, 1.05, vAlpha * uOpacity);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const windRibbons = new THREE.Mesh(ribbonGeometry, ribbonMaterial);
windRibbons.frustumCulled = false;
windRibbons.renderOrder = 5;
scene.add(windRibbons);

function updateWind(dt) {
  const strength = smooth(MENU_SPEED - 10, BASE_SPEED, speed);
  windRibbons.visible = strength > 0.02;
  if (!windRibbons.visible) return;
  ribbonMaterial.uniforms.uOpacity.value = strength;
  const cx = camera.position.x, cy = camera.position.y;
  let v = 0;
  for (let i = 0; i < RIBBONS; i++) {
    const r = ribbons[i];
    r.head += (speed * 0.85 + 6) * r.rate * dt;
    if (r.head - r.length > 4) respawnRibbon(r, false);
    for (let k = 0; k <= RIBBON_SEGMENTS; k++) {
      const u = k / RIBBON_SEGMENTS, z = r.head - r.length * u;
      let off = r.off, y = r.y;
      if (!r.wide) {          // part around the horse, then draw in behind its tail
        off += 0.2 * Math.exp(-((z - 0.1) ** 2) / 2.4) - 0.22 * smooth(1.2, 4, z);
        y -= 0.15 * smooth(1.2, 4, z);
      }
      const x = player.x + r.side * off;
      const vx = cx - x, vy = cy - y, taper = Math.sin(Math.PI * (u * 0.92 + 0.04));
      const half = (r.width * taper) / (Math.hypot(vx, vy) || 1);       // width turned toward the camera
      const sx = -vy * half, sy = vx * half;
      ribbonPositions[v] = x + sx; ribbonPositions[v + 1] = y + sy; ribbonPositions[v + 2] = z;
      ribbonPositions[v + 3] = x; ribbonPositions[v + 4] = y; ribbonPositions[v + 5] = z;
      ribbonPositions[v + 6] = x - sx; ribbonPositions[v + 7] = y - sy; ribbonPositions[v + 8] = z;
      const fade = smooth(-15, -7, z) * (1 - smooth(1.8, 4, z));
      ribbonAlpha[v / 3 + 1] = taper * fade * (r.wide ? 0.5 : 0.62);      // the edges stay at zero
      v += 9;
    }
  }
  ribbonGeometry.attributes.position.needsUpdate = true;
  ribbonGeometry.attributes.aAlpha.needsUpdate = true;
}

/* ---------- leaves and blossom petals carried on the breeze ---------- */
function makeLeafTexture() {
  const size = 64, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  g.translate(32, 32);
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(-27, 0);
  g.quadraticCurveTo(-6, -27, 29, 0);
  g.quadraticCurveTo(-6, 27, -27, 0);
  g.fill();
  g.strokeStyle = '#b9b9b9';
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(-31, 0); g.lineTo(20, 0);
  for (const x of [-12, 0, 12]) { g.moveTo(x - 3, 0); g.lineTo(x + 6, -9); g.moveTo(x - 3, 0); g.lineTo(x + 6, 9); }
  g.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
const LEAVES = 150;
const LEAF_GREENS = [0x9fe0a8, 0x8fd88a, 0xd6e890, 0xf1d88c, 0xe9aa8a].map((c) => new THREE.Color(c));
const PETALS = [0xffc4d6, 0xffe8ee, 0xffa9c4].map((c) => new THREE.Color(c));
const leafMesh = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(0.25, 0.17),
  new THREE.MeshStandardMaterial({ map: makeLeafTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.7, emissive: 0x3c4a44, envMap, envMapIntensity: 0.8 }),
  LEAVES,
);
leafMesh.frustumCulled = false;
scene.add(leafMesh);
const leaves = Array.from({ length: LEAVES }, (_, i) => ({
  petal: i % 3 === 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, stir: 0, scale: 1, phase: rand(0, 6.28),
  turn: new THREE.Euler(), spin: new THREE.Vector3(),
}));
function respawnLeaf(leaf, i, z, around) {
  const near = Math.random() < 0.65;
  Object.assign(leaf, {
    x: around + (near ? rand(-4.5, 4.5) : rand(-13, 13)), y: rand(0.15, near ? 3.6 : 6), z,
    vx: rand(-1.4, 0.2), vy: rand(-0.4, 0.5), vz: rand(-1.5, 1.5), stir: 0,
    scale: leaf.petal ? rand(0.55, 0.8) : rand(0.75, 1.35),
  });
  leaf.turn.set(rand(0, 6.28), rand(0, 6.28), rand(0, 6.28));
  leaf.spin.set(rand(-5, 5), rand(-4, 4), rand(-5, 5));
  const colors = leaf.petal ? PETALS : LEAF_GREENS;
  leafMesh.setColorAt(i, colors[(Math.random() * colors.length) | 0]);
  leafMesh.instanceColor.needsUpdate = true;
}
leaves.forEach((leaf, i) => respawnLeaf(leaf, i, rand(-55, 6), laneCenter(-1, 1)));

function updateLeaves(dt) {
  const wind = -0.8 - 0.7 * Math.sin(worldTime * 0.41) - 0.35 * Math.sin(worldTime * 1.3);
  for (let i = 0; i < LEAVES; i++) {
    const l = leaves[i];
    l.vx += (wind - l.vx) * Math.min(1, 1.6 * dt);
    l.vy += (-0.35 + 1.25 * Math.sin(worldTime * 2.1 + l.phase) - l.vy) * Math.min(1, 1.8 * dt);
    l.x += l.vx * dt;
    l.y += l.vy * dt;
    l.z += (speed * 0.82 + l.vz) * dt;
    if (l.y < 0.05) { l.y = 0.05; l.vy = rand(0.6, 1.8); }
    const dx = l.x - player.x;
    if (Math.abs(dx) < 1.15 && l.z > -1.2 && l.z < 2 && l.y < 1.6) {     // the horse stirs up what it passes
      l.vx += Math.sign(dx) * 10 * dt;
      l.vy += 13 * dt;
      l.stir = 1;
    }
    l.stir *= Math.exp(-2 * dt);
    const whirl = dt * (1 + l.stir * 2.5);
    l.turn.x += l.spin.x * whirl;
    l.turn.y += l.spin.y * whirl;
    l.turn.z += l.spin.z * whirl;
    if (l.z > 8.5 || l.x < -32 || l.x > 16) respawnLeaf(l, i, rand(-62, -24), player.x);
    const lens = Math.hypot(l.x - camera.position.x, l.y - camera.position.y, l.z - camera.position.z);
    _m.compose(_p.set(l.x, l.y, l.z), _q.setFromEuler(l.turn), _s.setScalar(l.scale * smooth(1.6, 4.5, lens)));
    leafMesh.setMatrixAt(i, _m);
  }
  leafMesh.instanceMatrix.needsUpdate = true;
}

/* ---------- fireflies drifting over the verge ---------- */
function makePoints(count, color, additive) {
  const data = { position: new Float32Array(count * 3), size: new Float32Array(count), alpha: new Float32Array(count) };
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(data.size, 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(data.alpha, 1).setUsage(THREE.DynamicDrawUsage));
  const material = dustPoints.material.clone();
  material.uniforms = { uColor: { value: color }, uScale: dustUniforms.uScale };
  if (additive) material.blending = THREE.AdditiveBlending;
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);
  data.points = points;
  data.update = () => { for (const name of ['position', 'aSize', 'aAlpha']) geometry.attributes[name].needsUpdate = true; };
  return data;
}
const MOTES = 90;
const motes = makePoints(MOTES, new THREE.Color(1.5, 2.1, 0.6), true);
for (let i = 0; i < MOTES; i++) {
  motes.position.set([laneCenter(-1, 1) + rand(-6, 6), rand(0.3, 4.5), rand(-26, 5)], i * 3);
  motes.size[i] = rand(0.035, 0.08);
}
function updateMotes(dt) {
  const p = motes.position;
  for (let i = 0; i < MOTES; i++) {
    const j = i * 3;
    p[j] += Math.sin(worldTime * 0.9 + i) * 0.25 * dt;
    p[j + 1] += Math.sin(worldTime * 1.3 + i * 1.7) * 0.2 * dt;
    p[j + 2] += speed * 0.3 * dt;
    if (p[j + 2] > 6) { p[j] = player.x + rand(-6, 6); p[j + 1] = rand(0.3, 4.5); p[j + 2] = rand(-28, -18); }
    motes.alpha[i] = 0.12 + 0.55 * Math.max(0, Math.sin(worldTime * 1.7 + i * 2.6));
  }
  motes.update();
}

/* ---------- a flock of early birds against the glow ---------- */
const BIRDS = 17;
const birdPositions = new Float32Array(BIRDS * 18);
const birdGeometry = new THREE.BufferGeometry();
birdGeometry.setAttribute('position', new THREE.BufferAttribute(birdPositions, 3).setUsage(THREE.DynamicDrawUsage));
const birdMesh = new THREE.Mesh(birdGeometry, new THREE.MeshBasicMaterial({ color: 0x1f2650, side: THREE.DoubleSide }));
birdMesh.frustumCulled = false;
scene.add(birdMesh);
const flock = { x: -34, y: 17, z: -62 };
const birds = Array.from({ length: BIRDS }, (_, i) => {
  const rank = Math.ceil(i / 2), side = i % 2 ? 1 : -1;
  return { along: -rank * 1.7 + rand(-0.6, 0.6), across: side * rank * 1.35 + rand(-0.5, 0.5), lift: rand(-0.7, 0.7), phase: rand(0, 6.28), rate: rand(7, 9) };
});
function updateBirds(dt) {
  const fx = 0.5, fz = -0.866, ax = 0.866, az = 0.5;              // flight direction and across it
  flock.x += fx * 8 * dt;
  flock.z += fz * 8 * dt;
  if (flock.z < -210 || flock.x > 80) Object.assign(flock, { x: rand(-55, -22), y: rand(13, 27), z: rand(-70, -45) });
  let v = 0;
  for (let i = 0; i < BIRDS; i++) {
    const b = birds[i], flap = Math.sin(worldTime * b.rate + b.phase);
    const x = flock.x + fx * b.along + ax * b.across, y = flock.y + b.lift + Math.sin(worldTime * 1.2 + b.phase) * 0.35;
    const z = flock.z + fz * b.along + az * b.across;
    const nose = [x + fx * 0.34, y, z + fz * 0.34], tail = [x - fx * 0.3, y, z - fz * 0.3];
    for (const s of [-1, 1]) {
      const reach = 1.05 * (1 - 0.18 * Math.abs(flap));
      birdPositions.set(nose, v);
      birdPositions.set(tail, v + 3);
      birdPositions.set([x + s * ax * reach - fx * 0.2, y + flap * 0.62, z + s * az * reach - fz * 0.2], v + 6);
      v += 9;
    }
  }
  birdGeometry.attributes.position.needsUpdate = true;
}

/* ---------- hot-air balloons, their burners glowing, drifting beyond the hills ---------- */
function makeBalloon(first, second) {
  const profile = [[0.9, 0], [2.2, 1.6], [3.6, 3.5], [4.3, 5.7], [4.05, 7.7], [3.0, 9.3], [1.5, 10.2], [0.02, 10.5]].map(([r, y]) => new THREE.Vector2(r, y));
  const envelope = new THREE.LatheGeometry(profile, 24).toNonIndexed();
  envelope.deleteAttribute('uv');
  const p = envelope.attributes.position, colors = new Float32Array(p.count * 3);
  const haze = new THREE.Color(PALETTE.haze), a = new THREE.Color(first).lerp(haze, 0.15).multiplyScalar(0.62), b = new THREE.Color(second).lerp(haze, 0.15).multiplyScalar(0.62);
  for (let t = 0; t < p.count; t += 3) {
    const cx = p.getX(t) + p.getX(t + 1) + p.getX(t + 2), cz = p.getZ(t) + p.getZ(t + 1) + p.getZ(t + 2);
    const stripe = Math.floor(((Math.atan2(cz, cx) + Math.PI) / (Math.PI * 2)) * 12) % 2;
    for (let k = 0; k < 3; k++) (stripe ? a : b).toArray(colors, (t + k) * 3);
  }
  envelope.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const parts = [envelope, boxPart(1.3, 0.95, 1.3, 0, -1.9, 0, 0xa87850)];
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) parts.push(limbPart([x * 0.55, -1.45, z * 0.55], [x * 0.68, 0.1, z * 0.68], 0.05, 0.05, 0x7d6a5c, 4));
  const mesh = new THREE.Mesh(merge(parts), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
  scene.add(mesh);
  return mesh;
}
const balloons = [
  { mesh: makeBalloon(0xf0837a, 0xfff0d8), x: -46, y: 40, z: -330, scale: 2.3, phase: 0 },
  { mesh: makeBalloon(0x55b6b0, 0xffd978), x: 52, y: 66, z: -390, scale: 2.0, phase: 2.1 },
  { mesh: makeBalloon(0xab8fdc, 0xffc3a0), x: 108, y: 34, z: -310, scale: 1.8, phase: 4.2 },
];
function updateBalloons() {
  for (let i = 0; i < balloons.length; i++) {
    const b = balloons[i];
    b.mesh.position.set(b.x + camera.position.x * 0.92 + Math.sin(worldTime * 0.05 + b.phase) * 8, b.y + Math.sin(worldTime * 0.23 + b.phase) * 2.2, b.z);
    b.mesh.scale.setScalar(b.scale);
    b.mesh.rotation.y = worldTime * 0.04 + b.phase;
  }
}

/* ---------- impacts: flying debris, sparks, a shock ring, a flash, hazard lamps ---------- */
const DEBRIS = 52;
const debrisMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.45, envMap }), DEBRIS);
debrisMesh.frustumCulled = false;
debrisMesh.castShadow = true;
scene.add(debrisMesh);
const debris = Array.from({ length: DEBRIS }, () => ({ life: 0, size: new THREE.Vector3(), position: new THREE.Vector3(), velocity: new THREE.Vector3(), turn: new THREE.Euler(), spin: new THREE.Vector3() }));
const SHARDS = [0xbfe4ff, 0xe9f6ff, 0xff4a3d, 0xd9d4cc, 0x3b3743].map((c) => new THREE.Color(c));   // glass, lamp, chrome, trim

const SPARKS = 60;
const sparks = makePoints(SPARKS, new THREE.Color(5, 3.1, 1.1), true);
const sparkData = Array.from({ length: SPARKS }, () => ({ life: 0, velocity: new THREE.Vector3() }));

const shockRing = new THREE.Mesh(new THREE.RingGeometry(0.89, 1, 56),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
const glowSprite = (color, size) => {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  sprite.scale.setScalar(size);
  sprite.visible = false;
  scene.add(sprite);
  return sprite;
};
const flashSprite = glowSprite(0xffe7b0, 1);
flashSprite.material.depthTest = false;
const hazardLamps = [glowSprite(0xffa31a, 0.95), glowSprite(0xffa31a, 0.95)];
shockRing.visible = false;
shockRing.renderOrder = 8;
scene.add(shockRing);
const impact = { age: 9, vehicle: null, hazardTime: 0 };

/** Everything that bursts out of the point of contact. */
function burstImpact(x, y, z, vehicle) {
  impact.age = 0;
  impact.vehicle = vehicle;
  impact.hazardTime = 0;
  shockRing.position.set(x, y, z);
  flashSprite.position.set(x, y, z);
  for (let i = 0; i < DEBRIS; i++) {
    const d = debris[i], chip = i < 20;
    d.life = rand(2.2, 4.5);
    d.position.set(x + rand(-0.3, 0.3), y + rand(-0.3, 0.4), z + rand(-0.1, 0.2));
    d.velocity.set(rand(-5.5, 5.5), rand(1.5, 8), rand(-1, 6.5));
    d.size.set(rand(0.05, 0.17), rand(0.012, 0.04), rand(0.04, 0.12));
    d.spin.set(rand(-14, 14), rand(-14, 14), rand(-14, 14));
    debrisMesh.setColorAt(i, chip ? vehicle.color : SHARDS[i % SHARDS.length]);
  }
  debrisMesh.instanceColor.needsUpdate = true;
  for (let i = 0; i < SPARKS; i++) {
    const s = sparkData[i];
    s.life = rand(0.18, 0.7);
    s.velocity.set(rand(-9, 9), rand(-2, 9), rand(-3, 9));
    sparks.position.set([x, y, z], i * 3);
    sparks.size[i] = rand(0.05, 0.13);
  }
}
function updateImpact(dt) {
  impact.age += dt;
  const t = impact.age;
  shockRing.visible = t < 0.45;
  if (shockRing.visible) {
    shockRing.scale.setScalar(0.3 + 2.7 * Math.sqrt(t / 0.45));
    shockRing.quaternion.copy(camera.quaternion);
    shockRing.material.opacity = 0.55 * (1 - t / 0.45) ** 2;
  }
  flashSprite.visible = t < 0.22;
  if (flashSprite.visible) {
    flashSprite.scale.setScalar(1.5 + t * 18);
    flashSprite.material.opacity = 1 - t / 0.22;
  }
  let flying = false;
  for (let i = 0; i < DEBRIS; i++) {
    const d = debris[i];
    let show = 0;
    if (d.life > 0) {
      flying = true;
      d.life -= dt;
      d.velocity.y -= GRAVITY * dt;
      d.position.addScaledVector(d.velocity, dt);
      if (d.position.y < d.size.y / 2) {              // bounce, then skid to rest on the road
        d.position.y = d.size.y / 2;
        d.velocity.y = d.velocity.y < -1.2 ? -d.velocity.y * 0.36 : 0;
        const grip = Math.min(1, 7 * dt);
        d.velocity.x -= d.velocity.x * grip;
        d.velocity.z += (speed - d.velocity.z) * grip;
        d.spin.multiplyScalar(Math.exp(-9 * dt));
        d.turn.x = damp(d.turn.x, Math.round(d.turn.x / Math.PI) * Math.PI, 12, dt);
        d.turn.z = damp(d.turn.z, Math.round(d.turn.z / Math.PI) * Math.PI, 12, dt);
      }
      d.turn.x += d.spin.x * dt; d.turn.y += d.spin.y * dt; d.turn.z += d.spin.z * dt;
      show = Math.min(1, Math.max(0, d.life * 2));
    }
    _m.compose(d.position, _q.setFromEuler(d.turn), _s.copy(d.size).multiplyScalar(show));
    debrisMesh.setMatrixAt(i, _m);
  }
  debrisMesh.instanceMatrix.needsUpdate = true;
  debrisMesh.visible = flying;                        // no draw call while there is nothing to show
  let glowing = false;
  for (let i = 0; i < SPARKS; i++) {
    const s = sparkData[i], j = i * 3;
    if (s.life <= 0) { sparks.alpha[i] = 0; continue; }
    glowing = true;
    s.life -= dt;
    s.velocity.y -= GRAVITY * 0.7 * dt;
    sparks.position[j] += s.velocity.x * dt;
    sparks.position[j + 1] = Math.max(0.03, sparks.position[j + 1] + s.velocity.y * dt);
    sparks.position[j + 2] += s.velocity.z * dt;
    sparks.alpha[i] = Math.min(1, s.life * 4);
  }
  sparks.update();
  sparks.points.visible = glowing;

  const v = impact.vehicle;
  if (v && v.active) {                                // the struck driver puts the hazards on
    impact.hazardTime += dt;
    const on = impact.hazardTime > 0.25 && impact.hazardTime % 0.72 < 0.4;
    for (let k = 0; k < 2; k++) {
      hazardLamps[k].visible = on;
      hazardLamps[k].position.set(v.x + (k ? 1 : -1) * (v.width / 2 - 0.2), v.height > 3 ? 0.98 : 0.95, v.z + v.length / 2 + 0.12);
    }
  }
}

function updateEffects(dt) {
  updateWind(dt);
  updateLeaves(dt);
  updateMotes(dt);
  updateBirds(dt);
  updateBalloons();
  updateImpact(dt);
}
/** Clears whatever a crash left in the air. */
function resetEffects() {
  impact.age = 9;
  impact.vehicle = null;
  for (const d of debris) d.life = 0;
  for (const s of sparkData) s.life = 0;
  for (const lamp of hazardLamps) lamp.visible = false;
  updateImpact(0);
}
resetEffects();
