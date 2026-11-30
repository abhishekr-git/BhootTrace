// BhootTrace 1.0 — "The Guest Who Never Left": Hero_Objects and Investigator media.
//
// Task 8.4 (Requirements 4.3, 28.2, 28.9, 33.2, 54.2, 60.1, 60.5, 60.7). Builds the
// desk-top objects at their Table 10 sizes and design §2.2 positions (desk top at
// Y = 1.00), from lathe, extrude, tube and thin-box geometry with the shared PBR
// library of materials.js. The room, desk, rack, clock, lantern, chair, mirror and
// lamp are geometry/room.js (task 8.3).
//
//   const materials = createMaterialLibrary({ preset: "BALANCED", renderer });
//   const hero = buildHeroObjects({ materials });
//   scene.add(hero.group);
//   hero.setText("slip1", { block: "slipId", lines: [slipId], style: "typed" });
//   hero.setText("slip1", { block: "signature", lines: [guest], style: "ink", progress: 0.4 });
//   ...
//   hero.dispose(); // geometry, text canvases and overlay materials (not the library)
//
// Returns { group, objects, hits, surfaces, sheets, bounds, preset, setText(name,
// opts), clearText(name, block), bend(name, amount, mode), activeHits(events),
// computeBounds(), legibility(opts), hitReport(opts), report(), dispose() }.
//
// Objects (each an Object3D in `objects`; every root sits at y = 1.00 on the desk):
//   telephone      candlestick telephone; child telephoneBody (shake it), receiver
//                  (pivot at the cradle hook; lift it), rotary dial, cord
//   telephoneNote  the worn note beside the telephone (T-05), blank until WARNING
//   guestbook      open register, leather cover, page blocks, ruled top pages
//                  pageLeft / pageRight (surfaces of the same names) and pageTurn (a
//                  hidden leaf hinged at the gutter: rotation.z 0 → π turns it left)
//   slip1          first registration slip (SELECT_SLIP); slide it by moving the root
//   carbon         carbon sheet under slip1; carbonHinge pivots at its back edge
//                  (rotation.x = −angle lifts the front edge); its evidence surface
//                  is on the underside and reads upright once lifted past 90° (about
//                  130° faces the CARBON anchor). Hits: CHOOSE_CARBON on the corner
//                  that peeks out, CHOOSE_RECONSTRUCT on the sheet (moves with the
//                  hinge). Slide slip1 aside before lifting.
//   slip2          second slip, hidden until the Unsafe_Retry (4A)
//   freshSlipPad   pad of blank slips (CHOOSE_NEW_SLIP); userData.topSheetY
//   pen            fountain pen; penBody pivots at the nib tip (origin = tip)
//   bell           brass bell; striker is the plunger (userData.travel press/raise)
//   lens           Bhoot_Vision lens; lensRaise (raise/turn it), lensInnerRing (the
//                  engraved ring; rotate it about Y); hit ACTIVATE_LENS on lensRaise
//   lensNote       Lens_Note tag tied to the lens, face-down (lensNoteFlip rotation.z
//                  = π; lift the root while flipping so it clears the desk)
//   annotatedSlip  the investigator's own second slip, face-down (annotatedFlip);
//                  userData.poses.rest / .repair (between the two repair slips)
//   repairSlipNew, repairSlipOriginal
//                  the two REPAIR_DECISION choice slips (CHOOSE_CREATE_SLIP,
//                  CHOOSE_REUSE_SLIP), hidden; 10.3 hides or moves slip1/slip2/carbon
//                  when it shows them
//   roomToken      key on a tag, hidden at its landing spot; userData.dropFrom is the
//                  empty hook of the key rack (design §2.2)
//   deskCard       tent card for T-06, blank until CHECK_IN_READY
// Every object root has userData.rest and userData.contactShadow (the decal under it).
//
// Text surfaces (`surfaces`, Requirement 4.3, 54.2): each is a CanvasTexture overlay
// a fraction of a millimetre above its paper (or brass), blank at build time.
// setText(name, { lines, style, progress, block, size, align }) draws with fillText
// only the strings given (split at spaces to wrap, shrunk to fit), revealed left to
// right by progress 0..1 (ink appearing as the pen writes); inkHead(block) gives the
// world point being written. Styles: ink (fountain-pen signature), handwritten (the
// investigator), typed (stamped Slip_Id / Receipt / Saved_Time), engraved (lens ring).
//   slip1, slip2, repairSlipNew, repairSlipOriginal  blocks signature, slipId, receipt, main
//   annotatedSlip  main (D-08, D-09, D-10; no system identifier)
//   carbon         entries (Slip_Id, Receipt, Saved_Time), margin (D-04), main
//   pageLeft, pageRight  header, entry1, entry2, warning (D-03 beside entry2), main
//   lensNote       main (D-05)          lensEngraving  outer (D-06), inner (D-07)
//   roomTokenTag   main (Receipt)       telephoneNote  main (T-05)    deskCard  main (T-06)
// Every Table 5 medium is in place from the opening and unreadable: telephone (sound),
// guestbook warning block and carbon margin (blank; the carbon text is also on the
// underside), lens tag (face-down and blank), lens engraving (blank), Annotated_Slip
// (face-down and blank). Slip_Id areas stay blank until a Desk_Server value is set.
//
// Interaction (Requirement 28.9, 25.3): `hits` are invisible boxes (visible = false,
// still raycastable) with userData.interaction naming the story-data.js event and
// userData.target the object. activeHits(events) filters them to the enabled events
// and shown objects. hitReport() and legibility() project from the design §3.1
// anchors at 1280 × 720 for the later 44 × 44 px and text-size checks.
//
// Materials: every surface mesh uses a library material (brass, lacquer, wood,
// leather, glass, paper, slipPaper, pagePaper, carbon; contactShadow decals). Text
// overlays are per-surface MeshStandardMaterials with the canvas as map and
// emissiveMap (emissive black; effects may light it) plus the library ink set's
// roughness and normal maps. The hit material is invisible.
import * as THREE_MODULE from "three";
import { scaleUv } from "./materials.js";

// ---------------------------------------------------------------------------
// Layout and reference data

export const DESK_TOP_Y = 1.0;
/** The desk top (design §2.2: 2.4 × 0.8 m centred at z = −0.2); every footprint stays inside. */
export const DESK_TOP_FOOTPRINT = Object.freeze({ minX: -1.2, maxX: 1.2, minZ: -0.6, maxZ: 0.2 });
/** The empty hook the Room_Token falls from (design §2.2, key rack index 3). */
export const KEY_HOOK_POSITION = Object.freeze([-2.05, 1.7, -2.95]);

// Footprint centres on the desk (x, z in metres) and yaw in degrees. Design §2.2
// gives the anchors; three are moved onto the desk top: the Annotated_Slip
// (z 0.20 → 0.11) and the Lens_Note (z 0.18 → 0.135) would overhang the front edge
// at z = 0.20, and the carbon is offset from slip1 so one corner peeks out.
export const HERO_LAYOUT = Object.freeze({
  telephone: { x: -0.9, z: -0.15, rotY: 22 },
  telephoneNote: { x: -0.745, z: 0.035, rotY: -9 },
  lens: { x: -0.46, z: 0.08, rotY: -20 },
  lensNote: { x: -0.605, z: 0.135, rotY: 14 },
  annotatedSlip: { x: -0.22, z: 0.11, rotY: 6 },
  guestbook: { x: 0.0, z: -0.22, rotY: 0 },
  carbon: { x: -0.014, z: 0.078, rotY: 5 },
  slip1: { x: 0.0, z: 0.07, rotY: -3 },
  slip2: { x: 0.275, z: 0.112, rotY: 4 },
  pen: { x: 0.24, z: 0.04, rotY: 20 },
  freshSlipPad: { x: 0.465, z: 0.095, rotY: -5 },
  roomToken: { x: 0.3, z: -0.13, rotY: -8 },
  deskCard: { x: 0.5, z: -0.19, rotY: -14 },
  bell: { x: 0.72, z: -0.05, rotY: 0 },
  repairSlipNew: { x: -0.17, z: 0.1, rotY: -2 },
  repairSlipOriginal: { x: 0.17, z: 0.1, rotY: 2 },
});
/** Where the Annotated_Slip lies in REPAIR_DECISION: between the two choice slips (DC-8). */
export const ANNOTATED_REPAIR_POSE = Object.freeze({ x: 0.0, z: 0.105, rotY: 0 });

/** Table 10 Reference_Dimensions used here (requirements.md), tolerance ±15 %. */
export const REFERENCE_DIMENSIONS = Object.freeze({
  guestbook: { spreadWidth: 0.3, spreadDepth: 0.22, closedThickness: 0.03 },
  slip: { width: 0.15, depth: 0.1, thickness: [0.0003, 0.001] },
  carbon: { width: 0.15, depth: 0.1 },
  bell: { baseDiameter: 0.09, height: 0.07 },
  telephone: { height: 0.3, baseDiameter: 0.11 },
  lens: { glassDiameter: 0.07, length: 0.18 },
  pen: { length: 0.14, diameter: 0.012 },
  roomToken: { keyLength: 0.08, tagLength: 0.05 },
  tolerance: 0.15,
});

/** Interaction event (story-data.js) → the object whose hit mesh carries it. */
export const HERO_INTERACTIONS = Object.freeze({
  SKIP_RECORDING: "telephone",
  PICK_UP_RECEIVER: "telephone", // player-paced mode: its own, larger hit; enabled by event name
  SELECT_SLIP: "slip1",
  CHOOSE_NEW_SLIP: "freshSlipPad",
  CHOOSE_CARBON: "carbon",
  CHOOSE_RECONSTRUCT: "carbon",
  ACTIVATE_LENS: "lens",
  CHOOSE_CAUSE_BELL: "bell",
  CHOOSE_CAUSE_FIRST_SLIP: "slip1",
  CHOOSE_CAUSE_SECOND_SLIP: "slip2",
  CHOOSE_CREATE_SLIP: "repairSlipNew",
  CHOOSE_REUSE_SLIP: "repairSlipOriginal",
});

/** Design §3.1 Camera_Anchors used by the reports (position, target, vertical FOV). */
export const REPORT_ANCHORS = Object.freeze({
  DESK: { position: [0.0, 1.55, 1.3], target: [0.0, 1.0, -0.4], fov: 50 },
  TELEPHONE: { position: [-0.55, 1.45, 0.7], target: [-0.9, 1.05, -0.15], fov: 45 },
  SLIP: { position: [0.05, 1.35, 0.7], target: [0.0, 1.0, 0.08], fov: 42 },
  BELL: { position: [0.5, 1.4, 0.6], target: [0.72, 1.05, -0.05], fov: 45 },
  GUESTBOOK: { position: [0.0, 1.5, 0.5], target: [0.0, 1.02, -0.2], fov: 45 },
  CARBON: { position: [0.0, 1.45, 0.55], target: [0.0, 1.0, 0.05], fov: 44 },
  BHOOT_VISION: { position: [0.0, 1.45, 0.6], target: [-0.2, 1.1, -0.3], fov: 52 },
  REPAIR: { position: [0.05, 1.4, 0.6], target: [0.0, 1.0, 0.15], fov: 46 },
});
// SLIP is the CHECK_IN framing (CHECK_IN_READY focus, CHECK_IN_PENDING).
const LEGIBILITY_SURFACES = Object.freeze({
  SLIP: ["slip1", "slip2"],
  CARBON: ["carbon"],
  DESK: ["slip1", "deskCard"],
  GUESTBOOK: ["pageLeft", "pageRight"],
  TELEPHONE: ["telephoneNote"],
  BHOOT_VISION: ["lensNote", "lensEngraving"],
  REPAIR: ["annotatedSlip", "repairSlipNew", "repairSlipOriginal"],
});
// The anchors each interaction is offered from (story-data.js camera / cameraFocus).
const HIT_ANCHORS = Object.freeze({
  SKIP_RECORDING: ["TELEPHONE"],
  PICK_UP_RECEIVER: ["DESK", "TELEPHONE"],
  SELECT_SLIP: ["DESK", "SLIP"],
  CHOOSE_NEW_SLIP: ["BELL", "DESK"],
  CHOOSE_CARBON: ["BELL", "DESK"],
  CHOOSE_RECONSTRUCT: ["CARBON"],
  ACTIVATE_LENS: ["BHOOT_VISION", "DESK"],
  // BHOOT_VISION_READY uses the DESK anchor: it frames the bell, both slips and the lens.
  CHOOSE_CAUSE_BELL: ["DESK"],
  CHOOSE_CAUSE_FIRST_SLIP: ["DESK"],
  CHOOSE_CAUSE_SECOND_SLIP: ["DESK"],
  CHOOSE_CREATE_SLIP: ["REPAIR"],
  CHOOSE_REUSE_SLIP: ["REPAIR"],
});

/** Per Graphics_Preset: lathe segments and text-canvas density (pixels per metre). */
export const HERO_DETAIL = Object.freeze({
  LOW: { segments: 24, textPxPerMetre: 2500 },
  BALANCED: { segments: 40, textPxPerMetre: 4000 },
  HIGH: { segments: 56, textPxPerMetre: 6000 },
});

// ---------------------------------------------------------------------------
// Text styles (fillText only; system fonts with a readable serif fallback)

const SIGNATURE_FONTS = '"Apple Chancery", "Segoe Script", "Bradley Hand", "Lucida Handwriting", Georgia, "Times New Roman", serif';
const HAND_FONTS = '"Bradley Hand", "Segoe Print", "Noteworthy", "Lucida Handwriting", Georgia, "Times New Roman", serif';
const TYPE_FONTS = '"Courier New", Courier, "Nimbus Mono PS", "Liberation Mono", monospace';
const ENGRAVE_FONTS = 'Georgia, "Times New Roman", "Liberation Serif", serif';

export const TEXT_STYLES = Object.freeze({
  ink: { font: (px) => `italic 600 ${px}px ${SIGNATURE_FONTS}`, onLight: "#1a2350", onDark: "#dfe3f5", lineHeight: 1.3, slant: -0.035, wobble: 0.01 },
  handwritten: { font: (px) => `600 ${px}px ${HAND_FONTS}`, onLight: "#24170b", onDark: "#efe7d4", lineHeight: 1.3, slant: 0, wobble: 0.014 },
  typed: { font: (px) => `bold ${px}px ${TYPE_FONTS}`, onLight: "#16120e", onDark: "#ebe8de", lineHeight: 1.22, slant: 0, wobble: 0 },
  engraved: { font: (px) => `600 ${px}px ${ENGRAVE_FONTS}`, onLight: "#2a1b08", onDark: "#2a1b08", highlight: "rgba(255, 230, 175, 0.8)", lineHeight: 1.18, slant: 0, wobble: 0 },
});
export const TEXT_STYLE_NAMES = Object.freeze(Object.keys(TEXT_STYLES));
// Nominal surface colours for the contrast estimate in the reports.
const BACKGROUNDS = Object.freeze({ light: "#ece2c6", dark: "#23263a", brass: "#b08c48" });

// Blocks: rect = [x, y, w, h] as fractions of the canvas (y from the top edge of the
// text, which is the far edge of the paper as the guest reads it), style, size = em
// in metres, align, valign.
const SLIP_BLOCKS = {
  signature: { rect: [0.07, 0.08, 0.86, 0.36], style: "ink", size: 0.016 },
  slipId: { rect: [0.07, 0.47, 0.86, 0.25], style: "typed", size: 0.016 },
  receipt: { rect: [0.07, 0.74, 0.86, 0.21], style: "typed", size: 0.0075 },
  main: { rect: [0.06, 0.07, 0.88, 0.86], style: "handwritten", size: 0.009 },
};
const ANNOTATED_BLOCKS = { main: { rect: [0.06, 0.07, 0.88, 0.86], style: "handwritten", size: 0.0085 } };
const CARBON_BLOCKS = {
  entries: { rect: [0.06, 0.07, 0.88, 0.53], style: "typed", size: 0.0085 },
  margin: { rect: [0.06, 0.63, 0.88, 0.31], style: "handwritten", size: 0.0078 },
  main: { rect: [0.06, 0.07, 0.88, 0.86], style: "typed", size: 0.0085 },
};
function pageBlocks(side) {
  const x = side > 0 ? 0.13 : 0.06; // keep clear of the gutter curve
  const w = 0.81;
  return {
    header: { rect: [x, 0.04, w, 0.08], style: "typed", size: 0.0055 },
    entry1: { rect: [x, 0.13, w, 0.19], style: "ink", size: 0.013 },
    entry2: { rect: [x, 0.34, w, 0.19], style: "ink", size: 0.013 },
    warning: { rect: [x, 0.55, w, 0.31], style: "handwritten", size: 0.0095 },
    main: { rect: [x, 0.04, w, 0.92], style: "handwritten", size: 0.0078 },
  };
}
const LENS_NOTE_BLOCKS = { main: { rect: [0.05, 0.08, 0.9, 0.84], style: "handwritten", size: 0.0066 } };
const ENGRAVING_BLOCKS = {
  outer: { rect: [0.02, 0.05, 0.96, 0.42], style: "engraved", size: 0.0031, align: "center" },
  inner: { rect: [0.02, 0.53, 0.96, 0.42], style: "engraved", size: 0.0031, align: "center" },
};
const TAG_BLOCKS = { main: { rect: [0.06, 0.1, 0.88, 0.8], style: "typed", size: 0.0062, align: "center", valign: "middle" } };
const NOTE_BLOCKS = { main: { rect: [0.07, 0.1, 0.86, 0.8], style: "handwritten", size: 0.0085 } };
const CARD_BLOCKS = { main: { rect: [0.05, 0.1, 0.9, 0.8], style: "typed", size: 0.0052, align: "center", valign: "middle" } };

// ---------------------------------------------------------------------------
// Dimensions and profiles (metres). Lathe profiles are [radius, height] pairs.

const GAP = 0.0004; // paper floats this far above the desk, over the contact-shadow decal
const DECAL_Y = 0.0002;
const OVERLAY_LIFT = 0.00015;
const SLIP = Object.freeze({ w: 0.15, d: 0.1, t: 0.0004 });
const CARBON = Object.freeze({ w: 0.15, d: 0.1, t: 0.0003 });
const PAGE = Object.freeze({ gutter: 0.004, width: 0.146, depth: 0.216, baseY: 0.003, flatY: 0.0145, gutterY: 0.0078, curve: 0.034 });
const COVER = Object.freeze({ w: 0.152, d: 0.224, inner: 0.006 });

const TELEPHONE_BASE = [[0, 0], [0.0545, 0], [0.0552, 0.0012], [0.0552, 0.0042], [0.0538, 0.006], [0.05, 0.01], [0.044, 0.0175], [0.036, 0.0245], [0.027, 0.03], [0.019, 0.0335], [0.015, 0.035], [0.0135, 0.0362], [0, 0.0362]];
const TELEPHONE_STEM = [[0, 0.036], [0.0102, 0.036], [0.01, 0.12], [0.0094, 0.226], [0, 0.226]];
const TELEPHONE_COLLAR_LOW = [[0, 0.034], [0.015, 0.034], [0.0158, 0.0365], [0.015, 0.042], [0.0125, 0.046], [0.0104, 0.0478], [0, 0.0478]];
const TELEPHONE_COLLAR_TOP = [[0, 0.223], [0.0108, 0.223], [0.0138, 0.2265], [0.0142, 0.233], [0.0128, 0.238], [0.008, 0.2405], [0, 0.2405]];
const TRANSMITTER = [[0, -0.013], [0.02, -0.013], [0.0262, -0.0105], [0.029, -0.006], [0.0296, 0], [0.0285, 0.0055], [0.024, 0.0095], [0.014, 0.0122], [0.0098, 0.013], [0, 0.013]];
const TRANSMITTER_RING = [[0.0236, 0.0092], [0.0258, 0.0094], [0.0262, 0.01], [0.025, 0.011], [0.023, 0.0108], [0.0236, 0.0092]];
const MOUTHPIECE = [[0.009, 0.012], [0.0084, 0.019], [0.0094, 0.028], [0.013, 0.038], [0.0185, 0.045], [0.0215, 0.048], [0.0218, 0.05], [0.0205, 0.0505], [0.0172, 0.047], [0.0118, 0.039], [0.008, 0.029], [0.007, 0.02], [0.0068, 0.013]];
const RECEIVER = [[0, -0.115], [0.008, -0.115], [0.0092, -0.112], [0.0098, -0.105], [0.0104, -0.03], [0.011, -0.012], [0.0128, -0.004], [0.017, 0.006], [0.0222, 0.016], [0.025, 0.023], [0.0258, 0.027], [0.0252, 0.031], [0.02, 0.0325], [0, 0.0325]];
const RECEIVER_RING = [[0.0106, -0.034], [0.0118, -0.033], [0.0119, -0.027], [0.0108, -0.026], [0.0106, -0.034]];

const BELL_BASE = [[0, 0], [0.0438, 0], [0.045, 0.0012], [0.045, 0.0068], [0.0438, 0.009], [0.0412, 0.0108], [0.0395, 0.0114], [0, 0.0114]];
const BELL_DOME = [[0, 0.011], [0.0376, 0.011], [0.0386, 0.0118], [0.0389, 0.0135], [0.0381, 0.015], [0.0368, 0.0175], [0.0345, 0.023], [0.0305, 0.03], [0.0248, 0.036], [0.0175, 0.0405], [0.0095, 0.0432], [0.006, 0.0439], [0.0058, 0.0462], [0.0046, 0.047], [0, 0.047]];
const BELL_DOME_TOP = 0.0442;
const BELL_STEM = [[0, -0.004], [0.0021, -0.004], [0.0021, 0.015], [0, 0.015]];
const BELL_BUTTON = [[0, 0.015], [0.0068, 0.015], [0.0076, 0.0158], [0.0078, 0.0185], [0.0072, 0.0215], [0.005, 0.0238], [0.002, 0.0246], [0, 0.0247]];

const PEN_AXIS_Y = 0.0064;
const PEN_FEED = [[0, 0.0045], [0.0016, 0.0075], [0.003, 0.014], [0.0038, 0.02], [0.004, 0.0215], [0, 0.0215]];
const PEN_NIB = [[0.0003, 0], [0.001, 0.002], [0.0024, 0.008], [0.0036, 0.015], [0.0042, 0.0215], [0.0039, 0.0215], [0.0033, 0.015], [0.0021, 0.008], [0.0007, 0.002], [0.0001, 0.0002]];
const PEN_SECTION = [[0, 0.0205], [0.004, 0.0205], [0.0043, 0.026], [0.0046, 0.036], [0.0049, 0.0405], [0, 0.0405]];
const PEN_THREAD = [[0, 0.04], [0.0053, 0.04], [0.0056, 0.041], [0.0056, 0.044], [0.0053, 0.045], [0, 0.045]];
const PEN_BARREL = [[0, 0.0445], [0.0056, 0.0445], [0.0058, 0.07], [0.0057, 0.096], [0, 0.096]];
const PEN_CAP = [[0, 0.093], [0.0061, 0.093], [0.0062, 0.0975], [0.0062, 0.132], [0.006, 0.136], [0.0052, 0.139], [0.003, 0.14], [0, 0.14]];
const PEN_BAND = [[0, 0.095], [0.0063, 0.095], [0.0064, 0.0956], [0.0064, 0.0984], [0.0063, 0.099], [0, 0.099]];

const LENS_HANDLE_Y = 0.0086;
const LENS_RIM = [[0.0356, 0.0012], [0.0418, 0.0004], [0.0428, 0.0012], [0.0432, 0.003], [0.0432, 0.008], [0.0426, 0.0094], [0.0414, 0.01], [0.0398, 0.01], [0.0394, 0.0094], [0.0388, 0.0094], [0.0384, 0.01], [0.037, 0.01], [0.0362, 0.009], [0.0358, 0.004], [0.0356, 0.0012]];
const LENS_GLASS = [[0, 0.0021], [0.018, 0.0026], [0.03, 0.0034], [0.036, 0.0042], [0.036, 0.006], [0.03, 0.0068], [0.018, 0.0076], [0, 0.0081]];
const LENS_INNER_RING = [[0.0258, 0.007], [0.0356, 0.0066], [0.0358, 0.0082], [0.0262, 0.0084], [0.0258, 0.0078], [0.0258, 0.007]];
const LENS_INNER_TOP = 0.0084;
const LENS_FERRULE = [[0, 0], [0.004, 0], [0.0046, 0.0015], [0.0048, 0.01], [0.0056, 0.0125], [0.0058, 0.016], [0.0054, 0.018], [0, 0.018]];
const LENS_HANDLE = [[0, 0], [0.006, 0], [0.0066, 0.004], [0.0074, 0.011], [0.0083, 0.026], [0.0086, 0.044], [0.0082, 0.06], [0.0073, 0.069], [0.0078, 0.073], [0.0084, 0.077], [0.0082, 0.081], [0.0068, 0.0838], [0.0035, 0.085], [0, 0.0851]];
const LENS_HANDLE_START = -0.0585; // x where the wooden handle begins (ring centre at 0)
const LENS_HANDLE_END = LENS_HANDLE_START - 0.0851;

// ---------------------------------------------------------------------------
// Small pure helpers

const deg = (d) => (d * Math.PI) / 180;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const maxRadius = (profile) => Math.max(...profile.map((p) => p[0]));
function profileLength(profile) {
  let length = 0;
  for (let i = 1; i < profile.length; i++) length += Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]);
  return length;
}
function hash01(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10007) / 10007;
}
function relativeLuminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
/** WCAG contrast ratio between two "#rrggbb" colours. */
export function contrastRatio(a, b) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function defaultCanvas(width, height) {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  throw new Error("no <canvas> available for the text surfaces");
}

/** Merge indexed or non-indexed geometries (position, normal, uv) into one indexed geometry. */
function mergeGeometries(THREE, list) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let offset = 0;
  for (const g of list) {
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    const t = g.getAttribute("uv");
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      uvs.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) indices.push(g.index.getX(i) + offset);
    else for (let i = 0; i < p.count; i++) indices.push(i + offset);
    offset += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(indices);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/** A (nx × nz) grid surface: posFn(u, v) → [x, y, z], uvFn(u, v, p) → [s, t]; faces wantNormal. */
function gridGeometry(THREE, nx, nz, posFn, uvFn, wantNormal = [0, 1, 0]) {
  const pos = [];
  const uv = [];
  const idx = [];
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const p = posFn(i / nx, j / nz);
      pos.push(p[0], p[1], p[2]);
      const t = uvFn(i / nx, j / nz, p);
      uv.push(t[0], t[1]);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  // Wind the triangles so the surface faces wantNormal (first triangle decides).
  const A = new THREE.Vector3().fromArray(pos, idx[0] * 3);
  const B = new THREE.Vector3().fromArray(pos, idx[1] * 3);
  const C = new THREE.Vector3().fromArray(pos, idx[2] * 3);
  const n = B.sub(A).cross(C.sub(A));
  if (n.dot(new THREE.Vector3(...wantNormal)) < 0) {
    for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function roundedRectShape(THREE, w, h, r, cx = 0, cy = 0) {
  const s = new THREE.Shape();
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  s.moveTo(x0 + r, y0);
  s.lineTo(x0 + w - r, y0);
  s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
  s.lineTo(x0 + w, y0 + h - r);
  s.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
  s.lineTo(x0 + r, y0 + h);
  s.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
  s.lineTo(x0, y0 + r);
  s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}

function holePath(THREE, cx, cy, r) {
  const p = new THREE.Path();
  p.absarc(cx, cy, r, 0, Math.PI * 2, true);
  return p;
}

/** Luggage-tag outline (length along x), chamfered at the −x end with a hole there. */
function luggageTagShape(THREE, length, width, chamfer, holeX, holeR) {
  const s = new THREE.Shape();
  const x0 = -length / 2;
  const x1 = length / 2;
  const y0 = -width / 2;
  const y1 = width / 2;
  const r = 0.002;
  s.moveTo(x0 + chamfer, y0);
  s.lineTo(x1 - r, y0);
  s.quadraticCurveTo(x1, y0, x1, y0 + r);
  s.lineTo(x1, y1 - r);
  s.quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + chamfer, y1);
  s.lineTo(x0, y1 - chamfer);
  s.lineTo(x0, y0 + chamfer);
  s.lineTo(x0 + chamfer, y0);
  s.holes.push(holePath(THREE, holeX, 0, holeR));
  return s;
}

/** Room key: bow ring at the origin, shank and bit along +x (about 8.25 cm). */
function keyShape(THREE) {
  const s = new THREE.Shape();
  const R = 0.011;
  const half = 0.0022;
  const a = Math.asin(half / R);
  s.moveTo(R * Math.cos(a), half);
  s.lineTo(0.07, half);
  s.lineTo(0.0715, 0.0008);
  s.lineTo(0.0715, -half);
  s.lineTo(0.0685, -half);
  s.lineTo(0.0685, -0.0115);
  s.lineTo(0.0655, -0.0115);
  s.lineTo(0.0655, -0.0085);
  s.lineTo(0.0625, -0.0085);
  s.lineTo(0.0625, -0.0115);
  s.lineTo(0.0575, -0.0115);
  s.lineTo(0.0575, -0.006);
  s.lineTo(0.0555, -0.006);
  s.lineTo(0.0555, -half);
  s.lineTo(R * Math.cos(a), -half);
  s.absarc(0, 0, R, -a, a, true);
  s.holes.push(holePath(THREE, -0.001, 0, 0.0055));
  return s;
}

/** Rotary dial finger wheel: a disc with ten finger holes. */
function dialShape(THREE) {
  const s = new THREE.Shape();
  s.absarc(0, 0, 0.0205, 0, Math.PI * 2, false);
  for (let k = 0; k < 10; k++) {
    const angle = deg(110 + 30 * k);
    s.holes.push(holePath(THREE, 0.0142 * Math.cos(angle), 0.0142 * Math.sin(angle), 0.0034));
  }
  return s;
}

function pageTop(s) {
  if (s >= PAGE.curve) return PAGE.flatY;
  const t = s / PAGE.curve;
  return PAGE.gutterY + (PAGE.flatY - PAGE.gutterY) * (1 - (1 - t) ** 2);
}

/** Normalised distance from a sheet's bend line for setBend (0 on the line, 1 at the far edge). */
function bendDistance(mode, x, z, w, d) {
  switch (mode) {
    case "bow": return Math.abs(x) / (w / 2);
    case "bow-z": return Math.abs(z) / (d / 2);
    case "hinge-back": return (z + d / 2) / d;
    case "hinge-front": return (d / 2 - z) / d;
    case "hinge-left": return (x + w / 2) / w;
    case "hinge-right": return (w / 2 - x) / w;
    default: throw new RangeError(`unknown bend mode "${mode}"`);
  }
}

/** Find the point and normal on a geometry at texture coordinate (u, v), or null. */
function locateUv(geometry, u, v) {
  const pos = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  const index = geometry.index;
  const count = index ? index.count : pos.count;
  const at = (k) => (index ? index.getX(k) : k);
  for (let k = 0; k < count; k += 3) {
    const ia = at(k);
    const ib = at(k + 1);
    const ic = at(k + 2);
    const ua = uv.getX(ia);
    const va = uv.getY(ia);
    const ub = uv.getX(ib);
    const vb = uv.getY(ib);
    const uc = uv.getX(ic);
    const vc = uv.getY(ic);
    const den = (vb - vc) * (ua - uc) + (uc - ub) * (va - vc);
    if (Math.abs(den) < 1e-12) continue;
    const l1 = ((vb - vc) * (u - uc) + (uc - ub) * (v - vc)) / den;
    const l2 = ((vc - va) * (u - uc) + (ua - uc) * (v - vc)) / den;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
    const point = [0, 1, 2].map((c) => l1 * pos.getComponent(ia, c) + l2 * pos.getComponent(ib, c) + l3 * pos.getComponent(ic, c));
    const e1 = [0, 1, 2].map((c) => pos.getComponent(ib, c) - pos.getComponent(ia, c));
    const e2 = [0, 1, 2].map((c) => pos.getComponent(ic, c) - pos.getComponent(ia, c));
    const normal = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    return { point, normal };
  }
  return null;
}

/** Normalise setText lines into [{ text, style, size }], one entry per line (splits "\n"). */
function normaliseLines(lines, style, size) {
  if (!Array.isArray(lines)) throw new TypeError("setText: lines must be an array of strings");
  const out = [];
  for (const item of lines) {
    const entry = typeof item === "string" ? { text: item } : item;
    if (!entry || typeof entry.text !== "string") throw new TypeError("setText: each line is a string or { text: string }");
    const lineStyle = entry.style ?? style;
    if (!TEXT_STYLES[lineStyle]) throw new RangeError(`setText: unknown style "${lineStyle}"`);
    const lineSize = entry.size ?? size;
    if (!(lineSize > 0 && lineSize < 0.1)) throw new RangeError("setText: size is the em height in metres (0 < size < 0.1)");
    for (const text of entry.text.replace(/\r\n?/g, "\n").split("\n")) {
      if (text.length > 400) throw new RangeError("setText: a line is limited to 400 characters");
      out.push({ text, style: lineStyle, size: lineSize });
    }
  }
  if (out.length > 40) throw new RangeError("setText: at most 40 lines per block");
  return out;
}

// ---------------------------------------------------------------------------
// Text surface: a canvas overlay with named blocks

function createTextSurface({ THREE, name, medium, geometry, parent, widthM, heightM, ring = null, background, blocks, defaultBlock, density, createCanvas, inkSet, anisotropy }) {
  let W;
  let H;
  if (ring) {
    W = Math.round(2 * Math.PI * ring.rOut * density);
    H = Math.round((ring.rOut - ring.rIn) * density * 2);
  } else {
    W = Math.round(widthM * density);
    H = Math.round(heightM * density);
  }
  const fit = Math.min(1, 2048 / Math.max(W, H));
  W = Math.max(16, Math.round(W * fit));
  H = Math.max(16, Math.round(H * fit));
  const canvas = createCanvas(W, H);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const pxY = ring ? H / (ring.rOut - ring.rIn) : H / heightM;
  const pxXFor = (rect) => {
    if (!ring) return W / widthM;
    const vMid = 1 - (rect[1] + rect[3] / 2);
    return W / (2 * Math.PI * (ring.rIn + vMid * (ring.rOut - ring.rIn)));
  };

  const texture = new THREE.CanvasTexture(canvas);
  texture.name = `bt:text:${name}`;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: texture,
    emissive: 0x000000,
    emissiveMap: texture,
    roughness: 1,
    roughnessMap: inkSet.roughnessMap,
    metalness: 0,
    normalMap: inkSet.normalMap,
    normalScale: new THREE.Vector2(0.25, 0.25),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  material.name = `bt:overlay:${name}`;
  material.userData = { library: "bhoottrace", materialType: "textOverlay", overlay: true, decal: true, surface: name };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `${name}:text`;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.userData = { overlay: true, surface: name };
  parent.add(mesh);

  const contents = new Map(); // block → { items, align, progress, layout, key, head }
  let drawn = [];
  let disposed = false;

  function layoutBlock(blockName, items, align) {
    const spec = blocks[blockName];
    const [rx, ry, rw, rh] = spec.rect;
    const rect = { x: rx * W, y: ry * H, w: rw * W, h: rh * H };
    const k = pxXFor(spec.rect) / pxY; // horizontal stretch keeps glyphs true to size in metres
    let scale = 1;
    let lines = [];
    let height = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      lines = [];
      height = 0;
      for (const item of items) {
        const style = TEXT_STYLES[item.style];
        const basePx = item.size * pxY * scale;
        ctx.font = style.font(basePx);
        const words = item.text.split(" ");
        const pieces = [];
        let current = null;
        for (const word of words) {
          const candidate = current === null ? word : `${current} ${word}`;
          if (current === null || ctx.measureText(candidate).width * k <= rect.w) current = candidate;
          else {
            pieces.push(current);
            current = word;
          }
        }
        pieces.push(current ?? "");
        for (const piece of pieces) {
          let px = basePx;
          let width = ctx.measureText(piece).width * k;
          if (width > rect.w && width > 0) {
            px = basePx * (rect.w / width); // a long token shrinks to fit the block width
            width = rect.w;
          }
          lines.push({ text: piece, style: item.style, px, width });
          height += px * style.lineHeight;
        }
      }
      if (height <= rect.h + 0.5 || scale < 0.4) break;
      scale *= Math.max(0.4, (rect.h / height) * 0.98);
    }
    let y = rect.y + (spec.valign === "middle" ? Math.max(0, (rect.h - height) / 2) : 0);
    let total = 0;
    for (const line of lines) {
      const lh = line.px * TEXT_STYLES[line.style].lineHeight;
      line.baseline = y + (lh - line.px) / 2 + line.px * 0.8;
      line.x = align === "center" ? rect.x + (rect.w - line.width) / 2 : align === "right" ? rect.x + rect.w - line.width : rect.x;
      y += lh;
      total += line.width;
    }
    return { rect, k, lines, total, scale };
  }

  function colourFor(style) {
    return background === "dark" ? style.onDark : style.onLight;
  }

  function redraw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawn = [];
    for (const content of contents.values()) {
      const L = content.layout;
      const reveal = content.progress * L.total;
      let cumulative = 0;
      content.head = null;
      for (const line of L.lines) {
        const visible = Math.max(0, Math.min(line.width, reveal - cumulative));
        cumulative += line.width;
        if (visible <= 0 || line.text.length === 0) continue;
        const style = TEXT_STYLES[line.style];
        const angle = style.slant + style.wobble * (hash01(line.text) - 0.5) * 2;
        const partial = visible < line.width - 0.01;
        ctx.save();
        ctx.setTransform(L.k, 0, 0, 1, 0, 0);
        ctx.translate(line.x / L.k, line.baseline);
        ctx.rotate(angle);
        ctx.font = style.font(line.px);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        if (partial) {
          ctx.beginPath();
          ctx.rect(-line.px * 0.3, -line.px * 1.25, visible / L.k + line.px * 0.3, line.px * 1.75);
          ctx.clip();
        }
        if (style.highlight) {
          ctx.fillStyle = style.highlight;
          ctx.fillText(line.text, 0, Math.max(0.6, line.px * 0.06));
        }
        ctx.fillStyle = colourFor(style);
        ctx.fillText(line.text, 0, 0);
        ctx.restore();
        drawn.push(line.text);
        // Writing point: end of the revealed part, a third of an em above the baseline.
        const lx = visible / L.k;
        const ly = -0.33 * line.px;
        const cx = line.x + L.k * (Math.cos(angle) * lx - Math.sin(angle) * ly);
        const cy = line.baseline + Math.sin(angle) * lx + Math.cos(angle) * ly;
        content.head = { u: clamp01(cx / W), v: clamp01(1 - cy / H) };
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    texture.needsUpdate = true;
  }

  function blockOf(block) {
    const b = block ?? defaultBlock;
    if (!blocks[b]) throw new RangeError(`surface "${name}" has no block "${b}" (blocks: ${Object.keys(blocks).join(", ")})`);
    return b;
  }

  function summary(block) {
    const c = contents.get(block);
    if (!c) return { surface: name, block, lines: [], progress: 0, blank: true };
    return {
      surface: name,
      block,
      lines: c.layout.lines.map((l) => l.text),
      emMetres: c.layout.lines.map((l) => l.px / pxY),
      progress: c.progress,
      inkHead: c.head,
      blank: false,
    };
  }

  function uvToWorld(u, v) {
    const hit = locateUv(geometry, clamp01(u), clamp01(v));
    if (!hit) return null;
    mesh.updateWorldMatrix(true, false);
    const point = new THREE.Vector3(...hit.point).applyMatrix4(mesh.matrixWorld);
    const normal = new THREE.Vector3(...hit.normal).transformDirection(mesh.matrixWorld);
    return { point, normal };
  }

  const surface = {
    name,
    medium,
    mesh,
    canvas,
    texture,
    material,
    width: W,
    height: H,
    background,
    blocks: Object.freeze(Object.keys(blocks)),
    defaultBlock,
    /** Write lines into a block (replacing what it held); progress 0..1 reveals left to right. */
    setText({ lines, style, progress = 1, block, size, align } = {}) {
      if (disposed) throw new Error(`surface "${name}" was disposed`);
      const b = blockOf(block);
      const spec = blocks[b];
      const items = normaliseLines(lines, style ?? spec.style, size ?? spec.size);
      if (typeof progress !== "number" || Number.isNaN(progress)) throw new TypeError("setText: progress must be a number from 0 to 1");
      if (items.length === 0) {
        contents.delete(b);
        redraw();
        return summary(b);
      }
      const finalAlign = align ?? spec.align ?? "left";
      const key = JSON.stringify([items, finalAlign]);
      const previous = contents.get(b);
      const layout = previous && previous.key === key ? previous.layout : layoutBlock(b, items, finalAlign);
      contents.set(b, { items, align: finalAlign, progress: clamp01(progress), layout, key, head: null });
      redraw();
      return summary(b);
    },
    /** Change only the reveal of a block already written. */
    setProgress(block, progress) {
      const b = blockOf(block);
      const c = contents.get(b);
      if (!c) return summary(b);
      c.progress = clamp01(progress);
      redraw();
      return summary(b);
    },
    /** Clear one block, or the whole surface. */
    clear(block) {
      if (block === undefined) contents.clear();
      else contents.delete(blockOf(block));
      redraw();
    },
    isBlank: () => contents.size === 0,
    /** The strings passed to fillText in the latest redraw, in drawing order. */
    drawn: () => [...drawn],
    content() {
      return Object.fromEntries([...contents.keys()].map((b) => [b, summary(b)]));
    },
    /** World position of the point being written in a block (null before any ink). */
    inkHead(block) {
      const c = contents.get(blockOf(block));
      if (!c || !c.head) return null;
      return uvToWorld(c.head.u, c.head.v)?.point ?? null;
    },
    uvToWorld,
    /** Projected text height per line (or per blank block at its default size) from one camera. */
    measure(camera, width, height) {
      const rows = [];
      const project = (p) => {
        const n = p.clone().project(camera);
        return { x: ((n.x + 1) / 2) * width, y: ((1 - n.y) / 2) * height, z: n.z };
      };
      const shown = (() => {
        for (let o = mesh; o; o = o.parent) if (!o.visible) return false;
        return true;
      })();
      for (const b of Object.keys(blocks)) {
        const c = contents.get(b);
        const spec = blocks[b];
        const lines = c
          ? c.layout.lines.map((l) => ({ text: l.text, style: l.style, px: l.px, cx: l.x + l.width / 2, cy: l.baseline - l.px * 0.35 }))
          : [{ text: null, style: spec.style, px: spec.size * pxY, cx: (spec.rect[0] + spec.rect[2] / 2) * W, cy: (spec.rect[1] + spec.rect[3] / 2) * H }];
        for (const line of lines) {
          const a = uvToWorld(line.cx / W, 1 - line.cy / H);
          const top = uvToWorld(line.cx / W, 1 - (line.cy - line.px) / H);
          if (!a || !top) continue;
          const pa = project(a.point);
          const pt = project(top.point);
          const emPx = Math.hypot(pa.x - pt.x, pa.y - pt.y);
          const toCamera = camera.position.clone().sub(a.point);
          const bg = BACKGROUNDS[background];
          const style = TEXT_STYLES[line.style];
          rows.push({
            surface: name,
            block: b,
            text: line.text,
            style: line.style,
            emMetres: line.px / pxY,
            emPx,
            capPx: emPx * 0.7,
            inView: pa.z > -1 && pa.z < 1 && pa.x >= 0 && pa.x <= width && pa.y >= 0 && pa.y <= height,
            facing: a.normal.dot(toCamera) > 0,
            shown,
            contrast: contrastRatio(background === "dark" ? style.onDark : style.onLight, bg),
          });
        }
      }
      return rows;
    },
    report() {
      return { name, medium, width: W, height: H, background, blank: contents.size === 0, blocks: Object.keys(blocks), content: surface.content() };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      texture.dispose();
      material.dispose();
      canvas.width = 0;
      canvas.height = 0;
    },
  };
  redraw(); // starts blank: cleared, nothing drawn
  return surface;
}

// ---------------------------------------------------------------------------
// The builder

/**
 * Build every Hero_Object and Investigator medium.
 * Options: THREE (defaults to the import-map module), materials (a library from
 * createMaterialLibrary, required), preset (defaults to the library's),
 * createCanvas(width, height) (for tests; defaults to <canvas>).
 */
export function buildHeroObjects({ THREE = THREE_MODULE, materials, preset, createCanvas = defaultCanvas } = {}) {
  if (!materials || typeof materials.get !== "function" || typeof materials.repeatFor !== "function") {
    throw new TypeError("buildHeroObjects needs { materials } from createMaterialLibrary()");
  }
  const presetName = String(preset ?? materials.preset ?? "BALANCED").toUpperCase();
  const detail = HERO_DETAIL[presetName];
  if (!detail) throw new RangeError(`unknown Graphics_Preset "${preset}"`);
  const SEG = detail.segments;
  const inkSet = materials.textures.get("ink");
  const anisotropy = materials.textures.anisotropy ?? 1;

  const group = new THREE.Group();
  group.name = "heroObjects";
  group.userData.preset = presetName;
  const objects = {};
  const hits = [];
  const surfaces = {};
  const sheets = {};
  const geometries = new Set();
  let disposed = false;

  const hitMaterial = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
  hitMaterial.name = "bt:hit";
  hitMaterial.userData = { library: "bhoottrace", materialType: "hit", hit: true };

  const track = (g) => {
    geometries.add(g);
    return g;
  };
  function mesh(geometry, materialName, name, { cast = true, receive = true } = {}) {
    const m = new THREE.Mesh(track(geometry), materials.get(materialName));
    m.name = name;
    m.castShadow = cast;
    m.receiveShadow = receive;
    m.userData.materialType = materialName;
    return m;
  }
  function node(name, parent) {
    const o = new THREE.Group();
    o.name = name;
    if (parent) parent.add(o);
    return o;
  }
  function place(name) {
    const L = HERO_LAYOUT[name];
    const root = node(name, group);
    root.position.set(L.x, DESK_TOP_Y, L.z);
    root.rotation.y = deg(L.rotY);
    root.userData.rest = { position: [L.x, DESK_TOP_Y, L.z], rotationY: deg(L.rotY) };
    root.userData.heroObject = true;
    objects[name] = root;
    return root;
  }
  // Contact shadows (Requirement 60.7, design §10.3): a soft baked-AO band around the
  // object's footprint, with no decal under the object itself. The shared decal
  // material is polygon-offset towards the camera (for floor decals), which at a
  // grazing view would draw a full blob over paper lying a millimetre above it.
  // UVs sample the radial blob texture along its radius: rIn at the footprint edge
  // (a darker band), 0.98 at the outer edge (clear).
  function addDecal(parent, geometry, { x = 0, z = 0, rotY = 0 } = {}) {
    const m = mesh(geometry, "contactShadow", `${parent.name}:contactShadow`, { cast: false, receive: false });
    m.position.set(x, DECAL_Y, z);
    m.rotation.y = rotY;
    m.renderOrder = -1;
    m.userData.decal = true;
    m.userData.contactShadow = true;
    parent.add(m);
    if (parent.userData.contactShadow) (parent.userData.contactShadows ??= [parent.userData.contactShadow]).push(m);
    else parent.userData.contactShadow = m;
    return m;
  }
  /** A rectangular band from the w × d footprint outwards by `margin`. */
  function shadow(parent, w, d, { margin = 0.006, rIn = 0.5, ...at } = {}) {
    const corners = (hw, hd) => [[-hw, -hd], [0, -hd], [hw, -hd], [hw, 0], [hw, hd], [0, hd], [-hw, hd], [-hw, 0]];
    const inner = corners(w / 2 - 0.0005, d / 2 - 0.0005);
    const outer = corners(w / 2 + margin, d / 2 + margin);
    const g = gridGeometry(THREE, 8, 1, (u, v) => {
      const k = Math.round(u * 8) % 8;
      const [px, pz] = v === 0 ? inner[k] : outer[k];
      return [px, 0, pz];
    }, (u, v) => [0.5 + 0.5 * (v === 0 ? rIn : 0.98), 0.5]);
    return addDecal(parent, g, at);
  }
  /** A round band from radius r outwards by `margin` (bell and telephone bases, lens ring). */
  function ringShadow(parent, r, { margin = 0.012, rIn = 0.3, ...at } = {}) {
    const g = gridGeometry(THREE, 32, 1, (u, v) => {
      const a = u * 2 * Math.PI;
      const rr = v === 0 ? r - 0.0005 : r + margin;
      return [rr * Math.sin(a), 0, rr * Math.cos(a)];
    }, (u, v) => [0.5 + 0.5 * (v === 0 ? rIn : 0.98), 0.5]);
    return addDecal(parent, g, at);
  }
  function addHit(parent, target, interaction, size, centre) {
    const m = new THREE.Mesh(track(new THREE.BoxGeometry(...size)), hitMaterial);
    m.name = `hit:${interaction}`;
    m.position.set(...centre);
    m.visible = false;
    m.castShadow = false;
    m.receiveShadow = false;
    m.userData = { hit: true, interaction, target };
    parent.add(m);
    hits.push(m);
    return m;
  }
  function latheGeo(profile, materialName, { phiStart = 0, phiLength = Math.PI * 2, segments = SEG } = {}) {
    const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments, phiStart, phiLength);
    scaleUv(g, materials.repeatFor(materialName, maxRadius(profile) * phiLength, profileLength(profile)));
    return g;
  }
  function cylinderGeo(rTop, rBottom, height, materialName, radial = 16) {
    const g = new THREE.CylinderGeometry(rTop, rBottom, height, radial);
    scaleUv(g, materials.repeatFor(materialName, 2 * Math.PI * Math.max(rTop, rBottom), height));
    return g;
  }
  /** A tube along a Catmull-Rom curve; floorY flattens it where it lies on the desk (the curve can overshoot). */
  function tubeGeo(points, radius, materialName, { tubular = 24, radial = 8, floorY = null } = {}) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => (p.isVector3 ? p : new THREE.Vector3(...p))));
    const g = new THREE.TubeGeometry(curve, tubular, radius, radial, false);
    scaleUv(g, materials.repeatFor(materialName, curve.getLength(), 2 * Math.PI * radius));
    if (floorY !== null) {
      const pos = g.getAttribute("position");
      for (let i = 0; i < pos.count; i++) if (pos.getY(i) < floorY) pos.setY(i, floorY);
      pos.needsUpdate = true;
      g.computeBoundingBox();
      g.computeBoundingSphere();
    }
    return g;
  }
  /** Extrude a shape lying flat: shape x → x, shape y → −z, thickness along +y from 0. */
  function extrudeFlat(shape, depth, bevel, materialName, curveSegments = 10) {
    const g = new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments, steps: 1,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(0, bevel, 0);
    scaleUv(g, materials.repeatFor(materialName, 1, 1)); // ExtrudeGeometry UVs are in metres
    return g;
  }
  function planarUvXZ(g, minX, maxX, minZ, maxZ) {
    const p = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - minX) / (maxX - minX), (maxZ - p.getZ(i)) / (maxZ - minZ));
    uv.needsUpdate = true;
    return g;
  }

  /**
   * A thin box of paper (w × t × d, centred) with an optional overlay plane on its
   * top or bottom face, and setBend(amount, mode) (a vertex-offset bend; positive
   * lifts the far edges in the sheet's own frame).
   */
  function makeSheet(name, { w, d, t, material, segX = 10, segZ = 6, overlay = null, inset = 0, bendMode = "bow", restBend = 0 }) {
    const holder = node(`${name}:sheet`);
    const g = track(new THREE.BoxGeometry(w, t, d, segX, 1, segZ));
    scaleUv(g, materials.repeatFor(material, w, d));
    const paper = new THREE.Mesh(g, materials.get(material));
    paper.name = `${name}:paper`;
    paper.castShadow = true;
    paper.receiveShadow = true;
    paper.userData.materialType = material;
    paper.userData.paperThickness = t;
    holder.add(paper);
    let overlayGeo = null;
    if (overlay) {
      overlayGeo = track(new THREE.PlaneGeometry(w - 2 * inset, d - 2 * inset, segX, segZ));
      if (overlay === "top") {
        overlayGeo.rotateX(-Math.PI / 2);
        overlayGeo.translate(0, t / 2 + OVERLAY_LIFT, 0);
      } else {
        overlayGeo.rotateX(Math.PI / 2);
        overlayGeo.translate(0, -t / 2 - OVERLAY_LIFT, 0);
      }
    }
    const basePaper = Float32Array.from(g.getAttribute("position").array);
    const baseOverlay = overlayGeo ? Float32Array.from(overlayGeo.getAttribute("position").array) : null;
    let current = { amount: 0, mode: bendMode };
    function apply(geometry, base, amount, mode) {
      const pos = geometry.getAttribute("position");
      for (let i = 0; i < pos.count; i++) {
        const x = base[i * 3];
        const z = base[i * 3 + 2];
        const s = clamp01(bendDistance(mode, x, z, w, d));
        pos.setY(i, base[i * 3 + 1] + amount * s * s);
      }
      pos.needsUpdate = true;
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    }
    function setBend(amount = 0, mode = bendMode) {
      bendDistance(mode, 0, 0, w, d); // validates the mode
      apply(g, basePaper, amount, mode);
      if (overlayGeo) apply(overlayGeo, baseOverlay, amount, mode);
      current = { amount, mode };
      return current;
    }
    if (restBend) setBend(restBend, bendMode);
    const sheet = { name, holder, paper, overlayGeo, w, d, t, setBend, bend: () => ({ ...current }), restBend, bendMode };
    holder.userData.paperThickness = t;
    holder.userData.setBend = setBend;
    sheets[name] = sheet;
    return sheet;
  }

  function addSurface(name, spec) {
    const s = createTextSurface({
      THREE,
      name,
      density: detail.textPxPerMetre * (spec.dense ? 2 : 1),
      createCanvas,
      inkSet,
      anisotropy,
      background: "light",
      defaultBlock: "main",
      ...spec,
    });
    surfaces[name] = s;
    return s;
  }

  // --- Telephone (candlestick, about 30 cm; base 11 cm) ----------------------
  {
    const root = place("telephone");
    root.userData.medium = "Telephone_Recording";
    ringShadow(root, 0.0552, { margin: 0.016 });
    const body = node("telephoneBody", root);
    objects.telephoneBody = body;
    body.add(mesh(latheGeo(TELEPHONE_BASE, "lacquer"), "lacquer", "telephone:base"));

    const lacquer = [latheGeo(TELEPHONE_STEM, "lacquer")];
    const brass = [latheGeo(TELEPHONE_COLLAR_LOW, "brass"), latheGeo(TELEPHONE_COLLAR_TOP, "brass")];
    const neck = cylinderGeo(0.0062, 0.0072, 0.02, "brass");
    neck.translate(0, 0.2475, 0);
    brass.push(neck);
    // Transmitter housing and horn mouthpiece, facing forward and 15° up.
    const tx = new THREE.Matrix4().makeRotationX(deg(75)).setPosition(0, 0.2575, 0.0105);
    lacquer.push(latheGeo(TRANSMITTER, "lacquer").applyMatrix4(tx), latheGeo(MOUTHPIECE, "lacquer").applyMatrix4(tx));
    brass.push(latheGeo(TRANSMITTER_RING, "brass").applyMatrix4(tx));
    // Cradle hook: a two-pronged brass fork on the left of the stem.
    for (const z of [-0.0135, 0.0135]) {
      brass.push(tubeGeo([[-0.012, 0.199, 0], [-0.02, 0.198, z * 0.8], [-0.031, 0.199, z], [-0.039, 0.205, z], [-0.041, 0.213, z]], 0.0021, "brass", { tubular: 14, radial: 6 }));
    }
    const boss = cylinderGeo(0.0045, 0.0045, 0.01, "brass", 12);
    boss.rotateZ(Math.PI / 2);
    boss.translate(-0.012, 0.199, 0);
    brass.push(boss);
    // Rotary dial on the base front, facing forward and up.
    const dialMatrix = new THREE.Matrix4().makeRotationX(deg(-40)).setPosition(0, 0.0255, 0.046);
    const mount = cylinderGeo(0.0225, 0.0225, 0.012, "lacquer", SEG);
    mount.rotateX(Math.PI / 2);
    mount.translate(0, 0, -0.006);
    lacquer.push(mount.applyMatrix4(dialMatrix));
    const plateGeo = new THREE.CircleGeometry(0.0195, SEG);
    scaleUv(plateGeo, materials.repeatFor("paper", 0.039, 0.039));
    plateGeo.translate(0, 0, 0.0002);
    plateGeo.applyMatrix4(dialMatrix);
    const wheel = new THREE.ExtrudeGeometry(dialShape(THREE), { depth: 0.0016, bevelEnabled: true, bevelThickness: 0.0003, bevelSize: 0.0003, bevelSegments: 1, curveSegments: 6 });
    scaleUv(wheel, materials.repeatFor("brass", 1, 1));
    wheel.translate(0, 0, 0.0013);
    brass.push(wheel.applyMatrix4(dialMatrix));
    const cap = cylinderGeo(0.006, 0.006, 0.0025, "brass", 16);
    cap.rotateX(Math.PI / 2);
    cap.translate(0, 0, 0.0035);
    brass.push(cap.applyMatrix4(dialMatrix));
    const stop = new THREE.BoxGeometry(0.0016, 0.006, 0.002);
    stop.rotateZ(deg(15 - 90));
    stop.translate(0.0215 * Math.cos(deg(15)), 0.0215 * Math.sin(deg(15)), 0.0035);
    brass.push(stop.applyMatrix4(dialMatrix));
    body.add(mesh(mergeGeometries(THREE, lacquer), "lacquer", "telephone:body"));
    body.add(mesh(mergeGeometries(THREE, brass), "brass", "telephone:brass"));
    body.add(mesh(plateGeo, "paper", "telephone:dialPlate", { cast: false }));
    // Cord from the receiver down to the desk and into the back of the base.
    body.add(mesh(tubeGeo([
      [-0.038, 0.088, 0], [-0.046, 0.06, 0.012], [-0.06, 0.022, 0.03], [-0.07, 0.0034, 0.035], [-0.08, 0.003, 0],
      [-0.07, 0.003, -0.04], [-0.04, 0.003, -0.065], [-0.012, 0.004, -0.06], [0, 0.008, -0.05],
    ], 0.0026, "leather", { tubular: 48, radial: 8, floorY: 0.0002 }), "leather", "telephone:cord"));
    // Receiver, hanging in the fork; the pivot is the hook seat.
    const receiver = node("receiver", body);
    receiver.position.set(-0.034, 0.2005, 0);
    objects.receiver = receiver;
    const rBody = mesh(latheGeo(RECEIVER, "lacquer"), "lacquer", "telephone:receiver");
    rBody.position.set(-0.004, 0.0045, 0);
    receiver.add(rBody);
    const rRing = mesh(latheGeo(RECEIVER_RING, "brass"), "brass", "telephone:receiverRing");
    rRing.position.copy(rBody.position);
    receiver.add(rRing);
    receiver.userData.rest = { position: receiver.position.toArray(), rotation: [0, 0, 0] };
    addHit(root, "telephone", "SKIP_RECORDING", [0.15, 0.31, 0.16], [-0.012, 0.155, 0.008]);
    // Player-paced mode: a more generous hit over the whole telephone and receiver for PICK_UP_RECEIVER.
    addHit(root, "telephone", "PICK_UP_RECEIVER", [0.26, 0.4, 0.26], [-0.012, 0.18, 0.008]);
  }

  // --- Worn note beside the telephone (T-05) ----------------------------------
  {
    const root = place("telephoneNote");
    root.userData.medium = "T-05 note";
    const N = { w: 0.105, d: 0.074, t: 0.0005 };
    shadow(root, N.w, N.d);
    const sheet = makeSheet("telephoneNote", { ...N, material: "paper", overlay: "top", inset: 0.004, restBend: 0.0014, segX: 8, segZ: 6 });
    sheet.holder.position.y = GAP + N.t / 2;
    root.add(sheet.holder);
    addSurface("telephoneNote", { medium: "T-05 note", geometry: sheet.overlayGeo, parent: sheet.holder, widthM: N.w - 0.008, heightM: N.d - 0.008, blocks: NOTE_BLOCKS });
  }

  // --- Guestbook (open spread about 30 × 22 cm; 3 cm closed) -------------------
  {
    const root = place("guestbook");
    root.userData.medium = "Guestbook_Warning";
    root.userData.closedThickness = 2 * PAGE.flatY;
    shadow(root, 2 * (COVER.inner + COVER.w) + 0.001, COVER.d + 0.001, { margin: 0.02, rIn: 0.32 });
    const leather = [];
    for (const side of [-1, 1]) {
      const cx = side * (COVER.inner + COVER.w / 2);
      const g = extrudeFlat(roundedRectShape(THREE, COVER.w, COVER.d, 0.004, cx, 0), 0.0022, 0.0004, "leather", 6);
      planarUvXZ(g, cx - COVER.w / 2 - 0.0004, cx + COVER.w / 2 + 0.0004, -COVER.d / 2 - 0.0004, COVER.d / 2 + 0.0004);
      leather.push(g);
    }
    const spine = new THREE.BoxGeometry(0.016, 0.0026, COVER.d - 0.002);
    spine.translate(0, 0.0013, 0);
    leather.push(spine);
    root.add(mesh(mergeGeometries(THREE, leather), "leather", "guestbook:cover"));

    // Page blocks: the stack of pages, curving down into the gutter.
    const blocks = [];
    for (const side of [-1, 1]) {
      const pts = [
        [PAGE.gutter, PAGE.baseY], [PAGE.gutter + PAGE.width, PAGE.baseY],
        [PAGE.gutter + PAGE.width, PAGE.flatY - 0.0006], [PAGE.gutter + PAGE.width - 0.0006, PAGE.flatY],
      ];
      for (let i = 0; i <= 10; i++) {
        const s = PAGE.curve * (1 - i / 10);
        pts.push([PAGE.gutter + s, pageTop(s)]);
      }
      const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(side * x, y)));
      const g = new THREE.ExtrudeGeometry(shape, { depth: PAGE.depth, bevelEnabled: false, curveSegments: 1, steps: 1 });
      g.translate(0, 0, -PAGE.depth / 2);
      scaleUv(g, materials.repeatFor("paper", 1, 1));
      blocks.push(g);
    }
    root.add(mesh(mergeGeometries(THREE, blocks), "paper", "guestbook:pageBlocks"));

    // Top pages (ruled) with their text overlays.
    const [ru, rv] = materials.repeatFor("pagePaper", 1, 1);
    for (const side of [-1, 1]) {
      const name = side > 0 ? "pageRight" : "pageLeft";
      const page = node(name, root);
      objects[name] = page;
      const sAt = (u) => (side > 0 ? u : 1 - u) * PAGE.width;
      const at = (u, v, lift) => {
        const s = sAt(u);
        return [side * (PAGE.gutter + s), pageTop(s) + lift, (0.5 - v) * PAGE.depth];
      };
      const sheetGeo = gridGeometry(THREE, 24, 2, (u, v) => at(u, v, 0.0001), (u, v, p) => [p[0] * ru, -p[2] * rv]);
      page.add(mesh(sheetGeo, "pagePaper", `guestbook:${name}`));
      const overlayGeo = track(gridGeometry(THREE, 24, 2, (u, v) => at(u, v, 0.0001 + OVERLAY_LIFT * 1.5), (u, v) => [u, v]));
      addSurface(name, { medium: side > 0 ? "Guestbook_Warning (warning block)" : "Guestbook page", geometry: overlayGeo, parent: page, widthM: PAGE.width, heightM: PAGE.depth, blocks: pageBlocks(side) });
    }
    // A leaf that can turn from the right page to the left (SAFE_REPLAY's fresh page).
    const turn = node("pageTurn", root);
    turn.position.set(PAGE.gutter, PAGE.flatY + 0.0004, 0);
    turn.visible = false;
    objects.pageTurn = turn;
    const leaf = makeSheet("pageTurn", { w: PAGE.width, d: PAGE.depth, t: 0.0003, material: "pagePaper", bendMode: "hinge-left", segX: 12, segZ: 4 });
    leaf.holder.position.x = PAGE.width / 2;
    turn.add(leaf.holder);
  }

  // --- Carbon sheet (under slip1, one corner peeking out) ----------------------
  {
    const root = place("carbon");
    root.userData.medium = "Carbon_Annotation";
    shadow(root, CARBON.w, CARBON.d, { margin: 0.005, rIn: 0.55 });
    const hinge = node("carbonHinge", root);
    hinge.position.set(0, GAP + CARBON.t / 2, -CARBON.d / 2);
    objects.carbonHinge = hinge;
    const sheet = makeSheet("carbon", { ...CARBON, material: "carbon", overlay: "bottom", inset: 0.002, restBend: 0.0006 });
    sheet.holder.position.z = CARBON.d / 2;
    hinge.add(sheet.holder);
    addSurface("carbon", { medium: "Carbon_Annotation and carbon evidence (underside)", geometry: sheet.overlayGeo, parent: sheet.holder, widthM: CARBON.w - 0.004, heightM: CARBON.d - 0.004, background: "dark", blocks: CARBON_BLOCKS });
    addHit(root, "carbon", "CHOOSE_CARBON", [0.08, 0.05, 0.07], [-CARBON.w / 2 + 0.01, 0.02, CARBON.d / 2 - 0.008]);
    addHit(hinge, "carbon", "CHOOSE_RECONSTRUCT", [0.18, 0.05, 0.13], [0, 0, CARBON.d / 2]);
  }

  // --- Registration slips ----------------------------------------------------
  function buildSlip(name, { interaction = null, causeInteraction = null, visible = true, y = GAP + SLIP.t / 2, medium = "Registration slip" } = {}) {
    const root = place(name);
    root.visible = visible;
    shadow(root, SLIP.w, SLIP.d);
    const sheet = makeSheet(name, { ...SLIP, material: "slipPaper", overlay: "top", inset: 0.002, restBend: 0.001 });
    sheet.holder.position.y = y;
    root.add(sheet.holder);
    addSurface(name, { medium, geometry: sheet.overlayGeo, parent: sheet.holder, widthM: SLIP.w - 0.004, heightM: SLIP.d - 0.004, blocks: SLIP_BLOCKS });
    if (interaction) addHit(root, name, interaction, [0.2, 0.05, 0.14], [0, 0.02, 0]);
    // The cause challenge points at the slip too; the renderer enables hits by event name.
    if (causeInteraction) addHit(root, name, causeInteraction, [0.2, 0.05, 0.14], [0, 0.02, 0]);
    return root;
  }
  buildSlip("slip1", { interaction: "SELECT_SLIP", causeInteraction: "CHOOSE_CAUSE_FIRST_SLIP", y: GAP + CARBON.t + 0.0002 + SLIP.t / 2, medium: "First registration slip" });
  buildSlip("slip2", { causeInteraction: "CHOOSE_CAUSE_SECOND_SLIP", visible: false, medium: "Second registration slip (Unsafe_Retry)" });
  buildSlip("repairSlipNew", { interaction: "CHOOSE_CREATE_SLIP", visible: false, medium: "Repair choice: a new slip (T-15)" });
  buildSlip("repairSlipOriginal", { interaction: "CHOOSE_REUSE_SLIP", visible: false, medium: "Repair choice: the original slip (T-16)" });

  // --- Fresh slip pad (CHOOSE_NEW_SLIP) --------------------------------------
  {
    const root = place("freshSlipPad");
    shadow(root, SLIP.w, SLIP.d, { margin: 0.008, rIn: 0.4 });
    const stack = new THREE.BoxGeometry(SLIP.w, 0.003, SLIP.d, 1, 1, 1);
    scaleUv(stack, materials.repeatFor("slipPaper", SLIP.w, SLIP.d));
    stack.translate(0, GAP + 0.0015, 0);
    root.add(mesh(stack, "slipPaper", "freshSlipPad:stack"));
    const top = makeSheet("freshSlipPad", { ...SLIP, material: "slipPaper", restBend: 0.0008 });
    top.holder.position.set(0.003, GAP + 0.003 + 0.0002 + SLIP.t / 2, -0.002);
    top.holder.rotation.y = deg(3);
    root.add(top.holder);
    root.userData.topSheetY = DESK_TOP_Y + top.holder.position.y;
    addHit(root, "freshSlipPad", "CHOOSE_NEW_SLIP", [0.19, 0.05, 0.14], [0, 0.02, 0]);
  }

  // --- Annotated_Slip (face-down) --------------------------------------------
  {
    const root = place("annotatedSlip");
    root.userData.medium = "Annotated_Slip";
    root.userData.poses = { rest: { ...HERO_LAYOUT.annotatedSlip }, repair: { ...ANNOTATED_REPAIR_POSE } };
    shadow(root, SLIP.w, SLIP.d);
    const flip = node("annotatedFlip", root);
    flip.position.y = GAP + SLIP.t / 2;
    flip.rotation.z = Math.PI; // face-down: the written side faces the desk
    objects.annotatedFlip = flip;
    const sheet = makeSheet("annotatedSlip", { ...SLIP, material: "slipPaper", overlay: "top", inset: 0.002, restBend: -0.001 });
    flip.add(sheet.holder);
    addSurface("annotatedSlip", { medium: "Annotated_Slip", geometry: sheet.overlayGeo, parent: sheet.holder, widthM: SLIP.w - 0.004, heightM: SLIP.d - 0.004, blocks: ANNOTATED_BLOCKS });
  }

  // --- Fountain pen (14 cm × 1.2 cm); the root is at the nib tip --------------
  {
    const root = place("pen");
    shadow(root, 0.14, 0.013, { margin: 0.007, rIn: 0.35, x: 0.07 });
    const penBody = node("penBody", root);
    penBody.position.y = PEN_AXIS_Y;
    objects.penBody = penBody;
    const toAxisX = new THREE.Matrix4().makeRotationZ(-Math.PI / 2); // lathe axis y → +x
    const lacquer = [PEN_FEED, PEN_SECTION, PEN_BARREL, PEN_CAP].map((p) => latheGeo(p, "lacquer", { segments: 24 }).applyMatrix4(toAxisX));
    const nib = latheGeo(PEN_NIB, "brass", { phiStart: 1.5 * Math.PI - 0.45 * Math.PI, phiLength: 0.9 * Math.PI, segments: 16 });
    const clip = new THREE.BoxGeometry(0.0028, 0.031, 0.001);
    scaleUv(clip, materials.repeatFor("brass", 0.0028, 0.031));
    clip.translate(0, 0.1185, 0.0069);
    const brass = [nib, latheGeo(PEN_THREAD, "brass", { segments: 24 }), latheGeo(PEN_BAND, "brass", { segments: 24 }), clip].map((g) => g.applyMatrix4(toAxisX));
    penBody.add(mesh(mergeGeometries(THREE, lacquer), "lacquer", "pen:barrel"));
    penBody.add(mesh(mergeGeometries(THREE, brass), "brass", "pen:trim"));
  }

  // --- Brass bell (9 cm base, 7 cm with the striker) --------------------------
  {
    const root = place("bell");
    root.userData.medium = "Bell_Recording";
    ringShadow(root, 0.045, { margin: 0.014 });
    root.add(mesh(latheGeo(BELL_BASE, "lacquer"), "lacquer", "bell:base"));
    root.add(mesh(latheGeo(BELL_DOME, "brass"), "brass", "bell:dome"));
    const striker = node("striker", root);
    striker.position.y = BELL_DOME_TOP;
    striker.userData.travel = { press: -0.008, raise: 0.006 };
    striker.userData.rest = { position: striker.position.toArray() };
    objects.striker = striker;
    striker.add(mesh(mergeGeometries(THREE, [latheGeo(BELL_STEM, "brass", { segments: 16 }), latheGeo(BELL_BUTTON, "brass")]), "brass", "bell:striker"));
    // Generous hit for the cause challenge (CHOOSE_CAUSE_BELL), nudged toward the camera side of the desk.
    addHit(root, "bell", "CHOOSE_CAUSE_BELL", [0.14, 0.12, 0.14], [-0.02, 0.04, 0]);
  }

  // --- Bhoot_Vision lens (7 cm glass in a brass ring, about 18.7 cm long) ------
  {
    const root = place("lens");
    root.userData.medium = "Lens_Engravings";
    ringShadow(root, 0.0432, { margin: 0.01, rIn: 0.35 });
    shadow(root, LENS_HANDLE_START - LENS_HANDLE_END + 0.018, 0.017, { margin: 0.006, rIn: 0.4, x: (LENS_HANDLE_END - 0.041) / 2 });
    const raise = node("lensRaise", root);
    objects.lensRaise = raise;
    const ferrule = latheGeo(LENS_FERRULE, "brass", { segments: 20 });
    ferrule.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(-0.041, LENS_HANDLE_Y, 0));
    raise.add(mesh(mergeGeometries(THREE, [latheGeo(LENS_RIM, "brass"), ferrule]), "brass", "lens:ring"));
    const handle = latheGeo(LENS_HANDLE, "wood", { segments: 24 });
    handle.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(LENS_HANDLE_START, LENS_HANDLE_Y, 0));
    raise.add(mesh(handle, "wood", "lens:handle"));
    raise.add(mesh(latheGeo(LENS_GLASS, "glass"), "glass", "lens:glass", { cast: false }));
    const inner = node("lensInnerRing", raise);
    objects.lensInnerRing = inner;
    inner.add(mesh(latheGeo(LENS_INNER_RING, "brass"), "brass", "lens:innerRing"));
    const ring = { rIn: 0.0266, rOut: 0.0352 };
    const ringGeo = track(gridGeometry(THREE, Math.max(48, SEG * 2), 2, (u, v) => {
      const b = (u - 0.5) * 2 * Math.PI;
      const r = ring.rIn + v * (ring.rOut - ring.rIn);
      return [r * Math.sin(b), LENS_INNER_TOP + OVERLAY_LIFT, -r * Math.cos(b)];
    }, (u, v) => [u, v]));
    addSurface("lensEngraving", { medium: "Lens_Engravings (inner ring)", geometry: ringGeo, parent: inner, ring, background: "brass", blocks: ENGRAVING_BLOCKS, defaultBlock: "outer", dense: true });
    addHit(raise, "lens", "ACTIVATE_LENS", [0.23, 0.07, 0.12], [-0.05, 0.02, 0]);
  }

  // --- Lens_Note (face-down tag tied to the lens) -----------------------------
  {
    const root = place("lensNote");
    root.userData.medium = "Lens_Note";
    shadow(root, 0.075, 0.045);
    const flip = node("lensNoteFlip", root);
    flip.position.y = 0.0012; // the brass eyelet rim (0.75 mm proud of each face) holds the tag just off the desk
    flip.rotation.z = Math.PI; // face-down until BHOOT_VISION_READY
    objects.lensNoteFlip = flip;
    const tag = extrudeFlat(luggageTagShape(THREE, 0.075, 0.045, 0.009, -0.029, 0.0028), 0.0006, 0.0001, "paper", 8);
    tag.translate(0, -0.0004, 0);
    const tagMesh = mesh(tag, "paper", "lensNote:tag");
    tagMesh.userData.paperThickness = 0.0008;
    flip.add(tagMesh);
    const eyelets = [0.00045, -0.00045].map((y) => {
      const g = new THREE.TorusGeometry(0.004, 0.0007, 6, 20);
      scaleUv(g, materials.repeatFor("brass", 0.025, 0.0044));
      g.rotateX(-Math.PI / 2);
      g.translate(-0.029, y, 0);
      return g;
    });
    flip.add(mesh(mergeGeometries(THREE, eyelets), "brass", "lensNote:eyelet"));
    const overlayGeo = track(new THREE.PlaneGeometry(0.058, 0.04, 4, 3));
    overlayGeo.rotateX(-Math.PI / 2);
    overlayGeo.translate(0.006, 0.0004 + OVERLAY_LIFT, 0);
    addSurface("lensNote", { medium: "Lens_Note", geometry: overlayGeo, parent: flip, widthM: 0.058, heightM: 0.04, blocks: LENS_NOTE_BLOCKS, dense: true });
    // The string from the tag's hole to the end of the lens handle.
    group.updateMatrixWorld(true);
    const hole = root.worldToLocal(flip.localToWorld(new THREE.Vector3(-0.029, 0, 0)));
    const handleEnd = root.worldToLocal(objects.lensRaise.localToWorld(new THREE.Vector3(LENS_HANDLE_END + 0.006, LENS_HANDLE_Y + 0.008, 0)));
    const lerp = (t, lift) => new THREE.Vector3().lerpVectors(hole, handleEnd, t).setY(lift);
    const bulge = (p, k) => p.add(new THREE.Vector3(-(handleEnd.z - hole.z), 0, handleEnd.x - hole.x).normalize().multiplyScalar(k));
    root.add(mesh(tubeGeo([
      hole.clone().setY(GAP + 0.0006), bulge(lerp(0.3, 0.0008), 0.012), bulge(lerp(0.65, 0.0008), 0.008),
      lerp(0.9, 0.0012), handleEnd,
    ], 0.0007, "leather", { tubular: 32, radial: 5, floorY: 0.0002 }), "leather", "lensNote:string"));
  }

  // --- Room_Token: key on a tag, hidden at its landing spot -------------------
  {
    const root = place("roomToken");
    root.visible = false;
    root.userData.medium = "Room_Token (Missing_Key)";
    root.userData.dropFrom = [...KEY_HOOK_POSITION];
    shadow(root, 0.139, 0.028, { margin: 0.006, rIn: 0.45, x: -0.002 });
    const key = extrudeFlat(keyShape(THREE), 0.0022, 0.0004, "brass", 10);
    key.translate(-0.004, 0, 0);
    root.add(mesh(key, "brass", "roomToken:key"));
    const ring = new THREE.TorusGeometry(0.009, 0.0009, 6, 28);
    scaleUv(ring, materials.repeatFor("brass", 0.057, 0.0057));
    ring.rotateX(-Math.PI / 2);
    ring.rotateZ(deg(8));
    ring.translate(-0.016, 0.0022, 0);
    root.add(mesh(ring, "brass", "roomToken:ring"));
    const tagShape = roundedRectShape(THREE, 0.05, 0.028, 0.004);
    tagShape.holes.push(holePath(THREE, 0.021, 0, 0.0024));
    const tag = extrudeFlat(tagShape, 0.0006, 0.0001, "paper", 6);
    tag.translate(-0.0455, 0, 0);
    const tagMesh = mesh(tag, "paper", "roomToken:tag");
    tagMesh.userData.paperThickness = 0.0008;
    root.add(tagMesh);
    const overlayGeo = track(new THREE.PlaneGeometry(0.036, 0.022, 3, 2));
    overlayGeo.rotateX(-Math.PI / 2);
    overlayGeo.translate(-0.0495, 0.0008 + OVERLAY_LIFT, 0);
    addSurface("roomTokenTag", { medium: "Room_Token tag (Receipt)", geometry: overlayGeo, parent: root, widthM: 0.036, heightM: 0.022, blocks: TAG_BLOCKS, dense: true });
  }

  // --- Desk card (T-06), a tent card --------------------------------------------
  {
    const root = place("deskCard");
    root.userData.medium = "T-06 desk card";
    shadow(root, 0.095, 0.04, { margin: 0.008, rIn: 0.35 });
    const P = { w: 0.095, d: 0.04, t: 0.001 };
    const front = makeSheet("deskCard", { ...P, material: "paper", overlay: "top", inset: 0.002, segX: 4, segZ: 2 });
    front.holder.rotation.x = deg(60);
    front.holder.position.set(0, 0.0179, 0.01);
    root.add(front.holder);
    const back = makeSheet("deskCardBack", { ...P, material: "paper", segX: 2, segZ: 1 });
    back.holder.rotation.x = deg(-60);
    back.holder.position.set(0, 0.0179, -0.01);
    root.add(back.holder);
    addSurface("deskCard", { medium: "T-06 desk card", geometry: front.overlayGeo, parent: front.holder, widthM: P.w - 0.004, heightM: P.d - 0.004, blocks: CARD_BLOCKS });
  }

  group.updateMatrixWorld(true);

  // ---------------------------------------------------------------------------
  // API

  const shownChain = (o) => {
    for (let x = o; x && x !== group.parent; x = x.parent) if (!x.visible && !x.userData.hit) return false;
    return true;
  };
  const surfaceOf = (target) => {
    const s = typeof target === "string" ? surfaces[target] : target;
    if (!s || typeof s.setText !== "function") throw new RangeError(`unknown text surface "${target}"`);
    return s;
  };
  function boxOf(root) {
    root.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    root.traverse((o) => {
      if (!o.isMesh || o.userData.hit || o.userData.decal) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box.union(tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
    });
    return box;
  }
  function computeBounds() {
    const out = {};
    const all = new THREE.Box3();
    for (const name of Object.keys(HERO_LAYOUT)) {
      out[name] = boxOf(objects[name]);
      all.union(out[name]);
    }
    out.all = all;
    return out;
  }
  function cameraAt(anchor, width, height) {
    const camera = new THREE.PerspectiveCamera(anchor.fov, width / height, 0.01, 30);
    camera.position.set(...anchor.position);
    camera.lookAt(...anchor.target);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    return camera;
  }

  const api = {
    group,
    objects,
    hits,
    surfaces,
    sheets,
    preset: presetName,
    bounds: computeBounds(),
    computeBounds,
    /** setText(name | surface, { lines, style, progress, block, size, align }). */
    setText: (target, options) => surfaceOf(target).setText(options),
    clearText: (target, block) => surfaceOf(target).clear(block),
    /** Bend a paper sheet (slip1, carbon, pageTurn, …) by `amount` metres at its far edge. */
    bend(name, amount = 0, mode) {
      const sheet = sheets[name];
      if (!sheet) throw new RangeError(`unknown sheet "${name}"`);
      return sheet.setBend(amount, mode);
    },
    /**
     * Register a hit mesh built elsewhere (effects.js: the apparition's INSPECT_APPARITION hit) so the
     * renderer's activeHits(events) finds it. It is shown only while its own parent chain is shown.
     */
    registerHit(mesh) {
      if (!mesh || hits.includes(mesh)) return mesh;
      mesh.userData = { ...mesh.userData, hit: true };
      hits.push(mesh);
      return mesh;
    },
    /** Hit meshes for the given interaction events whose objects are shown. */
    activeHits(events = Object.keys(HERO_INTERACTIONS)) {
      const wanted = new Set(events);
      return hits.filter((h) => wanted.has(h.userData.interaction) && shownChain(h));
    },
    /** Projected text heights at 1280 × 720 from the design §3.1 anchors (SLIP = CHECK_IN framing). */
    legibility({ anchors = REPORT_ANCHORS, surfacesByAnchor = LEGIBILITY_SURFACES, width = 1280, height = 720 } = {}) {
      group.updateMatrixWorld(true);
      const rows = [];
      for (const [anchorName, names] of Object.entries(surfacesByAnchor)) {
        const anchor = anchors[anchorName];
        if (!anchor) continue;
        const camera = cameraAt(anchor, width, height);
        for (const n of names) if (surfaces[n]) for (const row of surfaces[n].measure(camera, width, height)) rows.push({ anchor: anchorName, ...row });
      }
      return rows;
    },
    /** Screen-space size (CSS px at 1280 × 720) of each hit box from the anchors its event is offered at. */
    hitReport({ anchors = REPORT_ANCHORS, hitAnchors = HIT_ANCHORS, width = 1280, height = 720 } = {}) {
      group.updateMatrixWorld(true);
      const rows = [];
      for (const h of hits) {
        const box = new THREE.Box3().setFromObject(h, true);
        const corners = [];
        for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
        for (const anchorName of hitAnchors[h.userData.interaction] ?? []) {
          const camera = cameraAt(anchors[anchorName], width, height);
          const pts = corners.map((c) => c.clone().project(camera));
          const inFront = pts.every((p) => p.z > -1 && p.z < 1);
          const xs = pts.map((p) => ((p.x + 1) / 2) * width);
          const ys = pts.map((p) => ((1 - p.y) / 2) * height);
          const clip = (v, max) => Math.min(max, Math.max(0, v));
          const w = clip(Math.max(...xs), width) - clip(Math.min(...xs), width);
          const hgt = clip(Math.max(...ys), height) - clip(Math.min(...ys), height);
          rows.push({
            interaction: h.userData.interaction, target: h.userData.target, anchor: anchorName,
            widthPx: inFront ? w : 0, heightPx: inFront ? hgt : 0, inView: inFront && w > 0 && hgt > 0, shown: shownChain(h),
          });
        }
      }
      return rows;
    },
    /** Summary for the QA log and the browser checks. */
    report() {
      let meshes = 0;
      group.traverse((o) => {
        if (o.isMesh && !o.userData.hit && shownChain(o)) meshes++;
      });
      return {
        preset: presetName,
        objects: Object.keys(objects).map((n) => ({ name: n, shown: shownChain(objects[n]), position: objects[n].getWorldPosition(new THREE.Vector3()).toArray().map((v) => Math.round(v * 1e4) / 1e4) })),
        surfaces: Object.values(surfaces).map((s) => s.report()),
        hits: hits.map((h) => ({ interaction: h.userData.interaction, target: h.userData.target })),
        shownMeshes: meshes,
      };
    },
    /** Free the geometry, text canvases and overlay materials; the material library stays. */
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const s of Object.values(surfaces)) s.dispose();
      for (const g of geometries) g.dispose();
      geometries.clear();
      hitMaterial.dispose();
    },
  };
  return api;
}
