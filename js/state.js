'use strict';

/* =====================================================================
   STATE MACHINE — start → playing ⇄ paused → countdown, crash → over
   ===================================================================== */
const input = { left: false, right: false, fingers: [] };
const flow = { crashTime: 0, crashSim: 0, overAt: 0, countFrom: 0, counted: 0, goUntil: 0, finalDistance: 0, hit: null };

/** -1, 0 or +1. Keys win; otherwise the finger that touched down last. */
function steerInput() {
  const keys = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  if (keys) return keys;
  return input.fingers.length ? input.fingers[input.fingers.length - 1].side : 0;
}
function clearInput() {
  input.left = input.right = false;
  input.fingers.length = 0;
}

/* ---------- back button: one history entry stands between the game and leaving ---------- */
let backGuard = false;
function armBackGuard() {
  if (backGuard) return;
  try {
    history.pushState({ chr: 'guard' }, '');
    backGuard = true;
  } catch (err) { /* sandboxed frames may refuse; the other pause triggers still work */ }
}

/* ---------- transitions ---------- */
function startRun() {
  if (state !== 'start') return;
  unlockAudio();
  armBackGuard();
  clearInput();
  state = 'playing';
  run.time = 0;
  run.distance = 0;
  run.milestone = MILESTONE;
  speed = BASE_SPEED;                       // full gallop from the first stride
  resetHud();
  ui.startScreen.hidden = true;
  ui.hud.hidden = false;
}
function pauseGame() {
  if (state !== 'playing' && state !== 'countdown') return;
  state = 'paused';
  clearInput();
  hideCountdown();
  ui.backHint.hidden = true;
  ui.pauseScreen.hidden = false;
  muteWorld();
}
function resumeGame() {
  if (state !== 'paused') return;
  unlockAudio();
  armBackGuard();
  clearInput();
  ui.pauseScreen.hidden = true;
  state = 'countdown';
  flow.countFrom = performance.now();
  flow.counted = -1;
}
/** Runs while the world is frozen; hands control back after the last number. */
function updateCountdown(now) {
  const step = Math.floor((now - flow.countFrom) / 1000);
  if (step === flow.counted) return;
  flow.counted = step;
  if (step < COUNTDOWN_SECONDS) {
    showCountdown(COUNTDOWN_SECONDS - step);
    countdownBell(false);
  } else {
    showCountdown('GO!');
    countdownBell(true);
    unmuteWorld(1);
    state = 'playing';
    flow.goUntil = now + 900;
  }
}
function crash(vehicle) {
  state = 'crash';
  flow.crashTime = flow.crashSim = 0;
  flow.finalDistance = Math.round(run.distance);
  clearInput();
  hideCountdown();
  hideToast();
  flow.hit = vehicle;
  Object.assign(vehicle, { struck: true, hitAge: 0, hitSide: Math.sign(player.x - vehicle.x) || 1 });

  // where the two met: the vehicle's rear face, or its flank for a glancing blow
  const flank = Math.abs(player.x - vehicle.x) > vehicle.width * 0.42;
  const hitX = flank ? vehicle.x + (vehicle.hitSide * vehicle.width) / 2 : player.x;
  const hitZ = clamp(-0.9, vehicle.z - vehicle.length / 2, vehicle.z + vehicle.length / 2);

  speed = Math.max(7, vehicle.speed * 0.55);       // momentum is lost in the blow
  launchRagdoll(vehicle);
  burstImpact(hitX, 1.2, hitZ, vehicle);
  emitDust(player.x, 0.1, 0, 30, 2.8, speed, 2);
  aimCrashCamera();
  flashScreen();
  crashThud();
  duckMusic(0.35, 0.15);
  try { navigator.vibrate?.([70, 50, 110]); } catch (err) { /* not every phone allows it */ }
}
function showGameOver() {
  state = 'over';
  flow.overAt = performance.now();
  ui.finalVal.textContent = numberFormat.format(flow.finalDistance);
  ui.hud.hidden = true;
  ui.overScreen.hidden = false;
  gameOverChime();
}
/** Everything a run touches goes back to its first frame. */
function restartRun() {
  if (state !== 'over' || performance.now() - flow.overAt < 600) return;
  unlockAudio();
  armBackGuard();
  clearInput();
  hideCountdown();
  hideToast();
  clearFlash();
  restorePlayer();
  clearDust();
  resetEffects();
  speed = BASE_SPEED;
  run.time = 0;
  run.distance = 0;
  run.milestone = MILESTONE;
  flow.crashTime = flow.crashSim = flow.goUntil = 0;
  flow.hit = null;
  populateTraffic();
  resetCamera();
  resetAudio();
  resetHud();
  posePlayer(0);
  state = 'playing';
  ui.overScreen.hidden = true;
  ui.hud.hidden = false;
}

/* ---------- menus ---------- */
ui.startScreen.addEventListener('click', startRun);
ui.pauseScreen.addEventListener('click', resumeGame);
ui.overScreen.addEventListener('click', restartRun);
ui.pauseBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  unlockAudio();
  pauseGame();
  ui.pauseBtn.blur();
});

/* ---------- touch: hold the left or right half ---------- */
const onButton = (event) => event.target instanceof Element && event.target.closest('button') !== null;
const sideOf = (touch) => (touch.clientX < window.innerWidth / 2 ? -1 : 1);
const riding = () => state === 'playing' || state === 'countdown';

window.addEventListener('touchstart', (event) => {
  if (onButton(event)) return;
  if (riding()) event.preventDefault();
  for (const touch of event.changedTouches) input.fingers.push({ id: touch.identifier, side: sideOf(touch) });
}, { passive: false });
window.addEventListener('touchmove', (event) => {
  event.preventDefault();
  for (const touch of event.changedTouches) {
    const finger = input.fingers.find((f) => f.id === touch.identifier);
    if (finger) finger.side = sideOf(touch);
  }
}, { passive: false });
function liftFingers(event) {
  for (const touch of event.changedTouches) {
    const i = input.fingers.findIndex((f) => f.id === touch.identifier);
    if (i >= 0) input.fingers.splice(i, 1);
  }
}
window.addEventListener('touchend', liftFingers);
window.addEventListener('touchcancel', liftFingers);
window.addEventListener('contextmenu', (event) => event.preventDefault());
document.addEventListener('gesturestart', (event) => event.preventDefault());

/* ---------- keyboard ---------- */
const LEFT_KEYS = ['ArrowLeft', 'KeyA'], RIGHT_KEYS = ['ArrowRight', 'KeyD'];
window.addEventListener('keydown', (event) => {
  if (LEFT_KEYS.includes(event.code)) { input.left = true; event.preventDefault(); }
  else if (RIGHT_KEYS.includes(event.code)) { input.right = true; event.preventDefault(); }
  else if (event.repeat) return;
  else if (event.code === 'Escape' || event.code === 'KeyP') {
    if (state === 'paused') resumeGame();
    else pauseGame();
  } else if ((event.code === 'Enter' || event.code === 'Space') && !onButton(event)) {
    event.preventDefault();
    if (state === 'start') startRun();
    else if (state === 'paused') resumeGame();
    else if (state === 'over') restartRun();
  }
});
window.addEventListener('keyup', (event) => {
  if (LEFT_KEYS.includes(event.code)) input.left = false;
  else if (RIGHT_KEYS.includes(event.code)) input.right = false;
});

/* ---------- leaving: Back, tab switch, lost focus ---------- */
window.addEventListener('popstate', () => {
  backGuard = false;
  if (riding()) pauseGame();                 // the first Back pauses...
  if (state === 'paused') ui.backHint.hidden = false;   // ...and the next one really leaves
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  pauseGame();
  suspendAudio();
});
window.addEventListener('blur', () => {
  clearInput();
  pauseGame();
});
