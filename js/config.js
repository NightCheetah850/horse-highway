'use strict';
window.__chrStarted = true;

/* =====================================================================
   CONFIG — every tuning constant lives here
   ===================================================================== */

// Speed curve:  v(t) = MAX_SPEED - (MAX_SPEED - BASE_SPEED) * e^(-SPEED_RAMP * t)
// With these values: 120 km/h the moment a run starts, ~147 after one minute, ~163 after two.
const BASE_SPEED = 360 / 3.6;          // m/s: THE STARTING SPEED (km/h / 3.6). Change the 360 to change it
const START_SPEED_KMH = 360;           // (for reference only)
const MAX_SPEED = 540 / 3.6;           // m/s the top speed (km/h / 3.6)
const SPEED_RAMP = 0.01;               // 1/s, higher reaches top speed sooner
const MENU_SPEED = 22;                 // m/s behind the start screen

// Steering
const LATERAL_ACCEL = 40;              // m/s² sideways while a side is held
const LATERAL_MAX = 8.6;               // m/s sideways top speed
const LATERAL_DAMPING = 9;             // 1/s sideways friction after release
const EDGE_SOFT = 1.1;                 // m over which the road edge slows you down

// Road layout
const LANE_WIDTH = 3.5;                // m
const LANES = 3;                       // lanes per direction
const MEDIAN_HALF = 0.55;              // half width of the median strip
const INNER_SHOULDER = 0.55;           // between the median and the first lane
const OUTER_SHOULDER = 1.2;

// Traffic
const TRAFFIC_SPAWN_RATE = 0.62;       // same-direction vehicles you meet per second at BASE_SPEED
const TRAFFIC_SPAWN_RATE_MAX = 0.96;   // ...and near MAX_SPEED
const TRAFFIC_SPEED_RATIO = [0.56, 0.48, 0.40]; // of your speed: inner, middle, outer lane
const SPAWN_AHEAD = 262;               // m, hidden by the pre-dawn mist
const FIRST_VEHICLE_AT = 110;          // m ahead when a run starts
const LANE_CHANGE_TIME = 0.65;         // s the fairness check allows for one lane change
const ONCOMING_SPEED = [25, 21, 17];   // m/s: inner, middle, outer lane
const ONCOMING_GAP_MIN = 34;           // m between oncoming vehicles in one lane
const ONCOMING_GAP_MAX = 96;

// Horse
const HORSE_URL = 'https://threejs.org/examples/models/gltf/Horse.glb';
const HORSE_SOURCES = ['assets/Horse.glb', HORSE_URL];  // our own copy first, then the three.js website's
const HORSE_SCALE = 0.0105;            // the model is about 180 units tall
const HORSE_HALF_WIDTH = 0.34;         // collision box, m
const HORSE_HALF_LENGTH = 1.4;
const HORSE_NOSE = 1.46;                // m from the rider to the muzzle
const HORSE_RUMP = 0.8;                 // ...and back to the tail
const STRIDE_SLOW = 0.54;              // s per gallop cycle at BASE_SPEED
const STRIDE_FAST = 0.45;              // ...and at MAX_SPEED
const HOOF_PHASES = [0.68, 0.78, 0.97, 0.18]; // point in the cycle each hoof lands

// Game flow
const COUNTDOWN_SECONDS = 3;
const CRASH_HITSTOP = 0.09;            // s the picture holds on impact
const CRASH_SLOWMO = 0.65;             // s of slow motion after a hit
const CRASH_TO_MENU = 3.2;             // s from the hit to the Game Over card
const GRAVITY = 13;
const MILESTONE = 500;                 // m between the little distance chimes

// Camera
const CAMERA_FOV = 62;                 // degrees at BASE_SPEED
const CAMERA_FOV_FAST = 67;            // degrees near MAX_SPEED
const CAMERA_HEIGHT = 4.05;
const CAMERA_BACK = 7.3;

// Quality
const MAX_PIXEL_RATIO = 3;
const LOW_PIXEL_RATIO = 1.5;
const LOW_FPS = 45;                    // sustained below this: silent quality downgrade
const SHADOW_MAP_SIZE = 1024;

// Pre-dawn palette: about four in the morning, the sky still deep blue with a first glow behind the hills.
// (sunLight is the cool key light from the sky, rimLight the warm glow ahead.)
const PALETTE = {
  skyTop: 0x050a24, skyMid: 0x1f2c66, glow: 0xa4547a, horizon: 0xf09d78, haze: 0x6c679b, sunDisc: 0xff9264,
  cloudLit: 0xe7908f, cloudShade: 0x252d5a,
  sunLight: 0xa9bdf4, rimLight: 0xff9366, skyLight: 0x6b80c8, groundLight: 0x2b2e56, ambient: 0x37427c,
};
const PAINTS = [0xf6f0e4, 0xf1d9b8, 0xec9a82, 0xcf6f62, 0x58a3a1, 0x97bd8c, 0xa796d0, 0x7ba6d0, 0xefc25c, 0x6682a8, 0xc9657c]
  .map((hex) => new THREE.Color(hex));

// Derived layout
const SIDE_WIDTH = INNER_SHOULDER + LANES * LANE_WIDTH + OUTER_SHOULDER;
const ROAD_HALF = MEDIAN_HALF + SIDE_WIDTH;
/** Lane centre. dir -1 = your side, +1 = oncoming. lane 0 sits next to the median. */
const laneCenter = (dir, lane) => dir * (MEDIAN_HALF + INNER_SHOULDER + LANE_WIDTH * (lane + 0.5));
// The horse's range (your side of the median only): anywhere from one edge line to the other.
const X_MIN = laneCenter(-1, LANES - 1) - 1.45;
const X_MAX = laneCenter(-1, 0) + 1.38;

/** Forward speed `t` seconds into a run. */
const speedCurve = (t) => MAX_SPEED - (MAX_SPEED - BASE_SPEED) * Math.exp(-SPEED_RAMP * t);

const { clamp, lerp } = THREE.MathUtils;
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
const damp = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));
const rand = (a, b) => a + Math.random() * (b - a);
const wrap = (v, span) => ((v % span) + span) % span;

// Scratch objects: the frame loop never allocates vectors or matrices.
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _v2 = new THREE.Vector2(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

// State shared between sections
let state = 'loading';                 // loading | start | playing | paused | countdown | crash | over
let speed = MENU_SPEED;                // current forward speed, m/s
let scroll = 0;                        // metres the scenery has moved
let worldTime = 0;
const run = { time: 0, distance: 0, milestone: MILESTONE };
const testFlags = window.__CHR_TEST__ || null;
