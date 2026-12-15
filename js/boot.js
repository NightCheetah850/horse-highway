/* =====================================================================
   BOOT — fetches three.js from the CDN, then runs the game files in order
   The game files share one scope, as if they were one long file, so the order below matters.
   ===================================================================== */
(function () {
  'use strict';

  const SCRIPTS = [
    'js/vendor.js', 'js/config.js', 'js/assets.js', 'js/world.js', 'js/effects.js', 'js/player.js',
    'js/crash.js', 'js/traffic.js', 'js/sound.js', 'js/hud.js', 'js/state.js', 'js/loop.js',
  ];
  // three.js add-ons: [path inside three/examples/jsm, the names the game takes from it]
  const ADDONS = [
    ['loaders/GLTFLoader.js', ['GLTFLoader']],
    ['environments/RoomEnvironment.js', ['RoomEnvironment']],
    ['postprocessing/EffectComposer.js', ['EffectComposer']],
    ['postprocessing/RenderPass.js', ['RenderPass']],
    ['postprocessing/UnrealBloomPass.js', ['UnrealBloomPass']],
    ['postprocessing/OutputPass.js', ['OutputPass']],
    ['postprocessing/ShaderPass.js', ['ShaderPass']],
    ['shaders/FXAAShader.js', ['FXAAShader']],
    ['utils/BufferGeometryUtils.js', ['mergeGeometries', 'toCreasedNormals']],
  ];
  const NO_ENGINE = 'Could not load the 3D engine. Check your connection, then reload.';

  function say(text) {
    const cta = document.getElementById('startCta');
    if (cta) cta.textContent = text;
  }

  /** Adds a script that downloads in parallel with the others but runs in the order it was added. */
  function load(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.async = false;
      el.onload = resolve;
      el.onerror = () => reject(new Error('Could not load ' + src));
      document.head.appendChild(el);
    });
  }

  // Start downloading the game files while three.js is still on its way.
  for (const src of SCRIPTS) {
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'script';
    link.href = src;
    document.head.appendChild(link);
  }
  // If the engine never arrives the game never starts, so say so instead of waiting forever.
  setTimeout(() => { if (!window.__chrStarted) say(NO_ENGINE); }, 15000);

  Promise.all([import('three'), ...ADDONS.map(([path]) => import('three/addons/' + path))])
    .then(([three, ...modules]) => {
      window.THREE = three;
      window.THREE_ADDONS = {};
      ADDONS.forEach(([, names], i) => names.forEach((name) => { window.THREE_ADDONS[name] = modules[i][name]; }));
      return Promise.all(SCRIPTS.map(load));
    })
    .catch((error) => {
      console.error(error);
      say(NO_ENGINE);
    });
})();
