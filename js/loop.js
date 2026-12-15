'use strict';

/* =====================================================================
   LOOP — camera, adaptive quality, the frame and start-up
   ===================================================================== */
const quality = { low: false, manual: false, time: 0, frames: 0, slowSeconds: 0 };
const view = { menu: 1, crash: 0, x: 0, z: 0, fov: CAMERA_FOV, orbit: 0, wide: 0 };
let lastFrame = 0, redraw = true, hold = false;

function resize() {
  const width = canvas.clientWidth || window.innerWidth, height = canvas.clientHeight || window.innerHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, quality.low ? LOW_PIXEL_RATIO : MAX_PIXEL_RATIO);
  renderer.setPixelRatio(ratio);
  renderer.setSize(width, height, false);
  composer.setPixelRatio(ratio);
  composer.setSize(width, height);
  fxaaPass.material.uniforms.resolution.value.set(1 / (width * ratio), 1 / (height * ratio));
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  redraw = true;
}

/* ---------- adaptive quality: drop bloom and resolution if the phone struggles ---------- */
function setQuality(low) {
  quality.low = low;
  bloomPass.enabled = !low;
  speedPass.enabled = !low;
  ui.qualityBtn.textContent = `Quality: ${low ? 'Low' : 'High'}`;
  resize();
}
ui.qualityBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  quality.manual = true;
  setQuality(!quality.low);
});
function watchFrameRate(seconds) {
  if (quality.low || quality.manual || state !== 'playing' || run.time < 2 || seconds > 0.5) {
    quality.time = quality.frames = 0;
    if (state !== 'playing') quality.slowSeconds = 0;
    return;
  }
  quality.time += seconds;
  quality.frames++;
  if (quality.time < 1) return;
  quality.slowSeconds = quality.frames / quality.time < LOW_FPS ? quality.slowSeconds + 1 : 0;
  quality.time = quality.frames = 0;
  if (quality.slowSeconds >= 3) setQuality(true);
}

/* ---------- camera: the horse stays on the vertical centre line of the screen ---------- */
function resetCamera() {
  view.menu = view.crash = view.z = view.orbit = view.wide = 0;
  view.x = player.x;
  view.fov = CAMERA_FOV;
}
/** Picks the side to swing round to after a hit: one with a clear view of the fallen horse. */
function aimCrashCamera() {
  const away = crashScene.side, x = player.x + away * 1.2, z = 0.8;
  const clear = (theta) => {
    const cx = Math.min(-0.9, x + Math.sin(theta) * 8.2), cz = z + Math.cos(theta) * 8.2;
    for (let s = 0.1; s <= 1; s += 0.15) {
      const px = lerp(x, cx, s), py = lerp(0.6, 4.4, s), pz = lerp(z, cz, s);
      for (const v of crashScene.nearby) {
        if (Math.abs(px - v.x) < v.width / 2 + 0.3 && Math.abs(pz - v.z) < v.length / 2 + 0.6 && py < v.height + 0.3) return false;
      }
    }
    return true;
  };
  // a three-quarter view from the side the legs point to is the clearest picture of a fall
  view.orbit = [-away * 0.62, -away * 0.38, away * 0.6, -away * 0.18].find(clear) ?? 0;
}
function updateCamera(dt) {
  const crashed = state === 'crash' || state === 'over';
  view.menu = state === 'start' || state === 'loading' ? 1 : Math.max(0, view.menu - dt / 1.5);
  view.crash = crashed ? Math.min(1, view.crash + dt / 1.1) : 0;
  const m = smooth(0, 1, view.menu), k = smooth(0, 1, view.crash);
  if (crashed) {                                       // frame the horse, leaning a little toward its rider
    const { pos } = horseBody, rider = riderBody.pos;
    view.x = damp(view.x, pos.x - crashScene.side * 0.2 + clamp((rider.x - pos.x) * 0.2, -0.6, 0.6), 6, dt);
    view.z = damp(view.z, clamp(pos.z - 0.2 + clamp((rider.z - pos.z) * 0.25, -0.9, 0.9), -7, 9), 5, dt);
  } else {
    view.x = player.x;                                 // never lags while riding
    view.z = 0;
  }
  // the lens opens again as the rider is thrown clear, so both stay in the picture
  const apart = crashed ? Math.hypot(riderBody.pos.x - horseBody.pos.x, riderBody.pos.z - horseBody.pos.z) : 0;
  view.wide = damp(view.wide, clamp((apart - 2.5) / 3, 0, 1), 2.5, dt);
  const pace = clamp((speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED), 0, 1);
  view.fov = damp(view.fov, lerp(CAMERA_FOV, CAMERA_FOV_FAST, pace), 2.5, dt);

  // narrow portrait screens step back a little to show more road
  const tall = clamp((0.75 - camera.aspect) / 0.3, 0, 1);
  const theta = (-0.6 + Math.sin(worldTime * 0.21) * 0.17) * m + view.orbit * k;   // menu: a slow orbit
  const radius = lerp(lerp(CAMERA_BACK + tall * 0.9, 6.4, m), 8.2, k);
  const height = lerp(lerp(CAMERA_HEIGHT + tall * 0.35, 2.3, m), 4.4, k);
  const lead = lerp(lerp(8, 0, m), 0, k);
  const targetY = lerp(lerp(1.4, 2.75, m), 0.35, k);
  const fov = lerp(lerp(view.fov, 60, m), 56 + view.wide * 8, k);                                  // the hit pulls the lens in

  // camera, look target and horse share one vertical plane, so the horse cannot drift off centre
  let camX = view.x + Math.sin(theta) * radius;
  if (crashed) camX = Math.min(camX, lerp(camX, -0.9, k));                          // stay on our side of the median
  camera.position.set(camX, height, view.z + Math.cos(theta) * radius);
  _w.set(view.x - Math.sin(theta) * lead, targetY, view.z - Math.cos(theta) * lead);
  camera.lookAt(_w);
  if (state === 'crash') {
    const shake = 0.42 * Math.exp(-4 * flow.crashTime);
    camera.position.x += Math.sin(flow.crashTime * 61) * shake;
    camera.position.y += Math.sin(flow.crashTime * 47 + 1) * shake * 0.7;
    camera.rotateZ(Math.sin(flow.crashTime * 38) * shake * 0.09);
  }
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  sun.target.position.set(view.x + 3, 0, -12);
  sun.position.copy(sun.target.position).add(SUN_OFFSET);
  for (let i = 0; i < hills.length; i++) hills[i].position.x = camera.position.x * hills[i].userData.parallax;
}

/* ---------- one step of the world ---------- */
function onHoof(foot, delay) {
  hoofClop(foot, delay);
  const hoof = player.horse.hooves[foot];
  emitDust(player.x + hoof.x, 0.04, hoof.z, 3, 0.9, speed * 0.55);
}

function simulate(dt) {
  let step = dt;
  if (state === 'crash') {                                  // hit-stop, slow motion, then ease back
    flow.crashTime += dt;
    step = flow.crashTime < CRASH_HITSTOP ? 0 : dt * lerp(0.35, 1, smooth(CRASH_SLOWMO, CRASH_SLOWMO + 0.4, flow.crashTime));
  }
  const crashed = state === 'crash' || state === 'over';

  if (state === 'playing') {
    run.time += step;
    speed = speedCurve(run.time);
    run.distance += speed * step;
    steer(steerInput(), step);
    if (run.distance >= run.milestone) {
      showToast(`${numberFormat.format(run.milestone)} m`);
      milestoneChime();
      run.milestone += MILESTONE;
    }
  } else if (crashed) {
    flow.crashSim += step;
    speed *= Math.exp(-2.2 * step);
    if (speed < 0.05) speed = 0;
  }
  scroll += speed * step;
  updateTraffic(step);

  if (state === 'playing' || state === 'start') {
    advanceGallop(step, onHoof);
    posePlayer(step);
  }
  if (state === 'playing') {
    const hit = vehicleHitByHorse();
    if (hit) crash(hit);
  }
  if (crashed) updateRagdoll(step);
  if (state === 'crash' && flow.crashTime >= CRASH_TO_MENU) showGameOver();
  updateScenery(step);
  updateDust(step);
  updateEffects(step);
}

/* ---------- speed blur: grows with pace and spreads from where the road vanishes ---------- */
function updateSpeedLook() {
  const { uStrength, uPulse, uCenter } = speedPass.uniforms;
  const crashed = state === 'crash' || state === 'over';
  uStrength.value = crashed ? 0 : smooth(18, 50, speed) * 0.85 * (1 - view.menu);
  uPulse.value = state === 'crash' ? 0.7 * Math.exp(-5 * flow.crashTime) : 0;
  _w.set(view.x, 1.2, view.z - 140).project(camera);
  uCenter.value.set(clamp(_w.x * 0.5 + 0.5, 0.2, 0.8), clamp(_w.y * 0.5 + 0.5, 0.35, 0.85));
}

/* ---------- the frame ---------- */
function frame(now) {
  const seconds = lastFrame ? (now - lastFrame) / 1000 : 1 / 60;
  lastFrame = now;
  const dt = clamp(seconds, 0, 0.05);

  if (state === 'countdown') updateCountdown(now);
  else if (state !== 'paused' && !hold) simulate(dt);
  if (state === 'playing' && flow.goUntil && now > flow.goUntil) {
    flow.goUntil = 0;
    hideCountdown();
  }
  const frozen = state === 'paused' || state === 'countdown';
  if (state === 'playing' || state === 'crash') updateHud(dt);
  if (!frozen) updateAudio(dt);
  if (state === 'paused' && !redraw) return;               // nothing changes: save the battery

  updateCamera(dt);
  drawTraffic();
  updateSpeedLook();
  dustUniforms.uScale.value = renderer.domElement.height * camera.projectionMatrix.elements[5] / 2;
  composer.render(dt);
  redraw = false;
  watchFrameRate(seconds);
}

/* ---------- start-up ---------- */
async function boot() {
  player.group.visible = false;
  resize();
  new ResizeObserver(resize).observe(canvas);
  renderer.setAnimationLoop(frame);

  let horse = null;
  try {
    const model = await loadHorseGltf();
    if (model) horse = makeGltfHorse(model.gltf, model.source);
  } catch (err) {
    console.warn('Horse model unavailable, riding the procedural one.', err);
  }
  setHorse(horse || makeProceduralHorse());
  player.group.visible = true;
  speed = MENU_SPEED;
  view.x = player.x;
  populateTraffic();
  state = 'start';
  ui.startCta.textContent = 'Tap anywhere to start';
}

if (testFlags) {
  window.__chr = {
    get state() { return state; },
    get speed() { return speed; },
    get scroll() { return scroll; },
    set hold(value) { hold = value; },
    run, flow, input, player, vehicles, traffic, camera, view, quality, audio, renderer, scene, bodies, crashScene,
    startRun, pauseGame, resumeGame, restartRun, crash, setQuality, simulate, steerInput,
    findDeadEnd, speedCurve, limits: { X_MIN, X_MAX, ROAD_HALF },
    hoofClop, crashThud, bodyThud, whoosh, milestoneChime, gameOverChime, countdownBell, muteWorld, unmuteWorld,
    populateTraffic, activate, openStarts, updateCamera,
  };
}
boot();
