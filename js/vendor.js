'use strict';

/* =====================================================================
   VENDOR — the three.js add-ons the game uses (boot.js imports them first)
   ===================================================================== */
const {
  GLTFLoader, RoomEnvironment, EffectComposer, RenderPass, UnrealBloomPass, OutputPass, ShaderPass, FXAAShader,
  mergeGeometries, toCreasedNormals,
} = THREE_ADDONS;
