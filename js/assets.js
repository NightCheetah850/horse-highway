'use strict';

/* =====================================================================
   ASSETS — procedural textures, geometry helpers and the horse model
   ===================================================================== */

/** Tileable value noise on a period × period lattice. u and v are in texture space. */
function makeNoise(period, seed) {
  const cells = new Float32Array(period * period);
  let s = seed >>> 0;
  for (let i = 0; i < cells.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    cells[i] = s / 4294967296;
  }
  return (u, v) => {
    const x = wrap(u, 1) * period, y = wrap(v, 1) * period;
    const x0 = Math.floor(x) % period, y0 = Math.floor(y) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    let fx = x - Math.floor(x), fy = y - Math.floor(y);
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const a = cells[y0 * period + x0], b = cells[y0 * period + x1];
    const c = cells[y1 * period + x0], d = cells[y1 * period + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

function dataTexture(data, size, srgb = false) {
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function makeCloudTexture() {
  const size = 256, data = new Uint8Array(size * size * 4);
  const octaves = [makeNoise(4, 11), makeNoise(8, 23), makeNoise(16, 37), makeNoise(32, 41), makeNoise(64, 53)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let value = 0, amp = 0.5;
      for (let o = 0; o < octaves.length; o++) { value += octaves[o](x / size, y / size) * amp; amp *= 0.52; }
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.min(255, value * 262);
      data[i + 3] = 255;
    }
  }
  return dataTexture(data, size);
}

function makeNormalTexture(size, strength, seed) {
  const height = new Float32Array(size * size);
  const a = makeNoise(32, seed), b = makeNoise(128, seed + 1);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) height[y * size + x] = a(x / size, y / size) * 0.4 + b(x / size, y / size) * 0.6 + Math.random() * 0.3;
  }
  const data = new Uint8Array(size * size * 4);
  const at = (x, y) => height[wrap(y, size) * size + wrap(x, size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      _v.set((at(x - 1, y) - at(x + 1, y)) * strength, (at(x, y - 1) - at(x, y + 1)) * strength, 1).normalize();
      const i = (y * size + x) * 4;
      data[i] = (_v.x * 0.5 + 0.5) * 255;
      data[i + 1] = (_v.y * 0.5 + 0.5) * 255;
      data[i + 2] = (_v.z * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  return dataTexture(data, size);
}

const ROAD_TILE = 12; // metres of road per texture repeat

/** Colour and roughness maps for the whole road cross-section: asphalt, wear and paint. */
function makeRoadTextures() {
  const W = 1024, H = 512;
  const pxm = W / (ROAD_HALF * 2), pym = H / ROAD_TILE;
  const colorCanvas = document.createElement('canvas'), roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = W;
  colorCanvas.height = roughCanvas.height = H;
  const cg = colorCanvas.getContext('2d'), rg = roughCanvas.getContext('2d');
  const cimg = cg.createImageData(W, H), rimg = rg.createImageData(W, H);
  const coarse = makeNoise(24, 3), fine = makeNoise(256, 5);
  const laneStart = MEDIAN_HALF + INNER_SHOULDER, laneEnd = laneStart + LANES * LANE_WIDTH;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H, ax = Math.abs(x / pxm - ROAD_HALF);
      let r = 93, g = 93, b = 103, rough = 205;
      const n = (fine(u * 2, v) - 0.5) * 15 + (coarse(u, v) - 0.5) * 14 + (Math.random() - 0.5) * 9;
      if (ax > laneStart && ax < laneEnd) {           // polished wheel tracks
        const fromCentre = Math.abs(((ax - laneStart) % LANE_WIDTH) - LANE_WIDTH / 2);
        const track = Math.max(0, 1 - Math.abs(fromCentre - 0.85) / 0.42);
        r -= track * 10; g -= track * 10; b -= track * 9; rough -= track * 42;
      }
      if (ax > laneEnd + 0.25) { r += 16; g += 12; b += 4; rough = 232; }   // gritty shoulder
      if (ax < MEDIAN_HALF) { r = 194; g = 192; b = 184; rough = 232; }     // concrete median
      const i = (y * W + x) * 4;
      cimg.data[i] = r + n; cimg.data[i + 1] = g + n; cimg.data[i + 2] = b + n; cimg.data[i + 3] = 255;
      rimg.data[i + 1] = rough + n * 0.6; rimg.data[i + 3] = 255;
    }
  }
  cg.putImageData(cimg, 0, 0);
  rg.putImageData(rimg, 0, 0);
  const paint = (mx, width, color, dash) => {
    const px = (mx + ROAD_HALF - width / 2) * pxm, length = dash ? dash * pym : H;
    cg.fillStyle = color; cg.fillRect(px, 0, width * pxm, length);
    rg.fillStyle = 'rgb(0,135,0)'; rg.fillRect(px, 0, width * pxm, length);
  };
  for (const side of [-1, 1]) {
    paint(side * (MEDIAN_HALF + 0.12), 0.12, '#eeba52');          // double yellow median line
    paint(side * (MEDIAN_HALF + 0.36), 0.12, '#eeba52');
    for (let k = 1; k < LANES; k++) paint(side * (laneStart + LANE_WIDTH * k), 0.15, '#f7f4ea', 4);
    paint(side * (laneEnd + 0.12), 0.18, '#f7f4ea');
  }
  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  for (const t of [map, roughnessMap]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return { map, roughnessMap };
}

function makeGroundTexture() {
  const size = 256, data = new Uint8Array(size * size * 4);
  const patch = makeNoise(4, 71), mid = makeNoise(16, 73), tuft = makeNoise(64, 79);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const straw = smooth(0.35, 0.7, patch(u, v) * 0.7 + mid(u, v) * 0.3);
      const dark = smooth(0.62, 0.85, tuft(u, v)) * 24;
      const grain = (Math.random() - 0.5) * 20;
      const i = (y * size + x) * 4;
      data[i] = lerp(104, 156, straw) - dark + grain;       // fresh grass with sunlit patches
      data[i + 1] = lerp(150, 176, straw) - dark + grain;
      data[i + 2] = lerp(82, 92, straw) - dark + grain;
      data[i + 3] = 255;
    }
  }
  return dataTexture(data, size, true);
}

/** Soft rounded rectangle used as a contact shadow under vehicles and the horse. */
function makeContactShadowTexture() {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const qx = Math.abs((x + 0.5) / size * 2 - 1) - 0.42, qy = Math.abs((y + 0.5) / size * 2 - 1) - 0.52;
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 0.22;
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = 255 * (1 - smooth(-0.22, 0.24, d));
    }
  }
  return dataTexture(data, size);
}

/** A soft, ragged patch of mist. */
function makeMistTexture() {
  const size = 64, data = new Uint8Array(size * size * 4);
  const lumps = makeNoise(5, 133), wisps = makeNoise(16, 139);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, r = Math.hypot(u * 2 - 1, v * 2 - 1);
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = 255 * (1 - smooth(0.25, 1, r)) * clamp(lumps(u, v) * 1.1 + wisps(u, v) * 0.5 - 0.25, 0, 1);
    }
  }
  const texture = dataTexture(data, size);
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/* ---------- geometry helpers: flat-coloured parts that merge into one draw call ---------- */

function tinted(geometry, color) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  const count = g.attributes.position.count, colors = new Float32Array(count * 3);
  _c.set(color);
  for (let i = 0; i < count; i++) _c.toArray(colors, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
const merge = (parts) => mergeGeometries(parts, false);
const boxPart = (w, h, d, x, y, z, color) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
const cylPart = (rTop, rBottom, h, seg, x, y, z, color) => tinted(new THREE.CylinderGeometry(rTop, rBottom, h, seg).translate(x, y, z), color);
const ballPart = (r, x, y, z, color, ws = 10, hs = 8) => tinted(new THREE.SphereGeometry(r, ws, hs).translate(x, y, z), color);

/** A tapered cylinder running from point a to point b. */
function limbPart(a, b, r0, r1, color, seg = 8) {
  const from = new THREE.Vector3(...a), dir = new THREE.Vector3(...b).sub(from), length = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, length, seg);
  g.translate(0, length / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  g.translate(from.x, from.y, from.z);
  return tinted(g, color);
}

/* ---------- horse model ---------- */

function base64ToBuffer(text) {
  const bin = atob(text), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/**
 * Horse.glb, in order of preference: our own copy in assets/, the three.js website's copy and,
 * when both fail, the procedural horse built in player.js. The single-file build also carries an
 * embedded copy, for pages that may not fetch anything else.
 */
async function loadHorseGltf() {
  const loader = new GLTFLoader();
  // A page opened straight from disk cannot fetch the file next to it, so it goes to the website copy.
  // The published-artifact viewer only lets pages fetch scripts from CDNs, so it goes straight to the embedded copy.
  const sources = window.claude || testFlags?.noUrl ? [] : (location.protocol === 'file:' ? [HORSE_URL] : HORSE_SOURCES);
  for (const url of sources) {
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 6000);
    try {
      const res = await fetch(url, { signal: abort.signal });
      if (res.ok) return { gltf: await loader.parseAsync(await res.arrayBuffer(), ''), source: 'url' };
    } catch (err) { /* offline, blocked or missing: try the next copy */ }
    finally { clearTimeout(timer); }
  }
  const data = document.getElementById('horseData');
  if (data && !testFlags?.noEmbed) {
    try {
      return { gltf: await loader.parseAsync(base64ToBuffer(data.textContent.trim()), ''), source: 'embedded' };
    } catch (err) { /* fall through to the procedural horse */ }
  }
  return null;
}

/**
 * The model ships without normals. Build smooth ones for the rest pose and for every gallop
 * frame, welding vertices that share a position so colour seams do not crease.
 */
function addSmoothMorphNormals(geometry) {
  const position = geometry.attributes.position, index = geometry.index, n = position.count;
  const weld = new Int32Array(n), seen = new Map();
  for (let i = 0; i < n; i++) {
    const key = `${position.getX(i).toFixed(1)},${position.getY(i).toFixed(1)},${position.getZ(i).toFixed(1)}`;
    if (!seen.has(key)) seen.set(key, i);
    weld[i] = seen.get(key);
  }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e = new THREE.Vector3();
  const corners = index ? index.count : n;
  const normalsFor = (coords) => {
    const sum = new Float32Array(n * 3), out = new Float32Array(n * 3);
    for (let t = 0; t < corners; t += 3) {
      const ia = index ? index.getX(t) : t, ib = index ? index.getX(t + 1) : t + 1, ic = index ? index.getX(t + 2) : t + 2;
      a.fromArray(coords, ia * 3); b.fromArray(coords, ib * 3); c.fromArray(coords, ic * 3);
      c.sub(b); e.subVectors(a, b); c.cross(e);
      for (const i of [weld[ia], weld[ib], weld[ic]]) { sum[i * 3] += c.x; sum[i * 3 + 1] += c.y; sum[i * 3 + 2] += c.z; }
    }
    for (let i = 0; i < n; i++) a.fromArray(sum, weld[i] * 3).normalize().toArray(out, i * 3);
    return out;
  };
  const rest = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.fromBufferAttribute(position, i).toArray(rest, i * 3);
  const restNormals = normalsFor(rest);
  geometry.setAttribute('normal', new THREE.BufferAttribute(restNormals, 3));
  const frame = new Float32Array(n * 3);
  geometry.morphAttributes.normal = geometry.morphAttributes.position.map((target) => {
    for (let i = 0; i < n; i++) {
      frame[i * 3] = rest[i * 3] + target.getX(i);
      frame[i * 3 + 1] = rest[i * 3 + 1] + target.getY(i);
      frame[i * 3 + 2] = rest[i * 3 + 2] + target.getZ(i);
    }
    const delta = normalsFor(frame);
    for (let i = 0; i < delta.length; i++) delta[i] -= restNormals[i];
    return new THREE.BufferAttribute(delta, 3);
  });
}
