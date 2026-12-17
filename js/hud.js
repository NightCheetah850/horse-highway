'use strict';

/* =====================================================================
   HUD — DOM read-outs, menus and the countdown
   ===================================================================== */
const ui = Object.fromEntries([
  'hud', 'pauseBtn', 'distVal', 'speedVal', 'startScreen', 'startCta',
  'pauseScreen', 'qualityBtn', 'backHint', 'overScreen', 'finalVal', 'countdown', 'toast', 'flash',
].map((id) => [id, document.getElementById(id)]));
const numberFormat = new Intl.NumberFormat('en-US');
const readout = { distance: 0, speed: 0, shownDistance: -1, shownSpeed: -1 };

/** Numbers ease toward the truth, and the DOM is only written when a digit changes. */
function updateHud(dt) {
  readout.distance = damp(readout.distance, run.distance, 12, dt);
  readout.speed = damp(readout.speed, speed * 3.6, 5, dt);
  const metres = Math.round(readout.distance), kmh = Math.round(readout.speed);
  if (metres !== readout.shownDistance) {
    readout.shownDistance = metres;
    ui.distVal.textContent = numberFormat.format(metres);
  }
  if (kmh !== readout.shownSpeed) {
    readout.shownSpeed = kmh;
    ui.speedVal.textContent = kmh;
  }
}
function resetHud() {
  readout.distance = 0;
  readout.speed = speed * 3.6;
  updateHud(0);
}
/** A new element per step restarts the CSS pop animation. */
function showCountdown(text) {
  const mark = document.createElement('b');
  mark.textContent = text;
  ui.countdown.replaceChildren(mark);
  ui.countdown.hidden = false;
}
function hideCountdown() {
  ui.countdown.hidden = true;
  ui.countdown.replaceChildren();
}
/** A short note that floats up and fades on its own. */
function showToast(text) {
  const mark = document.createElement('b');
  mark.textContent = text;
  ui.toast.replaceChildren(mark);
}
function hideToast() {
  ui.toast.replaceChildren();
}
/** The white blink of an impact; removing and re-adding the class restarts it. */
function flashScreen() {
  ui.flash.classList.remove('on');
  void ui.flash.offsetWidth;
  ui.flash.classList.add('on');
}
function clearFlash() {
  ui.flash.classList.remove('on');
}
