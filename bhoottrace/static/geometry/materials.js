// BhootTrace 1.0 — "The Guest Who Never Left": shared PBR material library.
//
// One shared material per material type (task 8.2; Requirements 28.7, 60.2,
// 60.7, 60.11), built on first use from geometry/textures.js. Room surfaces and
// Hero_Objects take these materials as they are; nothing here is a flat colour
// without maps (Requirement 60.15).
//
//   const materials = createMaterialLibrary({ preset: "BALANCED", renderer });
//   const bell = new THREE.Mesh(bellGeometry, materials.get("brass"));
//   scaleUv(deskFrontGeometry, materials.repeatFor("wood", 2.4, 1.0));
//   ...
//   materials.dispose(); // on replay: materials and (if it made them) textures
//
// Which material goes where (design §2.2, §10.2; Table 10):
//   deskWood      the desk top face only; one face spans UV 0..1, grain along U,
//                 front (+Z) edge at v = 0 as on a BoxGeometry +Y face
//   wood          desk front and sides, chair, key rack, mirror frame, clock
//                 case, window frame, lamp bracket, wall panels
//   floor         floor (aged terracotta / red-oxide tiles)
//   plaster       walls and ceiling (lime plaster)
//   brass         bell and striker, lens ring, telephone fittings, oil-lamp
//                 reservoir, Room_Token key, pen nib and clip, clock hands
//   paper         Lens_Note, clock face, the Investigator's note
//   slipPaper     registration slips, Annotated_Slip (8 mm ruling)
//   pagePaper     guestbook pages (10 mm ruling)
//   carbon        carbon sheet
//   leather       guestbook cover; one face spans UV 0..1 (corners scuffed)
//   glass         lens glass, lamp chimney, window panes, clock glass
//   mirror        mirror glass; one face spans UV 0..1 (edges desilvered)
//   lacquer       telephone body, pen barrel, lens handle, receiver
//   ink           ink lines, inkwell
//   contactShadow ground-hugging decal plane under each object (not a surface;
//                 userData.decal = true, MeshBasicMaterial)
// The Apparition's ghost material is added by task 13.3.
//
// Every PBR material has map (SRGBColorSpace), roughnessMap and normalMap
// (NoColorSpace) and uses the same data texture as aoMap; brass and mirror use it
// as metalnessMap too. roughness / metalness are 1 so the maps hold the actual
// values. userData records the texture set, tileMetres and texelsPerMetre.
import * as THREE_MODULE from "three";
import { TEXTURE_SPECS } from "./texture-gen.js";
import { createTextureLibrary, normalisePreset } from "./textures.js";

/** Material definitions: kind, texture set, and parameters on top of the maps. */
export const MATERIAL_DEFS = Object.freeze({
  deskWood: { kind: "physical", set: "deskTop", normal: 1, params: { clearcoat: 0.25, clearcoatRoughness: 0.55 }, clearcoatRoughnessMap: true },
  wood: { kind: "physical", set: "wood", normal: 1, params: { clearcoat: 0.15, clearcoatRoughness: 0.6 }, clearcoatRoughnessMap: true },
  floor: { kind: "standard", set: "floor", normal: 1, params: {} },
  plaster: { kind: "standard", set: "plaster", normal: 1, params: {} },
  brass: { kind: "standard", set: "brass", normal: 1, params: { metalness: 1 }, metalnessMap: true },
  paper: { kind: "standard", set: "paper", normal: 0.6, params: {} },
  slipPaper: { kind: "standard", set: "slipPaper", normal: 0.6, params: {} },
  pagePaper: { kind: "standard", set: "pagePaper", normal: 0.6, params: {} },
  carbon: { kind: "standard", set: "carbon", normal: 0.8, params: {} },
  leather: { kind: "standard", set: "leather", normal: 1, params: {} },
  glass: {
    kind: "physical", set: "glass", normal: 0.5,
    params: { transparent: true, opacity: 0.24, ior: 1.5, specularIntensity: 1, depthWrite: false, side: "double" },
  },
  mirror: { kind: "standard", set: "mirror", normal: 0.3, params: { metalness: 1 }, metalnessMap: true },
  lacquer: { kind: "physical", set: "lacquer", normal: 0.6, params: { clearcoat: 0.6, clearcoatRoughness: 0.5 }, clearcoatRoughnessMap: true },
  ink: { kind: "standard", set: "ink", normal: 0.4, params: {} },
  contactShadow: {
    kind: "basic", set: "contactShadow",
    params: { transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
  },
});

export const MATERIAL_NAMES = Object.freeze(Object.keys(MATERIAL_DEFS));

/**
 * Options: THREE (defaults to the import-map module), textures (a library from
 * createTextureLibrary; made here and owned by this library when omitted),
 * preset, renderer (passed to an owned texture library).
 * Returns { preset, textures, get(name), has(name), list(), built(),
 * repeatFor(name, widthM, heightM), report(), dispose() }.
 */
export function createMaterialLibrary({ THREE = THREE_MODULE, textures = null, preset, renderer = null } = {}) {
  const presetName = normalisePreset(preset ?? textures?.preset);
  const ownsTextures = !textures;
  const lib = textures ?? createTextureLibrary({ THREE, preset: presetName, renderer });
  const cache = new Map();
  let disposed = false;

  function build(name) {
    const t0 = performance.now();
    const def = MATERIAL_DEFS[name];
    const set = lib.get(def.set);
    const { side, ...rest } = def.params;
    const params = { ...rest, color: 0xffffff, map: set.map };
    if (side === "double") params.side = THREE.DoubleSide;
    let material;
    if (def.kind === "basic") {
      material = new THREE.MeshBasicMaterial(params);
    } else {
      Object.assign(params, {
        roughness: 1,
        metalness: params.metalness ?? 0,
        roughnessMap: set.roughnessMap,
        aoMap: set.roughnessMap,
        aoMapIntensity: 1,
        normalMap: set.normalMap,
        normalScale: new THREE.Vector2(def.normal, def.normal),
      });
      if (def.metalnessMap) params.metalnessMap = set.roughnessMap;
      if (def.clearcoatRoughnessMap) params.clearcoatRoughnessMap = set.roughnessMap;
      material = def.kind === "physical" ? new THREE.MeshPhysicalMaterial(params) : new THREE.MeshStandardMaterial(params);
    }
    material.name = `bt:${name}`;
    material.userData = {
      library: "bhoottrace",
      materialType: name,
      textureSet: set.name,
      tileable: set.tileable,
      tileMetres: set.tileMetres,
      texelsPerMetre: set.texelsPerMetre,
      decal: def.kind === "basic",
    };
    return { material, ms: performance.now() - t0 };
  }

  return {
    preset: presetName,
    textures: lib,
    /** The shared material for a type, built on first call. */
    get(name) {
      if (disposed) throw new Error("material library was disposed");
      if (!MATERIAL_NAMES.includes(name)) throw new RangeError(`unknown material "${name}"`);
      if (!cache.has(name)) cache.set(name, build(name));
      return cache.get(name).material;
    },
    has: (name) => MATERIAL_NAMES.includes(name),
    list: () => [...MATERIAL_NAMES],
    built: () => [...cache.keys()],
    /**
     * UV repeat that shows a material at real-world scale on a surface of
     * widthM × heightM metres (one face mapped 0..1). One-face sets return [1, 1].
     */
    repeatFor(name, widthM, heightM) {
      if (!MATERIAL_NAMES.includes(name)) throw new RangeError(`unknown material "${name}"`);
      const spec = TEXTURE_SPECS[MATERIAL_DEFS[name].set];
      if (!spec.tileable) return [1, 1];
      return [widthM / spec.tileMetres[0], heightM / spec.tileMetres[1]];
    },
    /** For checks and the QA report: which maps each built material has, and its cost. */
    report() {
      return [...cache.entries()].map(([name, { material: m, ms }]) => ({
        name,
        type: m.type,
        map: Boolean(m.map),
        roughnessMap: Boolean(m.roughnessMap),
        normalMap: Boolean(m.normalMap),
        metalnessMap: Boolean(m.metalnessMap),
        aoMap: Boolean(m.aoMap),
        mapColorSpace: m.map?.colorSpace ?? null,
        dataColorSpace: m.roughnessMap?.colorSpace ?? null,
        normalColorSpace: m.normalMap?.colorSpace ?? null,
        size: m.map ? [m.map.image.width, m.map.image.height] : null,
        tileMetres: m.userData.tileMetres,
        texelsPerMetre: m.userData.texelsPerMetre.map(Math.round),
        decal: m.userData.decal,
        ms: Math.round(ms * 10) / 10,
      }));
    },
    /** Dispose every built material, and the textures too when this library made them. */
    dispose() {
      for (const { material } of cache.values()) material.dispose();
      cache.clear();
      if (ownsTextures) lib.dispose();
      disposed = true;
    },
  };
}

/** Multiply a geometry's UVs by [u, v] (from repeatFor) so a shared material tiles at real scale. */
export function scaleUv(geometry, [u, v], attribute = "uv") {
  const uv = geometry.getAttribute(attribute);
  if (!uv) return geometry;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
  uv.needsUpdate = true;
  return geometry;
}
