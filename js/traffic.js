'use strict';

/* =====================================================================
   TRAFFIC — pooled, instanced vehicles; spawning that always leaves a way through
   ===================================================================== */

/* Each vehicle type is ONE merged geometry (one draw call for all of its copies).
   Per-vertex attributes carry what would otherwise need several materials. */
function vehiclePart(geometry, color, { paint = 0, rough = 0.55, metal = 0.1, glow = 0 } = {}) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  const colors = new Float32Array(n * 3), mask = new Float32Array(n).fill(paint), surface = new Float32Array(n * 3);
  _c.set(paint ? 0xffffff : color);
  for (let i = 0; i < n; i++) { _c.toArray(colors, i * 3); surface[i * 3] = rough; surface[i * 3 + 1] = metal; surface[i * 3 + 2] = glow; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('aPaint', new THREE.BufferAttribute(mask, 1));
  g.setAttribute('aSurface', new THREE.BufferAttribute(surface, 3));
  return g;
}
const PAINT = { paint: 1, rough: 0.34, metal: 0.24 };
const GLASS = [0x34425a, { rough: 0.08, metal: 0.72 }];
const TRIM = [0x332f3b, { rough: 0.62 }];
const CHROME = [0xded7cc, { rough: 0.26, metal: 0.85 }];
const TYRE = [0x2a272f, { rough: 0.92, metal: 0 }];
const TAIL = [0xff4535, { glow: 3.2, rough: 0.3 }];
const HEADLAMP = [0xfff6e2, { glow: 3, rough: 0.2 }];
const CREAM = [0xf4ead6, { rough: 0.5 }];

const vbox = (w, h, d, x, y, z, [color, finish]) => vehiclePart(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color, finish);
const vpaint = (w, h, d, x, y, z) => vehiclePart(new THREE.BoxGeometry(w, h, d).translate(x, y, z), 0xffffff, PAINT);
const vshape = (geometry, [color, finish]) => vehiclePart(geometry, color, finish);

/** Side profile [z, y] (front is negative z) extruded across the width, with rounded edges.
    A four-number point is a curve: control z, control y, end z, end y. */
function profilePart(points, width, [color, finish], bevel = 0.07) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.length === 4) shape.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else shape.lineTo(p[0], p[1]);
  }
  const depth = width - bevel * 2;
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 7 });
  g.translate(0, 0, -depth / 2).rotateY(-Math.PI / 2);
  return vehiclePart(toCreasedNormals(g, Math.PI / 5), color, finish);
}
const BODY = [0xffffff, PAINT];

function addWheels(parts, halfWidth, radius, tyre, zs) {
  for (const z of zs) {
    for (const s of [-1, 1]) {
      parts.push(
        vshape(new THREE.CylinderGeometry(radius, radius, tyre, 18).rotateZ(Math.PI / 2).translate(s * (halfWidth - tyre / 2), radius, z), TYRE),
        vshape(new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, 0.05, 14).rotateZ(Math.PI / 2).translate(s * (halfWidth + 0.008), radius, z), CHROME),
        vshape(new THREE.CylinderGeometry(radius * 0.16, radius * 0.16, 0.08, 8).rotateZ(Math.PI / 2).translate(s * (halfWidth + 0.015), radius, z), TRIM),
      );
    }
  }
}
function addLamps(parts, halfWidth, front, rear, tailY, headY) {
  for (const s of [-1, 1]) {
    parts.push(
      vbox(0.36, 0.13, 0.07, s * (halfWidth - 0.27), tailY, rear, TAIL),
      vbox(0.36, 0.13, 0.07, s * (halfWidth - 0.3), headY, front, HEADLAMP),
    );
  }
}
function addMirrors(parts, halfWidth, y, z) {
  for (const s of [-1, 1]) parts.push(vpaint(0.16, 0.11, 0.14, s * (halfWidth + 0.06), y, z));
}

function buildSedan() {
  const parts = [
    profilePart([[-2.2, 0.34], [-2.28, 0.4], [-2.28, 0.68], [-2.28, 0.87, -1.98, 0.89], [-1.05, 0.99], [1.4, 1.02], [2.1, 0.99], [2.3, 0.96, 2.28, 0.72],
      [2.25, 0.34], [1.93, 0.34], [1.9, 0.83, 1.45, 0.83], [1.0, 0.83, 0.97, 0.34], [-0.97, 0.34], [-1.0, 0.83, -1.45, 0.83], [-1.9, 0.83, -1.93, 0.34]], 1.82, BODY, 0.09),
    profilePart([[-1.08, 0.96], [-0.42, 1.43], [0.72, 1.45], [1.46, 0.98]], 1.62, GLASS, 0.05),
    profilePart([[-0.52, 1.39], [-0.37, 1.5], [0.66, 1.52], [0.9, 1.39]], 1.66, BODY, 0.04),
    vpaint(1.66, 0.45, 0.08, 0, 1.2, 0.2),
    vbox(1.72, 0.14, 0.14, 0, 0.45, -2.23, TRIM), vbox(1.72, 0.14, 0.14, 0, 0.45, 2.21, TRIM),
    vbox(0.46, 0.13, 0.03, 0, 0.66, 2.29, CREAM), vbox(0.7, 0.15, 0.04, 0, 0.62, -2.29, TRIM),
  ];
  addWheels(parts, 0.92, 0.36, 0.26, [-1.45, 1.45]);
  addLamps(parts, 0.91, -2.28, 2.28, 0.82, 0.74);
  addMirrors(parts, 0.91, 1.04, -0.82);
  return parts;
}
function buildHatch() {
  const parts = [
    profilePart([[-1.9, 0.34], [-1.98, 0.4], [-1.98, 0.68], [-1.98, 0.89, -1.68, 0.93], [-0.92, 1.03], [1.72, 1.05], [1.98, 1.03, 1.98, 0.78],
      [1.95, 0.34], [1.64, 0.34], [1.62, 0.8, 1.2, 0.8], [0.78, 0.8, 0.76, 0.34], [-0.76, 0.34], [-0.78, 0.8, -1.2, 0.8], [-1.62, 0.8, -1.64, 0.34]], 1.78, BODY, 0.09),
    profilePart([[-0.96, 1.0], [-0.32, 1.55], [1.36, 1.57], [1.92, 1.03]], 1.6, GLASS, 0.05),
    profilePart([[-0.42, 1.51], [-0.22, 1.63], [1.24, 1.65], [1.58, 1.5]], 1.64, BODY, 0.04),
    vpaint(1.64, 0.52, 0.09, 0, 1.27, 0.4),
    vbox(1.68, 0.14, 0.14, 0, 0.45, -1.94, TRIM), vbox(1.68, 0.14, 0.14, 0, 0.45, 1.92, TRIM),
    vbox(0.46, 0.13, 0.03, 0, 0.7, 1.99, CREAM),
  ];
  addWheels(parts, 0.9, 0.34, 0.24, [-1.2, 1.2]);
  addLamps(parts, 0.89, -1.98, 1.98, 0.88, 0.72);
  addMirrors(parts, 0.89, 1.08, -0.72);
  return parts;
}
function buildSuv() {
  const parts = [
    profilePart([[-2.28, 0.46], [-2.36, 0.54], [-2.36, 0.92], [-2.36, 1.11, -2.06, 1.13], [-1.1, 1.21], [2.22, 1.23], [2.36, 1.2, 2.36, 0.96],
      [2.32, 0.46], [2.0, 0.46], [1.98, 0.99, 1.48, 0.99], [0.98, 0.99, 0.96, 0.46], [-0.96, 0.46], [-0.98, 0.99, -1.48, 0.99], [-1.98, 0.99, -2.0, 0.46]], 1.94, BODY, 0.1),
    profilePart([[-1.13, 1.18], [-0.68, 1.77], [2.04, 1.79], [2.3, 1.19]], 1.78, GLASS, 0.05),
    profilePart([[-0.78, 1.74], [-0.58, 1.87], [1.98, 1.88], [2.16, 1.73]], 1.82, BODY, 0.05),
    vpaint(1.82, 0.56, 0.09, 0, 1.47, 0.22), vpaint(1.82, 0.56, 0.09, 0, 1.47, 1.3),
    vbox(0.06, 0.05, 2.2, -0.68, 1.93, 0.7, CHROME), vbox(0.06, 0.05, 2.2, 0.68, 1.93, 0.7, CHROME),
    vbox(1.84, 0.2, 0.14, 0, 0.56, -2.32, TRIM), vbox(1.84, 0.2, 0.14, 0, 0.56, 2.31, TRIM),
    vbox(0.46, 0.13, 0.03, 0, 0.88, 2.37, CREAM), vbox(0.9, 0.22, 0.04, 0, 0.82, -2.37, TRIM),
  ];
  addWheels(parts, 0.99, 0.43, 0.3, [-1.48, 1.48]);
  addLamps(parts, 0.97, -2.36, 2.36, 1.04, 0.94);
  addMirrors(parts, 0.97, 1.3, -0.86);
  return parts;
}
function buildPickup() {
  const hay = [0xd9b463, { rough: 0.95, metal: 0 }];
  const parts = [
    profilePart([[-2.6, 0.5], [-2.68, 0.56], [-2.68, 0.96], [-2.68, 1.1, -2.4, 1.12], [-1.3, 1.18], [0.62, 1.18], [0.62, 0.92], [2.68, 0.92], [2.68, 0.5],
      [2.26, 0.5], [2.24, 0.9, 1.75, 0.9], [1.26, 0.9, 1.24, 0.5], [-1.24, 0.5], [-1.26, 1.0, -1.75, 1.0], [-2.24, 1.0, -2.26, 0.5]], 1.96, BODY, 0.08),
    profilePart([[-1.37, 1.16], [-0.97, 1.83], [0.32, 1.85], [0.56, 1.16]], 1.8, GLASS, 0.05),
    profilePart([[-1.07, 1.79], [-0.9, 1.93], [0.36, 1.93], [0.58, 1.77]], 1.84, BODY, 0.05),
    vpaint(1.84, 0.62, 0.1, 0, 1.49, -0.18),
    vpaint(0.11, 0.38, 2.06, -0.925, 1.09, 1.65), vpaint(0.11, 0.38, 2.06, 0.925, 1.09, 1.65),
    vpaint(1.96, 0.38, 0.11, 0, 1.09, 2.63),
    vbox(0.82, 0.46, 0.6, -0.34, 1.16, 1.3, hay), vbox(0.82, 0.46, 0.6, 0.3, 1.16, 1.98, hay), vbox(0.84, 0.05, 0.08, 0.3, 1.39, 1.98, TRIM),
    vbox(1.98, 0.2, 0.16, 0, 0.6, -2.64, CHROME), vbox(1.98, 0.16, 0.14, 0, 0.56, 2.66, TRIM),
    vbox(0.9, 0.26, 0.04, 0, 0.84, -2.69, TRIM),
  ];
  addWheels(parts, 1.0, 0.45, 0.32, [-1.75, 1.75]);
  addLamps(parts, 0.98, -2.68, 2.69, 1.08, 0.96);
  addMirrors(parts, 0.98, 1.36, -1.08);
  return parts;
}
/** Tall cab for the trucks, with its face at z = front. */
function addCab(parts, front) {
  parts.push(
    profilePart([[front, 0.72], [front, 1.78], [front + 0.24, 2.58], [front + 0.3, 2.78, front + 0.58, 2.78], [front + 1.65, 2.78], [front + 1.65, 0.72]], 2.36, BODY, 0.1),
    profilePart([[front - 0.035, 1.84], [front + 0.17, 2.52], [front + 0.25, 2.52], [front + 0.05, 1.84]], 2.1, GLASS, 0.02),
    vbox(0.03, 0.6, 0.72, -1.182, 2.18, front + 0.85, GLASS), vbox(0.03, 0.6, 0.72, 1.182, 2.18, front + 0.85, GLASS),
    vbox(1.5, 0.44, 0.05, 0, 1.2, front - 0.005, TRIM), vbox(2.42, 0.28, 0.24, 0, 0.72, front + 0.08, CHROME),
    vbox(0.08, 0.46, 0.18, -1.3, 2.08, front + 0.28, TRIM), vbox(0.08, 0.46, 0.18, 1.3, 2.08, front + 0.28, TRIM),
    vbox(0.4, 0.17, 0.07, -0.84, 0.98, front - 0.01, HEADLAMP), vbox(0.4, 0.17, 0.07, 0.84, 0.98, front - 0.01, HEADLAMP),
  );
}
function buildBoxTruck() {
  const parts = [
    vpaint(2.46, 2.26, 5.7, 0, 2.21, 0.93),
    vbox(2.49, 0.13, 5.74, 0, 1.1, 0.93, TRIM), vbox(2.49, 0.07, 5.74, 0, 3.33, 0.93, CHROME),
    vbox(0.035, 2.08, 0.02, 0, 2.21, 3.79, TRIM), vbox(0.05, 0.5, 0.03, -0.14, 2.0, 3.8, CHROME), vbox(0.05, 0.5, 0.03, 0.14, 2.0, 3.8, CHROME),
    vbox(1.7, 0.34, 7.2, 0, 0.84, 0.1, TRIM), vbox(2.3, 0.13, 0.1, 0, 0.66, 3.72, TRIM),
    vbox(0.5, 0.5, 0.04, -0.86, 0.55, 3.5, TRIM), vbox(0.5, 0.5, 0.04, 0.86, 0.55, 3.5, TRIM),
    vbox(0.36, 0.17, 0.07, -0.98, 0.9, 3.78, TAIL), vbox(0.36, 0.17, 0.07, 0.98, 0.9, 3.78, TAIL),
  ];
  addCab(parts, -3.8);
  addWheels(parts, 1.21, 0.52, 0.36, [-2.9, 1.65, 2.85]);
  return parts;
}
function buildTanker() {
  const shell = { paint: 1, rough: 0.24, metal: 0.55 };
  const end = (tilt, z) => vehiclePart(new THREE.SphereGeometry(1.08, 28, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.32, 1).rotateX(tilt).translate(0, 2.2, z), 0xffffff, shell);
  const parts = [
    vehiclePart(new THREE.CylinderGeometry(1.08, 1.08, 6.3, 28, 1, true).rotateX(Math.PI / 2).translate(0, 2.2, 1.35), 0xffffff, shell),
    end(Math.PI / 2, 4.5), end(-Math.PI / 2, -1.8),
    vshape(new THREE.TorusGeometry(1.09, 0.045, 6, 28).translate(0, 2.2, -0.3), CHROME),
    vshape(new THREE.TorusGeometry(1.09, 0.045, 6, 28).translate(0, 2.2, 3.0), CHROME),
    vbox(1.6, 0.3, 8.7, 0, 0.98, 0.35, TRIM), vbox(1.7, 0.36, 0.4, 0, 1.25, -1.0, TRIM), vbox(1.7, 0.36, 0.4, 0, 1.25, 3.6, TRIM),
    vbox(0.05, 2.0, 0.05, -0.28, 2.0, 4.86, CHROME), vbox(0.05, 2.0, 0.05, 0.28, 2.0, 4.86, CHROME),
    vbox(2.34, 0.22, 0.14, 0, 0.92, 4.8, TRIM),
    vbox(0.34, 0.15, 0.07, -0.95, 0.93, 4.87, TAIL), vbox(0.34, 0.15, 0.07, 0.95, 0.93, 4.87, TAIL),
    vbox(0.55, 0.55, 0.04, -0.86, 0.6, 4.55, TRIM), vbox(0.55, 0.55, 0.04, 0.86, 0.6, 4.55, TRIM),
  ];
  for (let i = 0; i < 6; i++) parts.push(vbox(0.56, 0.04, 0.04, 0, 1.3 + i * 0.3, 4.86, CHROME));
  addCab(parts, -4.85);
  addWheels(parts, 1.21, 0.52, 0.36, [-3.95, -2.55, 2.75, 3.95]);
  return parts;
}
function buildBus() {
  const parts = [
    profilePart([[-5.32, 0.5], [-5.42, 0.62], [-5.42, 2.8], [-5.42, 3.16, -5.0, 3.17], [5.0, 3.17], [5.42, 3.16, 5.42, 2.8], [5.42, 0.62], [5.32, 0.5],
      [3.98, 0.5], [3.96, 1.16, 3.3, 1.16], [2.64, 1.16, 2.62, 0.5], [-2.92, 0.5], [-2.94, 1.16, -3.6, 1.16], [-4.26, 1.16, -4.28, 0.5]], 2.55, BODY, 0.14),
    vbox(2.3, 1.52, 0.05, 0, 1.98, -5.42, GLASS), vbox(2.06, 0.82, 0.05, 0, 2.34, 5.42, GLASS),
    vbox(2.565, 0.17, 0.02, 0, 1.52, 5.43, CREAM),
    vbox(1.7, 0.2, 3.2, 0, 3.24, 0.8, CREAM), vbox(0.9, 0.1, 0.9, 0, 3.2, -2.6, CREAM),
    vbox(1.3, 0.24, 0.04, 0, 2.94, -5.43, [0xffc163, { glow: 1.6 }]),
    vbox(1.6, 0.42, 0.04, 0, 1.06, 5.43, TRIM), vbox(2.5, 0.22, 0.14, 0, 0.62, 5.38, TRIM), vbox(2.5, 0.22, 0.14, 0, 0.62, -5.38, TRIM),
  ];
  for (const s of [-1, 1]) {
    parts.push(
      vbox(0.04, 0.94, 9.3, s * 1.262, 2.22, 0.15, GLASS),
      vbox(0.03, 0.17, 10.4, s * 1.272, 1.52, 0, CREAM),
      vbox(0.1, 0.44, 0.16, s * 1.38, 2.35, -5.3, TRIM),
    );
    for (let z = -3.35; z < 4.4; z += 1.28) parts.push(vpaint(0.05, 0.98, 0.11, s * 1.268, 2.22, z));
  }
  addWheels(parts, 1.27, 0.53, 0.36, [-3.6, 3.3]);
  addLamps(parts, 1.27, -5.43, 5.43, 1.02, 0.94);
  return parts;
}

// weights: how often each type appears in the inner, middle and outer lane
const VEHICLE_TYPES = [
  { build: buildSedan, height: 1.55, width: 1.82, length: 4.6, weights: [0.34, 0.24, 0.12], pitch: 84, hum: 0.8 },
  { build: buildHatch, height: 1.68, width: 1.78, length: 4.0, weights: [0.28, 0.2, 0.1], pitch: 94, hum: 0.75 },
  { build: buildSuv, height: 1.95, width: 1.94, length: 4.75, weights: [0.22, 0.2, 0.12], pitch: 73, hum: 0.9 },
  { build: buildPickup, height: 1.95, width: 1.96, length: 5.4, weights: [0.14, 0.14, 0.14], pitch: 66, hum: 1.0 },
  { build: buildBoxTruck, height: 3.35, width: 2.46, length: 7.7, weights: [0.02, 0.1, 0.17], pitch: 52, hum: 1.15 },
  { build: buildTanker, height: 3.3, width: 2.46, length: 9.8, weights: [0, 0.05, 0.11], pitch: 46, hum: 1.25 },
  { build: buildBus, height: 3.3, width: 2.55, length: 10.9, weights: [0, 0.07, 0.14], pitch: 58, hum: 1.15 },
];

const vehicleMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMap, envMapIntensity: 1.0 });
vehicleMaterial.onBeforeCompile = (shader) => {
  shader.vertexShader = `attribute float aPaint;\nattribute vec3 aSurface;\nvarying vec3 vSurface;\n${shader.vertexShader}`
    .replace('#include <color_vertex>', `#include <color_vertex>
      #ifdef USE_INSTANCING_COLOR
        vColor.xyz = color.xyz * mix(vec3(1.0), instanceColor.xyz, aPaint);
      #endif
      vSurface = aSurface;`);
  shader.fragmentShader = `varying vec3 vSurface;\n${shader.fragmentShader}`
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * vSurface.z;');
};

const POOL = 90;
const vehicleMeshes = VEHICLE_TYPES.map((type) => {
  const mesh = new THREE.InstancedMesh(merge(type.build()), vehicleMaterial, POOL);
  for (let i = 0; i < POOL; i++) mesh.setColorAt(i, PAINTS[0]);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
});
const contactShadows = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x1d0f26, map: makeContactShadowTexture(), transparent: true, opacity: 0.5, depthWrite: false }),
  POOL,
);
contactShadows.frustumCulled = false;
contactShadows.renderOrder = 1;
scene.add(contactShadows);

/* ---------- headlight beams on the road: one additive quad per vehicle, still one draw call ---------- */
function makeBeamTexture() {
  const width = 32, height = 64, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;                              // 0 at the lamps, 1 at the far end of the beam
    for (let x = 0; x < width; x++) {
      const u = Math.abs(((x + 0.5) / width) * 2 - 1);         // 0 in the middle, 1 at the edge
      const across = Math.pow(Math.max(0, 1 - u / (0.28 + 0.72 * v)), 1.4);
      const along = Math.pow(1 - v, 1.5) * Math.min(1, v * 16);
      const i = (y * width + x) * 4;
      data[i] = 255; data[i + 1] = 236; data[i + 2] = 190;
      data[i + 3] = 255 * across * along * 0.9;
    }
  }
  const texture = new THREE.DataTexture(data, width, height);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
const BEAM_LENGTH = 17;
const headBeams = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5),   // from the nose (z 0) out to z -1
  new THREE.MeshBasicMaterial({ map: makeBeamTexture(), transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  POOL,
);
headBeams.frustumCulled = false;
headBeams.renderOrder = 2;
scene.add(headBeams);

/* ---------- pool ---------- */
const vehicles = Array.from({ length: POOL }, () => ({
  active: false, serial: 0, dir: -1, type: 0, lane: 0, x: 0, z: 0, speed: 0, ratio: 0,
  width: 2, length: 4, height: 2, struck: false, hitAge: 0, hitSide: 1, seed: 0, color: new THREE.Color(),
}));
const traffic = { timer: 0, serial: 0, bag: [], lane: -1, tries: 0, lastPaint: 0, oncomingGap: [0, 0, 0] };

/** `rate` is a share of the rider's speed for same-direction traffic, metres per second for oncoming. */
function activate(dir, type, lane, z, rate) {
  let v = null;
  for (let i = 0; i < POOL; i++) if (!vehicles[i].active) { v = vehicles[i]; break; }
  if (!v) return null;
  const spec = VEHICLE_TYPES[type];
  traffic.lastPaint = (traffic.lastPaint + 1 + ((Math.random() * (PAINTS.length - 1)) | 0)) % PAINTS.length;
  // edge lanes wander toward their shoulder, so hugging the edge of the road is never a safe haven
  let drift = lane === 0 ? -rand(-0.1, 0.36) : lane === LANES - 1 ? rand(-0.1, 0.46) : rand(-0.14, 0.14);
  // ...and a rider who loiters between lanes or on a shoulder meets drivers who wander that way,
  // so no spot on the road stays safe forever. Every other lane centre remains clear.
  const off = player.x - laneCenter(dir, lane);
  if (dir < 0 && state === 'playing' && Math.abs(off) > 1 && Math.abs(off) <= LANE_WIDTH / 2) {
    drift = -Math.sign(off) * Math.min(Math.abs(off), spec.width > 2.4 ? 0.75 : 0.95);
  }
  Object.assign(v, {
    active: true, serial: ++traffic.serial, dir, type, lane, z,
    x: laneCenter(dir, lane) + dir * drift, speed: dir < 0 ? rate * speed : rate, ratio: dir < 0 ? rate : 0,
    width: spec.width, length: spec.length, height: spec.height, struck: false, seed: rand(0, 20),
  });
  v.color.copy(PAINTS[traffic.lastPaint]);
  return v;
}
function pickType(lane) {
  let total = 0;
  for (let i = 0; i < VEHICLE_TYPES.length; i++) total += VEHICLE_TYPES[i].weights[lane];
  let r = Math.random() * total;
  for (let i = 0; i < VEHICLE_TYPES.length; i++) {
    r -= VEHICLE_TYPES[i].weights[lane];
    if (r <= 0) return i;
  }
  return 0;
}

/* ---------- fairness: a search in "time until you reach it" space ----------
   Every same-direction vehicle drives at a fixed share of the rider's speed, so where it will be is a
   function of distance ridden alone. A road that is passable when a vehicle spawns stays passable. */
const OPENING_RANGE = 380;                 // m: how far out oncoming traffic is kept (just inside the mist)
const STEP = 0.1, MAX_STEPS = 420;
const CHANGE_STEPS = Math.round(LANE_CHANGE_TIME / STEP), HALF_STEPS = CHANGE_STEPS >> 1;
const blocked = Array.from({ length: LANES }, () => new Uint8Array(MAX_STEPS + 1));
const reach = new Uint8Array(MAX_STEPS + 1);
const freeRun = Array.from({ length: LANES }, () => new Int16Array(MAX_STEPS + 1));  // clear steps ending here
const span = { from: 0, to: 0 };

/** When (in search steps) a rider at `pace` will be alongside vehicle v. */
function alongside(v, pace) {
  const closing = pace * (1 - v.ratio), ahead = -v.z;
  const front = v.length / 2 + HORSE_NOSE + 0.3, back = v.length / 2 + HORSE_RUMP + 0.3;
  if (closing < 0.4 || ahead + back <= 0) return false;
  span.from = Math.max(0, Math.floor((ahead - front) / closing / STEP));
  span.to = Math.min(MAX_STEPS, Math.ceil((ahead + back) / closing / STEP));
  return span.from <= MAX_STEPS;
}

/** First step at which no lane can be reached any more, or -1 when there is always a way through. */
function findDeadEnd(pace, startLanes) {
  let last = 0;
  for (let l = 0; l < LANES; l++) blocked[l].fill(0);
  for (let i = 0; i < POOL; i++) {
    const v = vehicles[i];
    if (!v.active || v.dir > 0 || !alongside(v, pace)) continue;
    blocked[v.lane].fill(1, span.from, span.to + 1);
    last = Math.max(last, span.to);
  }
  let open = 0;
  for (let l = 0; l < LANES; l++) {
    freeRun[l][0] = blocked[l][0] ? 0 : 1;
    if (freeRun[l][0]) open |= 1 << l;
  }
  reach[0] = (open & startLanes) || open || (1 << LANES) - 1;
  for (let s = 1; s <= last; s++) {
    for (let l = 0; l < LANES; l++) freeRun[l][s] = blocked[l][s] ? 0 : freeRun[l][s - 1] + 1;
    let mask = 0;
    for (let l = 0; l < LANES; l++) {
      if (blocked[l][s]) continue;
      if (reach[s - 1] & (1 << l)) { mask |= 1 << l; continue; }        // stay in lane
      // or arrive from a neighbour: the old lane clear as you leave, the new one clear as you land
      if (s < CHANGE_STEPS || freeRun[l][s] <= HALF_STEPS) continue;
      const from = reach[s - CHANGE_STEPS], mid = s - HALF_STEPS, need = CHANGE_STEPS - HALF_STEPS;
      if ((l > 0 && from & (1 << (l - 1)) && freeRun[l - 1][mid] > need) ||
          (l < LANES - 1 && from & (1 << (l + 1)) && freeRun[l + 1][mid] > need)) mask |= 1 << l;
    }
    reach[s] = mask;
    if (!mask) return s;
  }
  return -1;
}

/** The lanes from which there is currently a way through. */
function openStarts(pace) {
  let mask = 0;
  for (let l = 0; l < LANES; l++) if (findDeadEnd(pace, 1 << l) < 0) mask |= 1 << l;
  return mask;
}

/** Lanes come out of a shuffled bag, so each gets its share even when one has to wait for a gap. */
function nextLane() {
  if (!traffic.bag.length) {
    for (let l = 0; l < LANES; l++) traffic.bag.splice((Math.random() * (l + 1)) | 0, 0, l);
  }
  return traffic.bag.pop();
}
/** Adds one same-direction vehicle `ahead` metres away, unless it would take anyone's way through. */
function trySpawnAhead(ahead, lane) {
  const pace = speedCurve(run.time + 12);     // about how fast you will be riding when you get there
  const open = openStarts(pace);
  if (!open) return false;
  const type = pickType(lane);
  let behind = null;                          // the vehicle in this lane closest to the new one
  for (let i = 0; i < POOL; i++) {
    const o = vehicles[i];
    if (o.active && o.dir < 0 && o.lane === lane && (!behind || o.z < behind.z)) behind = o;
  }
  let ratio = TRAFFIC_SPEED_RATIO[lane] * rand(0.9, 1.1);
  if (behind) {
    const gap = ahead + behind.z - (VEHICLE_TYPES[type].length + behind.length) / 2;
    if (gap < 9) return false;
    const untilPassed = (8 - behind.z) / (1 - behind.ratio);          // metres you ride to get there
    if ((behind.ratio - ratio) * untilPassed > gap - 7) ratio = behind.ratio;     // never catches up
  }
  const v = activate(-1, type, lane, -ahead, ratio);
  if (!v) return false;
  if (openStarts(pace) === open) return true;
  v.active = false;
  return false;
}
/** Keeps offering the same lane for a few seconds; true once it is time to move on. */
function spawnNext(ahead) {
  if (traffic.lane < 0) {
    traffic.lane = nextLane();
    traffic.tries = 0;
  }
  if (!trySpawnAhead(ahead, traffic.lane) && ++traffic.tries < 12) return false;
  traffic.lane = -1;
  return true;
}

/** Fills both carriageways. The same-direction side starts FIRST_VEHICLE_AT metres ahead. */
function populateTraffic() {
  for (let i = 0; i < POOL; i++) vehicles[i].active = false;
  traffic.bag.length = 0;
  traffic.lane = -1;
  const spacing = (BASE_SPEED * (1 - TRAFFIC_SPEED_RATIO[1])) / TRAFFIC_SPAWN_RATE;
  for (let d = FIRST_VEHICLE_AT; d < SPAWN_AHEAD;) d += spawnNext(d) ? spacing * rand(0.7, 1.3) : 3;
  for (let lane = 0; lane < LANES; lane++) {
    let z = 8 - rand(0, 40), last = z;
    while (z > -OPENING_RANGE) {
      const type = pickType(lane);
      activate(1, type, lane, z, ONCOMING_SPEED[lane]);
      last = z;
      z -= VEHICLE_TYPES[type].length + rand(ONCOMING_GAP_MIN, ONCOMING_GAP_MAX);
    }
    traffic.oncomingGap[lane] = Math.max(1, rand(ONCOMING_GAP_MIN, ONCOMING_GAP_MAX) + 6 - (last + OPENING_RANGE + 20));
  }
  traffic.timer = 1 / TRAFFIC_SPAWN_RATE;
}

const spawnRate = () => lerp(TRAFFIC_SPAWN_RATE, TRAFFIC_SPAWN_RATE_MAX, clamp((speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED), 0, 1));

function updateTraffic(dt) {
  const rolling = state !== 'start';                    // behind the start screen they keep pace
  const ruled = state === 'playing' || state === 'start';
  for (let i = 0; i < POOL; i++) {
    const v = vehicles[i];
    if (!v.active) continue;
    if (v.dir < 0) {
      const after = state === 'crash' || state === 'over';
      if (ruled) v.speed = speed * v.ratio;              // a faster rider meets faster traffic
      else if (after && (v.struck || Math.abs(v.z) < 45)) {   // drivers close by brake to a stop
        v.speed = damp(v.speed, speed * (v.z > v.length / 2 ? 0.8 : 1.25), 2.6, dt);
      }
      let drift = (speed - v.speed) * dt;                // relative to the rider
      if (after && v.z > v.length / 2) drift = Math.max(0, drift);
      if (v.struck) { drift = Math.min(0, drift); v.hitAge += dt; }   // the one we hit never ploughs on into us
      const before = v.z;
      if (rolling) v.z += drift;
      if (state === 'playing' && before < 0 && v.z >= 0) passBy(v);
      if (v.z > 24 || v.z < -(SPAWN_AHEAD + 80)) v.active = false;
    } else {
      v.z += (speed + v.speed) * dt;
      if (v.z > 24) v.active = false;
    }
  }
  if (state === 'playing') {
    traffic.timer -= dt;
    if (traffic.timer <= 0) traffic.timer = spawnNext(SPAWN_AHEAD) ? rand(0.65, 1.35) / spawnRate() : 0.25;
  }
  for (let lane = 0; lane < LANES; lane++) {
    traffic.oncomingGap[lane] -= (speed + ONCOMING_SPEED[lane]) * dt;
    if (traffic.oncomingGap[lane] > 0) continue;
    const type = pickType(lane);
    activate(1, type, lane, -OPENING_RANGE - 20, ONCOMING_SPEED[lane]);
    traffic.oncomingGap[lane] = VEHICLE_TYPES[type].length + rand(ONCOMING_GAP_MIN, ONCOMING_GAP_MAX);
  }
}

/** A rush of air for every vehicle that goes by close enough to feel it. */
function passBy(v) {
  const gap = Math.abs(v.x - player.x) - v.width / 2 - HORSE_HALF_WIDTH;
  if (gap < 1.7) whoosh(Math.sign(v.x - player.x) || 1, clamp(1 - gap / 1.7, 0.15, 1), v.length);
}

/** Writes the live vehicles into the instanced meshes. */
const _jolt = new THREE.Euler();
function drawTraffic() {
  for (let t = 0; t < vehicleMeshes.length; t++) vehicleMeshes[t].count = 0;
  let shadows = 0, beams = 0;
  for (let i = 0; i < POOL; i++) {
    const v = vehicles[i];
    if (!v.active) continue;
    const mesh = vehicleMeshes[v.type], k = mesh.count++;
    const bob = Math.sin(worldTime * 8.5 + v.seed) * 0.007;
    if (v.struck) {                                      // rocks on its springs after the blow
      const rock = Math.exp(-3.2 * v.hitAge) * Math.sin(v.hitAge * 17);
      _jolt.set(-0.045 * rock, 0, 0.07 * rock * v.hitSide);
      _m.compose(_p.set(v.x, bob + Math.abs(rock) * 0.07, v.z), _q.setFromEuler(_jolt), _s.set(1, 1, 1));
    } else _m.makeRotationY(v.dir < 0 ? 0 : Math.PI).setPosition(v.x, bob, v.z);
    mesh.setMatrixAt(k, _m);
    mesh.setColorAt(k, v.color);
    _m.makeScale(v.width * 1.36, 1, v.length * 1.16).setPosition(v.x, 0.015, v.z);
    contactShadows.setMatrixAt(shadows++, _m);
    const ahead = v.dir < 0 ? 1 : -1;                    // the lamps shine away from us on our side, toward us on the other
    _m.makeScale(v.width * 2.5, 1, BEAM_LENGTH * ahead).setPosition(v.x, 0.03, v.z - ahead * (v.length / 2 - 0.5));
    headBeams.setMatrixAt(beams++, _m);
  }
  for (let t = 0; t < vehicleMeshes.length; t++) flush(vehicleMeshes[t]);
  contactShadows.count = shadows;
  contactShadows.instanceMatrix.needsUpdate = true;
  headBeams.count = beams;
  headBeams.instanceMatrix.needsUpdate = true;
}

function vehicleHitByHorse() {
  for (let i = 0; i < POOL; i++) {
    const v = vehicles[i];
    if (v.active && v.dir < 0 &&
        Math.abs(v.z) < v.length / 2 + (v.z < 0 ? HORSE_NOSE : HORSE_RUMP) &&
        Math.abs(v.x - player.x) < v.width / 2 + HORSE_HALF_WIDTH - 0.07) return v;
  }
  return null;
}
