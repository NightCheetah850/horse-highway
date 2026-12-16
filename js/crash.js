'use strict';

/* =====================================================================
   CRASH — a small rigid-body simulation for the horse, the rider and his hat
   Each body is a handful of contact points with impulse-based bounce and friction. The scene
   keeps moving at `speed`, so the road slides past at that velocity until everything stops.
   ===================================================================== */
const SUBSTEP = 1 / 120;
const _r = new THREE.Vector3(), _vp = new THREE.Vector3(), _n = new THREE.Vector3(), _t = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _up = new THREE.Vector3(), _axis = new THREE.Vector3();
const _ground = new THREE.Vector3(), _wheels = new THREE.Vector3();
const _dq = new THREE.Quaternion(), _qi = new THREE.Quaternion();

function makeRigid({ offset, half, points, lieRate, lieDamp, bounce, grip }) {
  const [a, b, c] = half;
  return {
    object: null, age: 0, still: 0, thump: 0, quiet: 0, bounce, grip, lieRate, lieDamp,
    offset: new THREE.Vector3(...offset),                  // centre of mass in the object's own frame
    pos: new THREE.Vector3(), vel: new THREE.Vector3(), omega: new THREE.Vector3(), quat: new THREE.Quaternion(),
    lie: new THREE.Vector3(),                              // where "up" should point once it has fallen
    invI: new THREE.Vector3(3 / (b * b + c * c), 3 / (a * a + c * c), 3 / (a * a + b * b)),
    points: points.map((p) => new THREE.Vector3(...p)),
  };
}
const pairs = (x, y, z) => [[-x, y, z], [x, y, z]];

// legs are left out on purpose: they buckle, so the body itself meets the road
const horseBody = makeRigid({
  offset: [0, 1.12, -0.2], half: [0.34, 0.45, 1.0], lieRate: 17, lieDamp: 4.6, bounce: 0.16, grip: 0.8,
  points: [...pairs(0.34, -0.34, -0.55), ...pairs(0.34, 0.34, -0.55), ...pairs(0.34, -0.34, 0.68), ...pairs(0.34, 0.34, 0.68),
    [0, -0.42, 0], [0, 0.78, -0.95], [0, 0.4, -1.22], [0, 0.28, 0.98]],
});
const riderBody = makeRigid({
  offset: [0, 0.33, 0], half: [0.22, 0.58, 0.15], lieRate: 10, lieDamp: 3, bounce: 0.22, grip: 0.7,
  points: [...pairs(0.22, -0.3, -0.13), ...pairs(0.22, -0.3, 0.13), ...pairs(0.24, 0.24, -0.12), ...pairs(0.24, 0.24, 0.12),
    [0, 0.52, 0], ...pairs(0.34, -0.52, -0.14), ...pairs(0.24, -1.0, -0.04)],
});
const ringOf = (count, radius, y) => Array.from({ length: count }, (_, i) => [Math.cos((i * Math.PI * 2) / count) * radius, y, Math.sin((i * Math.PI * 2) / count) * radius]);
const hatBody = makeRigid({
  offset: [0, 0.05, 0], half: [0.26, 0.1, 0.26], lieRate: 7, lieDamp: 1, bounce: 0.3, grip: 0.6,
  points: [...ringOf(8, 0.26, -0.052), ...ringOf(4, 0.09, 0.156)],     // brim and top of the crown
});
const bodies = [horseBody, riderBody, hatBody];
const crashScene = { side: 1, flank: false, nearby: [] };

function launch(body, object, velocity, spin) {
  scene.attach(object);                                    // keeps its world transform
  body.object = object;
  body.age = body.still = body.thump = body.quiet = 0;
  body.quat.copy(object.quaternion);
  body.pos.copy(body.offset).applyQuaternion(body.quat).add(object.position);
  body.vel.set(...velocity);
  body.omega.set(...spin);
}

/** World-space inverse inertia applied to a vector. */
const angular = (body, v, out) => out.copy(v).applyQuaternion(_qi.copy(body.quat).invert()).multiply(body.invI).applyQuaternion(body.quat);
function impulse(body, r, direction, strength) {
  body.vel.addScaledVector(direction, strength);
  body.omega.add(angular(body, _a.copy(r).cross(direction).multiplyScalar(strength), _b));
}
const massAt = (body, r, direction) => { _a.copy(r).cross(direction); return 1 + _a.dot(angular(body, _a, _b)); };
/** One contact point against a surface moving at `surface`; returns how hard it hit. */
function contact(body, r, normal, surface) {
  _vp.copy(body.omega).cross(r).add(body.vel).sub(surface);
  const vn = _vp.dot(normal);
  if (vn >= 0) return 0;
  const push = (-(1 + (vn < -2 ? body.bounce : 0)) * vn) / massAt(body, r, normal);
  impulse(body, r, normal, push);
  _vp.copy(body.omega).cross(r).add(body.vel).sub(surface);
  _t.copy(_vp).addScaledVector(normal, -_vp.dot(normal));
  const slide = _t.length();
  if (slide > 1e-3) {
    _t.multiplyScalar(-1 / slide);
    impulse(body, r, _t, Math.min(slide / massAt(body, r, _t), body.grip * push));
  }
  return -vn;
}

function stepRigid(body, dt) {
  body.age += dt;
  _ground.set(0, 0, speed);
  if (body.still > 0.5) { body.pos.z += speed * dt; return; }      // at rest on the road
  body.vel.y -= GRAVITY * dt;
  if (body.age > 0.1) {                                            // topple toward lying down
    _up.copy(UP).applyQuaternion(body.quat);
    if (body === horseBody) _n.copy(body.lie);
    else if (body === hatBody) _n.set(0, _up.y < 0 ? -1 : 1, 0);
    else { _n.set(_up.x, 0, _up.z); if (_n.lengthSq() < 0.02) _n.set(0, 0, -1); _n.normalize(); }
    _axis.crossVectors(_up, _n);
    const sin = _axis.length();
    if (sin > 1e-4) {                                             // a damped spring, so it settles without rolling on
      _axis.divideScalar(sin);
      body.omega.addScaledVector(_axis, (Math.atan2(sin, _up.dot(_n)) * body.lieRate - body.omega.dot(_axis) * body.lieDamp) * dt);
    }
  }
  body.pos.addScaledVector(body.vel, dt);
  const rate = body.omega.length();
  if (rate > 1e-4) body.quat.premultiply(_dq.setFromAxisAngle(_axis.copy(body.omega).divideScalar(rate), rate * dt)).normalize();

  let sink = 0, touching = false;
  for (let i = 0; i < body.points.length; i++) {
    _r.copy(body.points[i]).applyQuaternion(body.quat);
    const x = body.pos.x + _r.x, y = body.pos.y + _r.y, z = body.pos.z + _r.z;
    if (y < 0.02) touching = true;
    if (y < 0) {
      sink = Math.max(sink, -y);
      body.thump = Math.max(body.thump, contact(body, _r, UP, _ground));
    }
    if (y < 0.85) {                                                // median barrier and guard rail are solid
      const inMedian = x + MEDIAN_HALF + 0.28, inRail = -(ROAD_HALF + 0.22) - x;
      if (inMedian > 0) { contact(body, _r, _n.set(-1, 0, 0), _ground); body.pos.x -= inMedian * 0.5; }
      if (inRail > 0) { contact(body, _r, _n.set(1, 0, 0), _ground); body.pos.x += inRail * 0.5; }
    }
    for (let k = 0; k < crashScene.nearby.length; k++) {           // the vehicles around are solid too
      const v = crashScene.nearby[k];
      const px = v.width / 2 - Math.abs(x - v.x), pz = v.length / 2 - Math.abs(z - v.z), py = v.height - y;
      if (!v.active || px <= 0 || pz <= 0 || py <= 0) continue;
      let depth;
      if (py < px && py < pz) { _n.set(0, 1, 0); depth = py; }
      else if (px < pz) { _n.set(Math.sign(x - v.x) || 1, 0, 0); depth = px; }
      else { _n.set(0, 0, Math.sign(z - v.z) || 1); depth = pz; }
      _wheels.set(0, 0, speed - v.speed);
      body.thump = Math.max(body.thump, contact(body, _r, _n, _wheels));
      body.pos.addScaledVector(_n, depth * 0.5);
    }
  }
  body.pos.y += sink;
  if (touching) {
    const drag = Math.exp(-2.6 * dt);
    body.omega.multiplyScalar(drag);
    body.vel.x *= drag;
  }
  const resting = touching && body.omega.lengthSq() < 0.1 && _vp.copy(body.vel).sub(_ground).lengthSq() < 0.12;
  body.still = resting && body.age > 1 ? body.still + dt : 0;
}

function launchRagdoll(vehicle) {
  const dx = player.x - vehicle.x;
  let away = Math.sign(dx) || (Math.random() < 0.5 ? -1 : 1);
  const flank = Math.abs(dx) > vehicle.width * 0.42;               // a glancing blow from the side
  if (!flank && player.x > -3.2) away = -1;                        // fall clear of the median...
  if (!flank && player.x < -10) away = 1;                          // ...and of the guard rail
  crashScene.side = away;
  crashScene.flank = flank;
  crashScene.nearby = vehicles.filter((v) => v.active && v.dir < 0 && Math.abs(v.z) < 26);
  reins.visible = false;
  horseShadow.visible = false;
  horseBody.lie.set(away, 0.05, 0).normalize();

  launch(hatBody, player.rider.hat, [away * rand(0.8, 2.2), rand(5.6, 7), -rand(0.5, 2.5)], [-rand(5, 9), rand(-7, 7), rand(-5, 5)]);
  launch(riderBody, player.rider.group,
    flank ? [away * 2.1, 4.3, -1.4] : [away * rand(0.5, 1.2), 4.5, -2.5],
    flank ? [-2.5, rand(-2, 2), -away * 5] : [-rand(5, 6.5), rand(-1.5, 1.5), -away * rand(1, 2.5)]);
  launch(horseBody, player.tilt,
    flank ? [away * 3, 1.2, 0.6] : [away * 1.5, 1.6, 1.4],
    flank ? [-0.7, away * 1.2, -away * 3.4] : [-2.2, rand(-0.8, 0.8), -away * 3]);
}

function updateRagdoll(dt) {
  for (let left = dt; left > 1e-5; left -= SUBSTEP) {
    const h = Math.min(left, SUBSTEP);
    for (let i = 0; i < bodies.length; i++) stepRigid(bodies[i], h);
  }
  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i];
    body.object.quaternion.copy(body.quat);
    body.object.position.copy(body.pos).sub(_v.copy(body.offset).applyQuaternion(body.quat));
    body.quiet -= dt;
    if (body.thump > 2 && body.quiet <= 0 && body !== hatBody) {     // every hard landing raises dust
      const strength = clamp(body.thump / 8, 0.25, 1), heavy = body === horseBody;
      emitDust(body.pos.x, 0.08, body.pos.z, Math.round(6 + strength * (heavy ? 22 : 10)), 1.3 + strength * 2, speed, heavy ? 2.3 : 1.5);
      bodyThud(strength, heavy);
      body.quiet = 0.22;
    }
    body.thump = 0;
  }

  // the legs kick a few more times, then lie still
  player.phase = (player.phase + dt * 2.6 * Math.exp(-horseBody.age * 1.7)) % 1;
  player.horse.pose(player.phase);
  const { arms, legs, torso } = player.rider, age = riderBody.age, wild = Math.exp(-age * 1.3), limp = 1 - wild;
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1;
    arms[i].rotation.set(Math.sin(age * 13 + i * 2.1) * 1.3 * wild - 0.6 * limp, 0, s * (0.5 + Math.sin(age * 9 + i) * 0.8 * wild + 0.75 * limp));
    legs[i].rotation.set(Math.sin(age * 10 + i * 3) * 0.85 * wild - 0.24 * limp, 0, s * (0.2 * wild - 0.22 * limp));
  }
  torso.rotation.set(Math.sin(age * 7) * 0.35 * wild - 0.04, 0, 0);
}
