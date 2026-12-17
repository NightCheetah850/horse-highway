'use strict';

/* =====================================================================
   PLAYER — horse, cowboy, steering and gallop
   ===================================================================== */

/* Both horse builders return the same interface:
   root, saddle (seat point), pitch (of the back), mouths[2], hooves[4], pose(phase). */

function makeGltfHorse(gltf, source) {
  const model = gltf.scene;
  let mesh = null;
  model.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
  const clip = gltf.animations[0];
  if (!mesh || !clip || !mesh.geometry.morphAttributes.position) return null;

  addSmoothMorphNormals(mesh.geometry);
  mesh.material = new THREE.MeshStandardMaterial({ color: 0xd9c8c2, vertexColors: true, roughness: 0.56, metalness: 0, envMap, envMapIntensity: 0.6 });
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  model.scale.setScalar(HORSE_SCALE);
  model.rotation.y = Math.PI;                  // the model faces +Z, we ride toward -Z
  model.position.z = -0.32;                    // centre the body on the collision box
  model.updateMatrixWorld(true);
  const toRoot = mesh.matrixWorld.clone();

  const root = new THREE.Group();
  root.add(model);
  const mixer = new THREE.AnimationMixer(model);
  const action = mixer.clipAction(clip);
  action.play();

  // Pick anchor vertices once (model units), then follow them through the gallop.
  const position = mesh.geometry.attributes.position;
  const best = (score) => {
    let index = 0, top = -Infinity;
    for (let i = 0; i < position.count; i++) {
      const s = score(position.getX(i), position.getY(i), position.getZ(i));
      if (s > top) { top = s; index = i; }
    }
    return index;
  };
  const nearest = (x, y, z) => best((a, b, c) => -((a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2));
  const ridge = (z0, z1) => best((x, y, z) => (Math.abs(x) < 4 && z > z0 && z < z1 ? y : -Infinity));
  const seat = ridge(4, 22), back = ridge(-40, -20), front = ridge(20, 36);
  const mouth = [nearest(-3.8, 127, 122), nearest(9.6, 128, 121)];
  const at = (index, target) => mesh.getVertexPosition(index, target).applyMatrix4(toRoot);
  const a = new THREE.Vector3(), b = new THREE.Vector3();

  const horse = {
    source, root, restPitch: 0, pitch: 0,
    saddle: new THREE.Vector3(),
    mouths: [new THREE.Vector3(), new THREE.Vector3()],
    hooves: [[-8, -35], [4, -10], [-5, 42], [5, 46]].map(([x, z]) => new THREE.Vector3(x, 0, z).applyMatrix4(toRoot)),
    pose(phase) {
      action.time = phase * clip.duration;
      mixer.update(0);
      at(seat, this.saddle);
      at(back, a); at(front, b);
      this.pitch = Math.atan2(b.y - a.y, a.z - b.z) - this.restPitch;
      at(mouth[0], this.mouths[0]);
      at(mouth[1], this.mouths[1]);
    },
  };
  let sum = 0;
  for (let i = 0; i < 15; i++) { horse.pose(i / 15); sum += horse.pitch; }
  horse.restPitch = sum / 15;
  horse.pose(0);
  return horse;
}

/** Fallback when no model can be loaded: primitives, galloping on sine waves. */
function makeProceduralHorse() {
  const coat = 0x9b5733, mane = 0x3c241b, dark = 0x2d201e;
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, envMap, envMapIntensity: 0.6 });
  const root = new THREE.Group(), body = new THREE.Group(), tail = new THREE.Group();
  root.add(body);
  const add = (parts, parent) => {
    const mesh = new THREE.Mesh(merge(parts), material);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  add([
    tinted(new THREE.CapsuleGeometry(0.3, 0.78, 6, 16).rotateX(Math.PI / 2).translate(0, 1.17, 0.06), coat),
    ballPart(0.33, 0, 1.19, -0.4, coat, 16, 12),
    ballPart(0.35, 0, 1.2, 0.5, coat, 16, 12),
    limbPart([0, 1.24, -0.5], [0, 1.88, -0.98], 0.25, 0.13, coat, 12),
    ballPart(0.14, 0, 1.87, -0.99, coat),
    limbPart([0, 1.87, -0.99], [0, 1.52, -1.38], 0.14, 0.085, coat, 10),
    ballPart(0.092, 0, 1.52, -1.38, dark),
    limbPart([-0.07, 1.96, -0.96], [-0.11, 2.14, -0.93], 0.05, 0.004, coat, 6),
    limbPart([0.07, 1.96, -0.96], [0.11, 2.14, -0.93], 0.05, 0.004, coat, 6),
    ballPart(0.024, -0.115, 1.83, -1.1, dark), ballPart(0.024, 0.115, 1.83, -1.1, dark),
    limbPart([0, 1.52, -0.42], [0, 2.04, -0.92], 0.075, 0.04, mane, 6),
    limbPart([0, 2.0, -0.98], [0, 1.86, -1.15], 0.05, 0.01, mane, 6),
  ], body);
  add([limbPart([0, 0, 0], [0, -0.24, 0.3], 0.06, 0.11, mane), limbPart([0, -0.24, 0.3], [0, -0.8, 0.44], 0.11, 0.012, mane)], tail);
  tail.position.set(0, 1.4, 0.82);
  body.add(tail);

  // hind right, hind left, front right, front left — the order of HOOF_PHASES
  const legs = [[0.19, 0.55], [-0.19, 0.55], [0.18, -0.45], [-0.18, -0.45]].map(([x, z]) => {
    const hip = new THREE.Group(), knee = new THREE.Group();
    hip.position.set(x, 1.06, z);
    knee.position.y = -0.52;
    add([limbPart([0, 0.05, 0], [0, -0.52, 0], 0.115, 0.066, coat), ballPart(0.068, 0, -0.52, 0, coat)], hip);
    add([limbPart([0, 0, 0], [0, -0.46, 0], 0.062, 0.046, coat), cylPart(0.06, 0.078, 0.09, 8, 0, -0.49, 0, dark)], knee);
    hip.add(knee);
    root.add(hip);
    return { hip, knee };
  });

  const horse = {
    source: 'procedural', root, pitch: 0,
    saddle: new THREE.Vector3(),
    mouths: [new THREE.Vector3(), new THREE.Vector3()],
    hooves: [[0.19, 0.55], [-0.19, 0.55], [0.18, -0.45], [-0.18, -0.45]].map(([x, z]) => new THREE.Vector3(x, 0, z)),
    pose(phase) {
      const bob = 0.075 * Math.sin((phase - 0.25) * Math.PI * 2);
      this.pitch = 0.07 * Math.sin((phase - 0.62) * Math.PI * 2);
      body.position.y = bob;
      body.rotation.x = this.pitch;
      for (let i = 0; i < 4; i++) {
        const q = wrap(phase - HOOF_PHASES[i], 1), stance = 0.3;
        let swing, bend = 0.04;
        if (q < stance) swing = lerp(0.5, -0.55, q / stance);
        else {
          const s = (q - stance) / (1 - stance);
          swing = lerp(-0.55, 0.5, s * s * (3 - 2 * s));
          bend += Math.sin(s * Math.PI) * 1.35;
        }
        legs[i].hip.position.y = 1.06 + bob;
        legs[i].hip.rotation.x = swing;
        legs[i].knee.rotation.x = i < 2 ? bend * 0.8 : -bend;
      }
      tail.rotation.x = -0.12 + 0.22 * Math.sin(phase * Math.PI * 2 + 1.2);
      this.saddle.set(0, 1.47 + bob, -0.02);
      this.mouths[0].set(-0.08, 1.55 + bob, -1.34);
      this.mouths[1].set(0.08, 1.55 + bob, -1.34);
    },
  };
  horse.pose(0);
  return horse;
}

/* ---------- cowboy, built from primitives; vertex colours keep it to a few draw calls ---------- */
const COWBOY = {
  skin: 0xdfa07a, shirt: 0xeddfc3, vest: 0x70452f, jeans: 0x4f6288, boot: 0x55352a, hat: 0xb17e52, band: 0x46291f,
  scarf: 0xc85f49, hair: 0x5a3926, leather: 0x80492c, leatherDark: 0x573222, blanket: 0x5c948c, stripe: 0xf2dfc2, metal: 0xc9b8a4,
};
const riderMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74, side: THREE.DoubleSide, envMap, envMapIntensity: 0.45 });

function riderMesh(parts, parent) {
  const mesh = new THREE.Mesh(merge(parts), riderMaterial);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  parent.add(mesh);
  return mesh;
}

function makeSaddle() {
  const c = COWBOY, group = new THREE.Group(), parts = [
    boxPart(0.64, 0.045, 0.64, 0, -0.04, 0.03, c.blanket),
    boxPart(0.655, 0.05, 0.06, 0, -0.039, 0.27, c.stripe),
    boxPart(0.655, 0.05, 0.06, 0, -0.039, -0.2, c.stripe),
    tinted(new THREE.SphereGeometry(1, 18, 12).scale(0.21, 0.09, 0.3).translate(0, 0.005, 0.02), c.leather),
    cylPart(0.028, 0.045, 0.14, 8, 0, 0.1, -0.23, c.leatherDark),
    ballPart(0.045, 0, 0.175, -0.23, c.leatherDark),
    tinted(new THREE.TorusGeometry(0.14, 0.042, 8, 18, Math.PI).translate(0, 0.02, 0.25), c.leatherDark),
    tinted(new THREE.CylinderGeometry(0.09, 0.09, 0.54, 14).rotateZ(Math.PI / 2).translate(0, 0.07, 0.39), 0xc77a5b),
    boxPart(0.04, 0.2, 0.2, -0.16, 0.07, 0.39, c.leatherDark),
    boxPart(0.04, 0.2, 0.2, 0.16, 0.07, 0.39, c.leatherDark),
  ];
  for (const s of [-1, 1]) {
    parts.push(
      tinted(new THREE.BoxGeometry(0.045, 0.32, 0.62).rotateZ(s * 0.3).translate(s * 0.33, -0.17, 0.03), c.blanket),
      tinted(new THREE.BoxGeometry(0.035, 0.36, 0.17).rotateZ(s * 0.2).translate(s * 0.37, -0.28, -0.07), c.leather),
      tinted(new THREE.TorusGeometry(0.072, 0.015, 6, 14).rotateY(Math.PI / 2).translate(s * 0.4, -0.65, -0.13), c.metal),
    );
  }
  riderMesh(parts, group);
  return group;
}

function makeHatBrim() {
  const g = new THREE.RingGeometry(0.11, 0.27, 32, 5).rotateX(-Math.PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    p.setY(i, Math.pow(Math.abs(x) / 0.27, 2.4) * 0.095 - (z < 0 ? (-z / 0.27) * 0.016 : 0));
  }
  g.computeVertexNormals();
  return g;
}

const HAT_SEAT = new THREE.Vector3(0, 0.79, -0.004);

function makeRider() {
  const c = COWBOY;
  const group = new THREE.Group(), torso = new THREE.Group();
  const legs = [-1, 1].map((s) => {
    const hip = new THREE.Group();
    hip.position.set(s * 0.1, 0.09, 0.03);
    riderMesh([
      limbPart([0, 0, 0], [s * 0.255, -0.21, -0.27], 0.107, 0.078, c.jeans),
      ballPart(0.08, s * 0.255, -0.21, -0.27, c.jeans),
      limbPart([s * 0.255, -0.21, -0.27], [s * 0.296, -0.61, -0.15], 0.076, 0.056, c.jeans),
      limbPart([s * 0.287, -0.52, -0.175], [s * 0.3, -0.73, -0.125], 0.07, 0.064, c.boot),
      boxPart(0.11, 0.075, 0.23, s * 0.3, -0.745, -0.18, c.boot),
      boxPart(0.07, 0.03, 0.06, s * 0.3, -0.74, -0.03, c.metal),
    ], hip);
    group.add(hip);
    return hip;
  });

  torso.position.set(0, 0.1, 0.03);
  group.add(torso);
  riderMesh([
    tinted(new THREE.CapsuleGeometry(0.12, 0.09, 4, 12).rotateZ(Math.PI / 2).translate(0, 0.01, 0), c.jeans),
    cylPart(0.157, 0.154, 0.07, 16, 0, 0.095, 0, c.band),
    boxPart(0.07, 0.05, 0.02, 0, 0.095, -0.155, 0xe8ba62),
    tinted(new THREE.CylinderGeometry(0.195, 0.148, 0.42, 18).scale(1, 1, 0.72).translate(0, 0.32, 0), c.shirt),
    tinted(new THREE.CylinderGeometry(0.21, 0.164, 0.37, 20, 1, true, Math.PI + 0.42, Math.PI * 2 - 0.84).scale(1, 1, 0.76).translate(0, 0.335, 0), c.vest),
    tinted(new THREE.CapsuleGeometry(0.086, 0.27, 4, 12).rotateZ(Math.PI / 2).scale(1, 1, 0.86).translate(0, 0.49, 0), c.shirt),
    tinted(new THREE.BoxGeometry(0.3, 0.11, 0.05).translate(0, 0.475, 0.064), c.vest),
    cylPart(0.052, 0.06, 0.11, 10, 0, 0.6, 0, c.skin),
    cylPart(0.082, 0.098, 0.055, 14, 0, 0.572, 0, c.scarf),
    tinted(new THREE.ConeGeometry(0.078, 0.13, 4).rotateX(Math.PI).scale(1, 1, 0.35).translate(0, 0.505, -0.135), c.scarf),
    ballPart(0.122, 0, 0.715, -0.008, c.skin, 18, 14),
    ballPart(0.121, 0, 0.718, 0.022, c.hair, 18, 14),
    ballPart(0.026, -0.122, 0.705, -0.01, c.skin), ballPart(0.026, 0.122, 0.705, -0.01, c.skin),
    ballPart(0.026, 0, 0.7, -0.132, c.skin),
  ], torso);

  const hat = new THREE.Group();           // separate, so it can fly off
  hat.position.copy(HAT_SEAT);
  riderMesh([
    tinted(makeHatBrim(), c.hat),
    cylPart(0.096, 0.134, 0.17, 22, 0, 0.082, 0.004, c.hat),
    tinted(new THREE.SphereGeometry(0.096, 22, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.42, 1).translate(0, 0.166, 0.004), c.hat),
    cylPart(0.133, 0.14, 0.04, 22, 0, 0.022, 0.004, c.band),
  ], hat);
  torso.add(hat);

  const arms = [-1, 1].map((s) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(s * 0.215, 0.49, 0);
    riderMesh([
      limbPart([0, 0, 0], [s * 0.065, -0.205, -0.125], 0.064, 0.049, c.shirt),
      ballPart(0.05, s * 0.065, -0.205, -0.125, c.shirt),
      limbPart([s * 0.065, -0.205, -0.125], [s * -0.115, -0.245, -0.345], 0.047, 0.037, c.shirt),
      ballPart(0.042, s * -0.126, -0.25, -0.368, c.skin),
    ], shoulder);
    torso.add(shoulder);
    return shoulder;
  });
  const hands = [-1, 1].map((s) => new THREE.Vector3(s * -0.126, -0.25, -0.368));

  // the loose end of the neckerchief, which flutters behind
  const scarfGeometry = new THREE.PlaneGeometry(0.13, 0.36, 1, 7).rotateX(Math.PI / 2).translate(0, 0, 0.18);
  const sp = scarfGeometry.attributes.position;
  for (let i = 0; i < sp.count; i++) sp.setX(i, sp.getX(i) * (1 - (sp.getZ(i) / 0.36) * 0.82));
  const restZ = Float32Array.from({ length: sp.count }, (_, i) => sp.getZ(i));
  const scarf = new THREE.Mesh(scarfGeometry, new THREE.MeshStandardMaterial({ color: c.scarf, roughness: 0.8, side: THREE.DoubleSide }));
  scarf.position.set(0, 0.575, 0.075);
  scarf.frustumCulled = false;
  torso.add(scarf);

  return { group, torso, hat, legs, arms, hands, scarf, restZ };
}

const player = {
  x: laneCenter(-1, 1), vx: 0, lean: 0, phase: 0,
  group: new THREE.Group(),     // carries the sideways position
  tilt: new THREE.Group(),      // lean and heading
  horse: null,
  saddle: makeSaddle(),
  rider: makeRider(),
};
player.group.add(player.tilt);
player.tilt.add(player.saddle, player.rider.group);
scene.add(player.group);

const reinPositions = new Float32Array(24);
const reinGeometry = new THREE.BufferGeometry();
reinGeometry.setAttribute('position', new THREE.BufferAttribute(reinPositions, 3).setUsage(THREE.DynamicDrawUsage));
const reins = new THREE.LineSegments(reinGeometry, new THREE.LineBasicMaterial({ color: 0x3a2219 }));
reins.frustumCulled = false;
player.tilt.add(reins);

const horseShadow = new THREE.Mesh(
  new THREE.PlaneGeometry(1.5, 3.3).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x1d0f26, map: makeContactShadowTexture(), transparent: true, opacity: 0.42, depthWrite: false }),
);
horseShadow.position.y = 0.012;
horseShadow.renderOrder = 1;
player.group.add(horseShadow);

function setHorse(horse) {
  player.horse = horse;
  player.tilt.add(horse.root);
  posePlayer(0);
}

function updateReins() {
  const { torso, arms, hands, group } = player.rider;
  group.updateMatrix();
  torso.updateMatrix();
  for (let side = 0; side < 2; side++) {
    arms[side].updateMatrix();
    _v.copy(hands[side]).applyMatrix4(arms[side].matrix).applyMatrix4(torso.matrix).applyMatrix4(group.matrix);
    const mouth = player.horse.mouths[side], j = side * 12;
    const mx = (_v.x + mouth.x) / 2 + (side ? 0.09 : -0.09), my = (_v.y + mouth.y) / 2 - 0.09, mz = (_v.z + mouth.z) / 2;
    reinPositions[j] = _v.x; reinPositions[j + 1] = _v.y; reinPositions[j + 2] = _v.z;
    reinPositions[j + 3] = reinPositions[j + 6] = mx;
    reinPositions[j + 4] = reinPositions[j + 7] = my;
    reinPositions[j + 5] = reinPositions[j + 8] = mz;
    reinPositions[j + 9] = mouth.x; reinPositions[j + 10] = mouth.y; reinPositions[j + 11] = mouth.z;
  }
  reinGeometry.attributes.position.needsUpdate = true;
}

/** Puts horse, saddle and rider into the pose for the current gallop phase and lean. */
function posePlayer(dt) {
  const horse = player.horse;
  if (!horse) return;
  horse.pose(player.phase);
  player.group.position.x = player.x;
  player.tilt.rotation.set(0, -player.lean * 0.14, -player.lean * 0.09);
  const { group, torso, arms, scarf, restZ } = player.rider;
  player.saddle.position.copy(horse.saddle);
  player.saddle.rotation.x = horse.pitch * 0.8;
  const wave = player.phase * Math.PI * 2;
  group.position.copy(horse.saddle);
  group.position.y += Math.max(0, Math.sin(wave - 2.2)) * 0.035;       // rises out of the saddle
  group.rotation.set(horse.pitch * 0.45, 0, -player.lean * 0.14);
  const tuck = smooth(MENU_SPEED, MAX_SPEED, speed);
  torso.rotation.set(-0.1 - 0.17 * tuck - horse.pitch * 0.35 + Math.sin(wave - 1.4) * 0.035, -player.lean * 0.12, -player.lean * 0.11);
  for (let i = 0; i < 2; i++) arms[i].rotation.set(Math.sin(wave - 0.6) * 0.075 - torso.rotation.x * 0.25, 0, 0);
  const sp = scarf.geometry.attributes.position, flutter = 0.03 + 0.05 * tuck;
  for (let i = 0; i < sp.count; i++) {
    const z = restZ[i], k = z / 0.36;
    sp.setY(i, Math.sin(z * 17 - worldTime * 15) * flutter * k - 0.11 * k * k * (1 - tuck));
  }
  sp.needsUpdate = true;
  updateReins();
}

/* ---------- steering: velocity based, never snaps to lanes ---------- */
function steer(dir, dt) {
  let vx = player.vx;
  if (dir !== 0) {
    vx += dir * LATERAL_ACCEL * (vx * dir < 0 ? 1.7 : 1) * dt;         // a little extra to turn around
    vx = clamp(vx, -LATERAL_MAX, LATERAL_MAX);
  } else {
    vx *= Math.exp(-LATERAL_DAMPING * dt);
  }
  // soft edges: speed toward an edge shrinks with the room that is left
  const room = vx < 0 ? player.x - X_MIN : X_MAX - player.x;
  const limit = LATERAL_MAX * clamp(room / EDGE_SOFT, 0, 1);
  vx = clamp(vx, -limit, limit);
  player.vx = vx;
  player.x = clamp(player.x + vx * dt, X_MIN, X_MAX);
  player.lean = damp(player.lean, vx / LATERAL_MAX, 9, dt);
}

/* ---------- gallop: advances the stride and reports each hoof strike ---------- */
function strideSeconds() {
  if (speed < BASE_SPEED) return lerp(0.66, STRIDE_SLOW, clamp((speed - MENU_SPEED) / (BASE_SPEED - MENU_SPEED), 0, 1));
  return lerp(STRIDE_SLOW, STRIDE_FAST, clamp((speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED), 0, 1));
}
function advanceGallop(dt, onHoof) {
  const stride = strideSeconds(), before = player.phase, after = before + dt / stride;
  for (let i = 0; i < 4; i++) {
    let strike = HOOF_PHASES[i];
    if (strike <= before) strike += 1;
    if (strike <= after) onHoof(i, (strike - before) * stride);   // ...and how far into this step
  }
  player.phase = after % 1;
}

function restorePlayer() {
  player.group.add(player.tilt);
  player.tilt.position.set(0, 0, 0);
  player.tilt.quaternion.identity();
  player.tilt.add(player.rider.group);
  const { group, torso, hat, arms, legs } = player.rider;
  group.scale.set(1, 1, 1);
  torso.add(hat);
  hat.position.copy(HAT_SEAT);
  hat.quaternion.identity();
  hat.scale.set(1, 1, 1);
  for (const limb of [...arms, ...legs]) limb.rotation.set(0, 0, 0);
  reins.visible = true;
  horseShadow.visible = true;
  Object.assign(player, { x: laneCenter(-1, 1), vx: 0, lean: 0, phase: 0 });
}
