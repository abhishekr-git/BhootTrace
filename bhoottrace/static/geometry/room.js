// BhootTrace 1.0 — "The Guest Who Never Left": the reception room (task 8.3;
// Requirements 11.6, 28.1-28.3, 28.5, 55.8, 60.1, 60.7).
//
// One room of a Kerala heritage guesthouse, 7 x 6 x 3.5 m (design §2.1): red-oxide
// terracotta floor, lime-plaster walls over a red-oxide dado with teak skirting and
// rail, dark teak posts on granite plinths with carved brackets, a plank ceiling on
// exposed joists, a deep-reveal window with turned teak bars, a louvred transom and
// rain-streaked glass, and a night view of coconut palms over the backwaters.
// Furniture and props at the design §2.2 positions and Table 10 sizes: the
// reception desk (top Y = 1.00, 2.4 x 0.8 m, bevelled raised-panel front), the
// clerk's empty chair turned away, the key rack (8 hooks, hook index 3 empty: the
// Missing_Key clue, Requirement 55.8), the previous investigator's notes pinned
// beside it, the wall clock stopped at 11:59 with a "31 October" date card, the
// carved mirror on the east wall with a broken corner, the hanging oil lamp and a
// carved-gourd lantern on a stool by the window.
//
// The carved gourd lantern is a Halloween nod (a jack-o'-lantern carved from a
// gourd); it is not presented as a Kerala custom, and nothing here claims the
// guesthouse lore is a real tradition.
//
//   const materials = createMaterialLibrary({ preset, renderer });
//   const room = buildRoom({ THREE, materials, preset });
//   scene.add(room.group);
//   room.anchors.lampFlame   // where renderer3d.js puts the lamp's PointLight
//   room.bounds              // [{ name, box }] furniture AABBs for the camera rule
//   room.update(dt, t);      // optional: gentle flame / lantern breathing
//   room.dispose();          // geometries, room-owned materials and textures
//
// Hero_Objects (telephone, guestbook, slips, carbon, pen, bell, lens, notes, token)
// are built by geometry/hero.js; anchors.heroSlots holds their §2.2 desk positions.
//
// Materials: every mesh uses a material from geometry/materials.js. Where a room
// surface needs a tint, a printed face or a glow, it uses a clone of a library
// material (userData.variantOf names it) that keeps the library's colour,
// roughness and normal maps; only the label, sky, rain and carving maps are drawn
// here. UVs are in metres and scaled with scaleUv(geometry, materials.repeatFor(
// name, 1, 1)), so shared materials keep their real-world texel density. Wood UVs
// follow each board's long axis (grain along U, Requirement 60.3).
//
// Contact shadows: every piece of furniture and every wall-mounted object has a
// decal child (userData.decal = true, 'contactShadow' material or its softer wall
// variant) where it meets its support (Requirement 60.7, design §10.3).
import * as THREE_MODULE from "three";
import { createMaterialLibrary, scaleUv } from "./materials.js";
import { normalisePreset } from "./textures.js";
import { fbm, generateTextureData, heightToNormal, makeRng } from "./texture-gen.js";

const TAU = Math.PI * 2;

/** Room volume (design §2.1): X ±3.5, Y 0..3.5, Z ±3.0; walls 0.3 m thick. */
export const ROOM = Object.freeze({
  width: 7, depth: 6, height: 3.5, wallThickness: 0.3,
  min: Object.freeze([-3.5, 0, -3]), max: Object.freeze([3.5, 3.5, 3]),
  joistBottom: 3.38, // underside of the exposed ceiling joists
});

export const DESK = Object.freeze({ position: Object.freeze([0, 0, -0.2]), width: 2.4, depth: 0.8, top: 1.0 });
export const WINDOW = Object.freeze({ centre: Object.freeze([0, 1.6, -2.98]), width: 2.2, height: 1.5, sill: 0.85, head: 2.35 });
export const DOOR = Object.freeze({ width: 1.6, height: 2.4 });

/** Key rack: 8 hooks in one row, left to right; hook 3 is the Missing_Key's (§2.2). */
export const HOOK_COUNT = 8;
export const MISSING_HOOK = 3;
export const HOOK_SPACING = 0.125;
export const MISSING_HOOK_POSITION = Object.freeze([-2.05, 1.7, -2.95]);

/** The clock reads 11:59 PM until EXORCISM (Requirement 11.6, 55.4). */
export const CLOCK_TIME = Object.freeze({ hours: 23, minutes: 59 });
export const DATE_TEXT = "31 October";

/** Hero_Object desk positions from design §2.2, for geometry/hero.js. */
export const HERO_SLOTS = Object.freeze({
  telephone: Object.freeze([-0.9, 1.02, -0.15]),
  guestbook: Object.freeze([0, 1.02, -0.2]),
  slip: Object.freeze([0, 1.02, 0.08]),
  secondSlip: Object.freeze([0.28, 1.02, 0.1]),
  carbon: Object.freeze([0, 1.015, 0.08]),
  pen: Object.freeze([0.3, 1.03, 0.02]),
  bell: Object.freeze([0.72, 1.02, -0.05]),
  lens: Object.freeze([-0.48, 1.03, 0.12]),
  lensNote: Object.freeze([-0.6, 1.02, 0.18]),
  annotatedSlip: Object.freeze([-0.2, 1.02, 0.2]),
});

/**
 * Where each room object stands. Design §2.2 positions, except where noted:
 * the key rack's board is centred on its hooks (hook 3 stays at the §2.2 point),
 * and the lantern stands on a 55 cm stool 10 cm left of the §2.2 point so it
 * shows above the desk from the OPENING anchor (Requirement 11.6).
 */
export const PLACEMENT = Object.freeze({
  desk: DESK.position,
  chair: Object.freeze([0, 0, -1.05]),
  chairTurn: 0.32, // radians: pushed back and turned away, abandoned
  keyRack: Object.freeze([MISSING_HOOK_POSITION[0] + (HOOK_COUNT / 2 - 0.5 - MISSING_HOOK) * HOOK_SPACING, 1.71, -3]),
  notes: Object.freeze([-2.84, 1.7, -3]),
  clock: Object.freeze([1.9, 2.25, -3]),
  calendar: Object.freeze([2.5, 1.66, -3]),
  mirror: Object.freeze([3.5, 1.6, -0.6]),
  oilLamp: Object.freeze([0.45, 2.3, -0.7]),
  lantern: Object.freeze([-1.95, 0, -2.6]),
  entrance: Object.freeze([0, 0, 3]),
});

const POSTS = Object.freeze([
  { name: "NW", x: -3.4, z: -2.9, arms: [[1, 0], [0, 1]] },
  { name: "NE", x: 3.4, z: -2.9, arms: [[-1, 0], [0, 1]] },
  { name: "SW", x: -3.4, z: 2.9, arms: [[1, 0], [0, -1]] },
  { name: "SE", x: 3.4, z: 2.9, arms: [[-1, 0], [0, -1]] },
  { name: "W", x: -3.4, z: -1.0, arms: [[0, 1], [0, -1]] },
  { name: "E", x: 3.4, z: 0.6, arms: [[0, 1], [0, -1]] },
]);
const JOISTS_Z = Object.freeze([-2.5, -1.9, -1.3, -0.7, -0.1, 0.5, 1.1, 1.7, 2.3]);

/** Geometry detail per Graphics_Preset; every preset builds the same objects. */
const LOD = Object.freeze({
  LOW: { bevel: 1, curve: 6, lathe: 14, tube: 6, label: 256 },
  BALANCED: { bevel: 2, curve: 10, lathe: 22, tube: 8, label: 512 },
  HIGH: { bevel: 3, curve: 14, lathe: 30, tube: 10, label: 512 },
});

/** Objects that must carry a contact-shadow decal (Requirement 60.7). */
export const GROUNDED_OBJECTS = Object.freeze([
  "desk", "chair", "lanternStool", "lantern", "keyRack", "notes", "clock", "calendar", "mirror", "oilLamp", "posts",
]);

// ---------------------------------------------------------------------------
// Drawing for printed faces (clock dial, date card, notes). With a 2D canvas the
// text uses the browser's serif font; without one (Node tests, workers without
// OffscreenCanvas) a small dot font draws the same layout into the pixels.

const FONT = {
  "0": "01110100011001110101110011000101110", "1": "00100011000010000100001000010001110",
  "2": "01110100010000100010001000100011111", "3": "11110000010000101110000010000111110",
  "4": "00010001100101010010111110001000010", "5": "11111100001111000001000011000101110",
  "6": "00110010001000011110100011000101110", "7": "11111000010001000100010000100001000",
  "8": "01110100011000101110100011000101110", "9": "01110100011000101111000010001001100",
  O: "01110100011000110001100011000101110", C: "01110100011000010000100001000101110",
  T: "11111001000010000100001000010000100", B: "11110100011000111110100011000111110",
  E: "11111100001000011110100001000011111", R: "11110100011000111110101001001010001",
  "?": "01110100010000100010001000000000100", " ": "00000000000000000000000000000000000",
};

function canvas2d(width, height, createCanvas) {
  try {
    let canvas = null;
    if (createCanvas) canvas = createCanvas(width, height);
    else if (typeof document !== "undefined" && document.createElement) canvas = document.createElement("canvas");
    else if (typeof OffscreenCanvas !== "undefined") canvas = new OffscreenCanvas(width, height);
    if (!canvas) return null;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext?.("2d");
    if (!ctx || typeof ctx.fillText !== "function" || typeof ctx.putImageData !== "function") return null;
    return { canvas, ctx };
  } catch {
    return null;
  }
}

const rgba = ([r, g, b, a = 1]) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

/** Painter over a canvas (y down, pixels). */
function canvasPainter(THREE, c2, base) {
  const { canvas, ctx } = c2;
  const image = ctx.createImageData(canvas.width, canvas.height);
  image.data.set(base);
  ctx.putImageData(image, 0, 0);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  return {
    canText: true,
    line(points, width, color) {
      ctx.strokeStyle = rgba(color);
      ctx.lineWidth = width;
      ctx.beginPath();
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    },
    circle(x, y, r, width, color) {
      ctx.strokeStyle = rgba(color);
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.stroke();
    },
    disc(x, y, r, color) {
      ctx.fillStyle = rgba(color);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
    },
    rect(x, y, w, h, color) {
      ctx.fillStyle = rgba(color);
      ctx.fillRect(x, y, w, h);
    },
    text(str, x, y, size, color, { weight = "bold", family = 'Georgia, "Times New Roman", serif', spacing = 0 } = {}) {
      ctx.fillStyle = rgba(color);
      ctx.font = `${weight} ${Math.round(size)}px ${family}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (!spacing) return ctx.fillText(str, x, y);
      const widths = [...str].map((ch) => ctx.measureText(ch).width + spacing);
      let cx = x - (widths.reduce((a, b) => a + b, 0) - spacing) / 2;
      [...str].forEach((ch, i) => {
        ctx.fillText(ch, cx + (widths[i] - spacing) / 2, y);
        cx += widths[i];
      });
    },
    texture() {
      const t = new THREE.CanvasTexture(canvas);
      t.flipY = true;
      return t;
    },
  };
}

/** Painter over raw RGBA pixels (row 0 = top), with soft-edged coverage. */
function pixelPainter(THREE, w, h, base) {
  const px = new Uint8ClampedArray(base);
  const cover = new Float32Array(w * h);
  const begin = () => cover.fill(0);
  const mark = (x, y, c) => {
    if (x < 0 || y < 0 || x >= w || y >= h || c <= 0) return;
    const i = y * w + x;
    if (c > cover[i]) cover[i] = c > 1 ? 1 : c;
  };
  const stamp = (cx, cy, r) => {
    const x0 = Math.floor(cx - r - 1);
    const y0 = Math.floor(cy - r - 1);
    for (let y = y0; y <= cy + r + 1; y++) {
      for (let x = x0; x <= cx + r + 1; x++) mark(x, y, r + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
    }
  };
  const commit = ([r, g, b, a = 1]) => {
    for (let i = 0; i < cover.length; i++) {
      const k = cover[i] * a;
      if (k <= 0) continue;
      const o = i * 4;
      px[o] += (r - px[o]) * k;
      px[o + 1] += (g - px[o + 1]) * k;
      px[o + 2] += (b - px[o + 2]) * k;
    }
  };
  const segment = (ax, ay, bx, by, r) => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.5));
    for (let s = 0; s <= n; s++) stamp(ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n, r);
  };
  return {
    canText: false,
    line(points, width, color) {
      begin();
      for (let i = 1; i < points.length; i++) segment(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1], width / 2);
      commit(color);
    },
    circle(x, y, r, width, color) {
      begin();
      for (let yy = Math.floor(y - r - width); yy <= y + r + width; yy++) {
        for (let xx = Math.floor(x - r - width); xx <= x + r + width; xx++) {
          mark(xx, yy, width / 2 + 0.5 - Math.abs(Math.hypot(xx + 0.5 - x, yy + 0.5 - y) - r));
        }
      }
      commit(color);
    },
    disc(x, y, r, color) {
      begin();
      stamp(x, y, r);
      commit(color);
    },
    rect(x, y, rw, rh, color) {
      begin();
      for (let yy = Math.floor(y); yy < y + rh; yy++) for (let xx = Math.floor(x); xx < x + rw; xx++) mark(xx, yy, 1);
      commit(color);
    },
    text(str, x, y, size, color, { spacing = 0 } = {}) {
      begin();
      const cell = size / 7;
      const chars = [...String(str).toUpperCase()];
      const advance = cell * 6 + spacing;
      let left = x - (chars.length * advance - cell - spacing) / 2;
      for (const ch of chars) {
        const glyph = FONT[ch] ?? FONT["?"];
        for (let i = 0; i < 35; i++) {
          if (glyph[i] === "1") stamp(left + ((i % 5) + 0.5) * cell, y - 3.5 * cell + (Math.floor(i / 5) + 0.5) * cell, cell * 0.62);
        }
        left += advance;
      }
      commit(color);
    },
    texture() {
      const flipped = new Uint8ClampedArray(px.length);
      const row = w * 4;
      for (let y = 0; y < h; y++) flipped.set(px.subarray(y * row, (y + 1) * row), (h - 1 - y) * row);
      return new THREE.DataTexture(flipped, w, h, THREE.RGBAFormat);
    },
  };
}

// ---------------------------------------------------------------------------
// Kit: geometry helpers, UVs in metres, merging per material, room-owned
// materials and textures.

function createKit(THREE, materials, lod, { rng, createCanvas, anisotropy }) {
  const variants = new Map();
  const ownedTextures = new Set();
  const jit = (a) => (rng() * 2 - 1) * a;

  function variant(key, base, edit) {
    if (variants.has(key)) return variants.get(key);
    const m = materials.get(base).clone();
    m.name = `bt:${base}:${key}`;
    m.userData = { ...m.userData, variant: key, variantOf: base, roomOwned: true };
    edit?.(m);
    m.needsUpdate = true;
    variants.set(key, m);
    return m;
  }
  const mat = (key) => variants.get(key) ?? materials.get(key);
  const baseOf = (key) => variants.get(key)?.userData.variantOf ?? key;

  const _e = new THREE.Euler();
  const _q = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();
  /** Matrix from position, Euler rotation (radians) and scale. */
  function mtx(p = [0, 0, 0], r = [0, 0, 0], s = 1, order = "XYZ") {
    _e.set(r[0], r[1], r[2], order);
    _q.setFromEuler(_e);
    const sc = Array.isArray(s) ? s : [s, s, s];
    return new THREE.Matrix4().compose(_p.set(p[0], p[1], p[2]), _q, _s.set(sc[0], sc[1], sc[2]));
  }

  /** A box with rounded edges and corners (radius r), RoundedBoxGeometry-style. */
  function roundedBox(w, h, d, r = 0.01, seg = lod.bevel) {
    const radius = Math.max(0, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
    if (radius <= 0 || seg < 1) return new THREE.BoxGeometry(w, h, d);
    const n = seg * 2 + 1;
    const g = new THREE.BoxGeometry(1, 1, 1, n, n, n);
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const half = 0.5 / n;
    const bx = w / 2 - radius;
    const by = h / 2 - radius;
    const bz = d / 2 - radius;
    const v = new THREE.Vector3();
    const snap = (c) => (Math.abs(c) < 1e-6 ? 0 : c);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      v.set(snap(x - Math.sign(x) * half), snap(y - Math.sign(y) * half), snap(z - Math.sign(z) * half)).normalize();
      pos.setXYZ(i, Math.sign(x) * bx + v.x * radius, Math.sign(y) * by + v.y * radius, Math.sign(z) * bz + v.z * radius);
      nor.setXYZ(i, v.x, v.y, v.z);
    }
    return g;
  }

  /** Box-projected UVs in metres; U follows the grain axis where it lies in the face. */
  function boxUv(g, grain = "x") {
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const uv = new Float32Array(pos.count * 2);
    const gi = grain === "x" ? 0 : grain === "y" ? 1 : 2;
    const p = [0, 0, 0];
    for (let i = 0; i < pos.count; i++) {
      const ax = Math.abs(nor.getX(i));
      const ay = Math.abs(nor.getY(i));
      const az = Math.abs(nor.getZ(i));
      const a = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
      const b = (a + 1) % 3;
      const c = (a + 2) % 3;
      p[0] = pos.getX(i);
      p[1] = pos.getY(i);
      p[2] = pos.getZ(i);
      let u = b;
      let w = c;
      if (gi === c) [u, w] = [c, b];
      else if (gi === a && a === 1) [u, w] = [0, 2];
      uv[i * 2] = p[u];
      uv[i * 2 + 1] = p[w];
    }
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    return g;
  }

  /** Lathe UVs (0..1) to metres; alongAxis puts U along the axis (turned wood). */
  function latheUv(g, circumference, length, alongAxis = false) {
    const uv = g.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i) * circumference;
      const v = uv.getY(i) * length;
      if (alongAxis) uv.setXY(i, v, u);
      else uv.setXY(i, u, v);
    }
    return g;
  }

  function lathe(points, segments = lod.lathe) {
    return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0005), y)), segments);
  }

  /** A smooth lathe profile through control points [r, y] (Catmull-Rom). */
  function smoothProfile(points, samples) {
    const curve = new THREE.SplineCurve(points.map(([r, y]) => new THREE.Vector2(r, y)));
    return curve.getPoints(samples).map((p) => [p.x, p.y]);
  }

  /** Extruded moulding: profile [x = protrusion, y = height], run along local Z, centred. */
  function moulding(profile, length) {
    const s = new THREE.Shape();
    profile.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth: length, bevelEnabled: false, curveSegments: lod.curve });
    g.translate(0, 0, -length / 2);
    return boxUv(g, "z");
  }

  function extrude(shape, depth, bevel = 0, bevelSegments = lod.bevel) {
    return new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments,
      curveSegments: lod.curve,
    });
  }

  function rectShape(w, h, cx = 0, cy = 0) {
    const s = new THREE.Shape();
    s.moveTo(cx - w / 2, cy - h / 2);
    s.lineTo(cx + w / 2, cy - h / 2);
    s.lineTo(cx + w / 2, cy + h / 2);
    s.lineTo(cx - w / 2, cy + h / 2);
    s.lineTo(cx - w / 2, cy - h / 2);
    return s;
  }

  function polyShape(points) {
    const s = new THREE.Shape();
    points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    return s;
  }

  /** Carved crest / pediment: an arched top with a central lobe and pierced holes. */
  function crestShape(w, h, holes = true) {
    const hw = w / 2;
    const s = new THREE.Shape();
    s.moveTo(-hw, 0);
    s.lineTo(hw, 0);
    s.lineTo(hw, h * 0.28);
    s.quadraticCurveTo(hw * 0.62, h * 0.3, hw * 0.42, h * 0.56);
    s.quadraticCurveTo(hw * 0.22, h * 0.82, hw * 0.08, h * 0.86);
    s.quadraticCurveTo(hw * 0.03, h, 0, h);
    s.quadraticCurveTo(-hw * 0.03, h, -hw * 0.08, h * 0.86);
    s.quadraticCurveTo(-hw * 0.22, h * 0.82, -hw * 0.42, h * 0.56);
    s.quadraticCurveTo(-hw * 0.62, h * 0.3, -hw, h * 0.28);
    s.lineTo(-hw, 0);
    if (holes) {
      for (const [x, y, rx, ry] of [[-0.36, 0.34, 0.07, 0.11], [0.36, 0.34, 0.07, 0.11], [0, 0.5, 0.045, 0.16]]) {
        const p = new THREE.Path();
        p.absellipse(x * hw, y * h, rx * hw, ry * h, 0, TAU, false, 0);
        s.holes.push(p);
      }
    }
    return s;
  }

  /** Merge geometries with the same attributes (position, normal, uv[, uv1]) into one indexed geometry. */
  function merge(list) {
    const names = Object.keys(list[0].attributes).filter((n) => ["position", "normal", "uv", "uv1"].includes(n));
    for (const g of list) {
      for (const n of names) if (!g.getAttribute(n)) throw new Error(`room: merge needs attribute ${n} on every part`);
    }
    if (list.length === 1 && list[0].index) return list[0];
    let vCount = 0;
    let iCount = 0;
    for (const g of list) {
      vCount += g.getAttribute("position").count;
      iCount += g.index ? g.index.count : g.getAttribute("position").count;
    }
    const out = new THREE.BufferGeometry();
    const arrays = Object.fromEntries(names.map((n) => [n, new Float32Array(vCount * list[0].getAttribute(n).itemSize)]));
    const index = vCount > 65535 ? new Uint32Array(iCount) : new Uint16Array(iCount);
    let vo = 0;
    let io = 0;
    for (const g of list) {
      const count = g.getAttribute("position").count;
      for (const n of names) {
        const a = g.getAttribute(n);
        const dst = arrays[n];
        const size = a.itemSize;
        for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) dst[(vo + i) * size + k] = a.getComponent(i, k);
      }
      if (g.index) for (let k = 0; k < g.index.count; k++) index[io++] = g.index.getX(k) + vo;
      else for (let k = 0; k < count; k++) index[io++] = k + vo;
      vo += count;
      g.dispose();
    }
    for (const n of names) out.setAttribute(n, new THREE.BufferAttribute(arrays[n], list[0].getAttribute(n).itemSize));
    out.setIndex(new THREE.BufferAttribute(index, 1));
    out.computeBoundingBox();
    out.computeBoundingSphere();
    return out;
  }

  /**
   * Collects parts per material and merges them into one mesh per material.
   * add(key, geometry, transform?, { grain, uv }) where uv is "box" (metres,
   * projected), "keep" (the geometry's UVs are already in metres) or "raw"
   * (0..1 UVs for one-face maps such as labels; not scaled).
   */
  function parts() {
    const lists = new Map();
    return {
      add(key, geometry, transform = null, { grain = "x", uv = "box" } = {}) {
        if (uv === "box") boxUv(geometry, grain);
        if (uv !== "raw") scaleUv(geometry, materials.repeatFor(baseOf(key), 1, 1));
        if (transform) geometry.applyMatrix4(transform);
        if (!lists.has(key)) lists.set(key, []);
        lists.get(key).push(geometry);
        return geometry;
      },
      /** The merged geometry of one material's parts, without making a mesh. */
      take(key) {
        const list = lists.get(key);
        lists.delete(key);
        return merge(list);
      },
      /** Meshes are added to `group`; returns { key: mesh }. */
      build(group, name, { cast = true, receive = true } = {}) {
        const meshes = {};
        for (const [key, list] of lists) {
          const mesh = new THREE.Mesh(merge(list), mat(key));
          mesh.name = `${name}:${key}`;
          mesh.castShadow = cast && !mat(key).transparent;
          mesh.receiveShadow = receive;
          group.add(mesh);
          meshes[key] = mesh;
        }
        lists.clear();
        return meshes;
      },
    };
  }

  /** Floor (or shelf) contact-shadow decal: blobs [{ x, z, w, d, rot }] at height y. */
  function floorShadow(group, name, blobs, y = 0) {
    const list = blobs.map((b) => {
      const g = new THREE.PlaneGeometry(b.w, b.d);
      g.rotateX(-Math.PI / 2);
      if (b.rot) g.rotateY(b.rot);
      g.translate(b.x, y + 0.002, b.z);
      return g;
    });
    return decalMesh(group, name, merge(list), "contactShadow");
  }

  /** Wall ambient-occlusion decal behind a wall-mounted object (local +Z out of the wall). */
  function wallShadow(group, name, w, h, x = 0, y = 0, z = 0.002) {
    const g = new THREE.PlaneGeometry(w, h);
    g.translate(x, y, z);
    return decalMesh(group, name, g, "contactShadowSoft");
  }

  function decalMesh(group, name, geometry, key) {
    const mesh = new THREE.Mesh(geometry, mat(key));
    mesh.name = `${name}:contactShadow`;
    mesh.userData.decal = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 1;
    group.add(mesh);
    return mesh;
  }

  function finishTexture(t, name, { srgb = true, repeat = false } = {}) {
    t.name = `bt:room:${name}`;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = anisotropy;
    t.needsUpdate = true;
    ownedTextures.add(t);
    return t;
  }

  /** A printed paper face: aged paper pixels from texture-gen, then draw(painter, w, h). */
  function labelTexture(name, w, h, seed, draw) {
    const base = generateTextureData("paper", { width: w, height: h, seed }).color;
    const c2 = canvas2d(w, h, createCanvas);
    const painter = c2 ? canvasPainter(THREE, c2, base) : pixelPainter(THREE, w, h, base);
    draw(painter, w, h);
    return finishTexture(painter.texture(), name);
  }

  /** A texture from RGBA bytes laid out with row 0 at v = 0. */
  function dataTexture(name, bytes, w, h, options) {
    return finishTexture(new THREE.DataTexture(bytes, w, h, THREE.RGBAFormat), name, options);
  }

  return {
    THREE, materials, lod, rng, jit, variant, mat, baseOf, mtx, roundedBox, boxUv, latheUv, lathe, smoothProfile,
    moulding, extrude, rectShape, polyShape, crestShape, merge, parts, floorShadow, wallShadow,
    labelTexture, dataTexture, variants, ownedTextures,
  };
}

// ---------------------------------------------------------------------------
// Room-owned pixel maps (row 0 = v 0): night sky, rain on glass, the moon's
// glint on the backwater and the lantern's carved openings.

const SKY_SIZE = [256, 128];
const SKY_PLANE = { z: -60, width: 140, height: 50, centreY: 8 };
const MOON = [-4, 5]; // x, y on the sky plane: upper left of the window view

function skyPixels(seed) {
  const [w, h] = SKY_SIZE;
  const clouds = fbm(w, h, 6, 3, 5, 0.55, seed);
  const streaks = fbm(w, h, 3, 12, 3, 0.5, seed + 7);
  const out = new Uint8ClampedArray(w * h * 4);
  const mu = (MOON[0] + SKY_PLANE.width / 2) / SKY_PLANE.width;
  const mv = (MOON[1] - (SKY_PLANE.centreY - SKY_PLANE.height / 2)) / SKY_PLANE.height;
  const horizon = (-0.8 - (SKY_PLANE.centreY - SKY_PLANE.height / 2)) / SKY_PLANE.height;
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const up = Math.min(1, Math.max(0, (v - horizon) / (1 - horizon)));
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const i = y * w + x;
      const cloud = Math.max(0, clouds[i] - 0.35) * 1.4;
      const du = (u - mu) * (SKY_PLANE.width / SKY_PLANE.height);
      const dv = v - mv;
      const d2 = du * du + dv * dv;
      const glow = 0.9 * Math.exp(-d2 / 0.0016) + 0.35 * Math.exp(-d2 / 0.02) + 0.12 * Math.exp(-d2 / 0.12);
      const lit = glow * (0.55 + 0.45 * cloud);
      const rain = (streaks[i] - 0.5) * 6;
      const o = i * 4;
      out[o] = 30 - 22 * up + 22 * cloud + 120 * lit + rain;
      out[o + 1] = 40 - 28 * up + 25 * cloud + 132 * lit + rain;
      out[o + 2] = 54 - 34 * up + 30 * cloud + 150 * lit + rain;
      out[o + 3] = 255;
    }
  }
  return { bytes: out, w, h };
}

/** Rain on glass: beads and running streaks. Returns alpha (G) bytes and a normal map. */
function rainPixels(rng, w = 128, h = 256) {
  const height = new Float32Array(w * h);
  const dot = (cx, cy, r, val) => {
    for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) {
      for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (d > r + 0.5) continue;
        const k = val * Math.min(1, r + 0.5 - d) * (1 - 0.45 * (d / (r + 0.5)) ** 2);
        const i = (((y % h) + h) % h) * w + (((x % w) + w) % w);
        if (k > height[i]) height[i] = k;
      }
    }
  };
  for (let i = 0; i < (w * h) / 130; i++) dot(rng() * w, rng() * h, 0.4 + rng() * 1.2, 0.35 + rng() * 0.5);
  for (let k = 0; k < w / 5; k++) {
    let x = rng() * w;
    const y0 = rng() * h;
    const len = h * (0.12 + rng() * 0.45);
    dot(x, y0, 1.4 + rng() * 1.2, 1);
    for (let t = 1; t < len; t += 0.6) {
      x += (rng() - 0.5) * 0.4;
      dot(x, y0 + t, 0.55 + 0.35 * (1 - t / len), 0.5 * (1 - (0.6 * t) / len));
    }
  }
  const alpha = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const a = 255 * (0.32 + 0.68 * Math.min(1, height[i]));
    alpha[i * 4] = alpha[i * 4 + 1] = alpha[i * 4 + 2] = a;
    alpha[i * 4 + 3] = 255;
  }
  return { alpha, normal: heightToNormal(height, w, h, 2.5, 2.5, true), w, h };
}

/** The moon's broken reflection on the backwater (emissive, u across X, v along depth). */
function glintPixels(seed, w = 128, h = 128) {
  const ripples = fbm(w, h, 4, 24, 3, 0.5, seed);
  const out = new Uint8ClampedArray(w * h * 4);
  const mu = (MOON[0] + 40) / 80; // water plane is 80 m wide, centred on x = 0
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h; // 0 = near bank, 1 = far bank
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const i = y * w + x;
      const spread = 0.012 + 0.03 * v;
      const column = Math.exp(-(((u - mu) / spread) ** 2));
      const sparkle = Math.max(0, ripples[i] - 0.58) * 3.2;
      const k = Math.min(1, column * sparkle * (0.4 + 0.6 * v) + 0.03 * sparkle);
      const o = i * 4;
      out[o] = 150 * k;
      out[o + 1] = 166 * k;
      out[o + 2] = 190 * k;
      out[o + 3] = 255;
    }
  }
  return { bytes: out, w, h };
}

/** Carved openings of the gourd lantern in lathe UV space (u around, v up). */
function carvingPixels(circumference, length, w = 256, h = 128) {
  const out = new Uint8ClampedArray(w * h * 4);
  const ellipse = (s, t, cs, ct, rs, rt, rot) => {
    const c = Math.cos(rot);
    const n = Math.sin(rot);
    const a = ((s - cs) * c + (t - ct) * n) / rs;
    const b = (-(s - cs) * n + (t - ct) * c) / rt;
    return 1 - Math.hypot(a, b);
  };
  const soft = (d, edge) => Math.min(1, Math.max(0, d / edge));
  for (let y = 0; y < h; y++) {
    const t = ((y + 0.5) / h) * length;
    for (let x = 0; x < w; x++) {
      const s = ((x + 0.5) / w - 0.5) * circumference;
      let k = 0.05; // lamplight through the thin dried skin
      // two narrow almond eyes, inner corners low
      k = Math.max(k, soft(ellipse(s, t, -0.033, 0.142, 0.019, 0.0062, -0.48), 0.3));
      k = Math.max(k, soft(ellipse(s, t, 0.033, 0.144, 0.018, 0.0058, 0.44), 0.3));
      // a short, slightly crooked slit of a mouth
      const ms = s - 0.004;
      const mt = t - (0.096 + 0.12 * ms);
      if (Math.abs(ms) < 0.03) k = Math.max(k, soft(1 - Math.abs(mt + 6 * ms * ms) / 0.0028, 0.4) * soft((0.03 - Math.abs(ms)) / 0.006, 1));
      // a ring of small pierced holes under the lid, all the way round
      const around = ((x + 0.5) / w) * 14;
      const ds = (around - Math.round(around)) * (circumference / 14);
      k = Math.max(k, soft(1 - Math.hypot(ds, t - 0.19) / 0.0055, 0.3));
      // the lid's cut line glows faintly
      k = Math.max(k, 0.35 * soft(1 - Math.abs(t - (length - 0.004)) / 0.003, 0.5));
      const o = (y * w + x) * 4;
      out[o] = 255 * k;
      out[o + 1] = 168 * k;
      out[o + 2] = 74 * k;
      out[o + 3] = 255;
    }
  }
  return { bytes: out, w, h };
}

// ---------------------------------------------------------------------------
// Material variants (clones of library materials; maps kept)

function defineVariants(kit, { sky, rain, glint, carving, clockFace, calendar, notes }) {
  const { THREE, variant } = kit;
  variant("woodSmoked", "wood", (m) => m.color.setRGB(0.62, 0.55, 0.5));
  variant("woodClean", "wood", (m) => m.color.setRGB(0.72, 0.62, 0.56));
  variant("dadoOxide", "plaster", (m) => {
    m.color.setRGB(0.62, 0.25, 0.18);
    m.roughness = 0.72;
  });
  variant("stoneBase", "plaster", (m) => {
    m.color.setRGB(0.42, 0.4, 0.38);
    m.normalScale.set(1.6, 1.6);
  });
  variant("rainGlass", "glass", (m) => {
    rain.alpha.channel = 1;
    rain.normal.channel = 1;
    m.alphaMap = rain.alpha;
    m.normalMap = rain.normal;
    m.normalScale.set(1.2, 1.2);
    m.opacity = 0.55;
  });
  variant("flame", "paper", (m) => {
    m.color.setRGB(0, 0, 0);
    m.emissive.setRGB(1, 0.72, 0.38);
    m.emissiveIntensity = 3.2;
    m.transparent = true;
    m.opacity = 0.92;
    m.depthWrite = false;
    m.blending = THREE.AdditiveBlending;
    m.toneMapped = false;
  });
  variant("lanternSkin", "paper", (m) => {
    m.color.setRGB(0.66, 0.43, 0.2);
    carving.channel = 1;
    m.emissive.setRGB(1, 1, 1);
    m.emissiveMap = carving;
    m.emissiveIntensity = 1.6;
  });
  variant("stem", "wood", (m) => m.color.setRGB(0.55, 0.5, 0.34));
  for (const [key, map, text] of [["clockFace", clockFace, "XII · 11:59"], ["calendarCard", calendar, DATE_TEXT], ["notePaper", notes, ""]]) {
    variant(key, "paper", (m) => {
      m.map = map;
      m.userData.labelText = text;
    });
  }
  variant("sky", "plaster", (m) => {
    m.map = sky;
    m.color.setRGB(0, 0, 0);
    m.emissive.setRGB(1, 1, 1);
    m.emissiveMap = sky;
    m.emissiveIntensity = 1.9;
    m.fog = false;
  });
  // Outdoor layers ignore the room's lights (the lamp shines through the glass):
  // no diffuse colour, no specular, only their own faint emission.
  const unlit = (m, r, g, b) => {
    m.color.setRGB(0, 0, 0);
    m.emissive.setRGB(r, g, b);
    m.clearcoat = 0;
    if ("specularIntensity" in m) m.specularIntensity = 0;
  };
  variant("silhouetteNear", "lacquer", (m) => unlit(m, 0.0012, 0.0015, 0.002));
  variant("silhouetteFar", "lacquer", (m) => unlit(m, 0.008, 0.011, 0.016));
  variant("groundNight", "lacquer", (m) => unlit(m, 0.002, 0.0026, 0.0024));
  variant("water", "lacquer", (m) => {
    unlit(m, 1, 1, 1);
    glint.channel = 1;
    m.emissiveMap = glint;
    m.emissiveIntensity = 1.6;
  });
  variant("tagWood", "wood", (m) => m.color.setRGB(1.9, 1.55, 1.15)); // pale honey-teak key tags
  variant("contactShadowSoft", "contactShadow", (m) => {
    m.opacity = 0.42;
  });
}

// ---------------------------------------------------------------------------
// Room shell: floor, walls and dado, ceiling, beams, joists, posts, skirting.

/** Shape-based wall in its own plane, placed by rotation about Y and an offset. */
function wallPiece(kit, P, key, points, rotY, offset) {
  const g = kit.boxUv(new kit.THREE.ShapeGeometry(kit.polyShape(points)), "x");
  // Offset each wall's UVs (metres) so the plaster stains do not repeat corner to corner.
  const uv = g.getAttribute("uv");
  const du = kit.rng() * 2;
  const dv = kit.rng() * 2;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + du, uv.getY(i) + dv);
  P.add(key, g, kit.mtx(offset, [0, rotY, 0]), { uv: "keep" });
}

function buildShell(kit, objects) {
  const { THREE, mtx, roundedBox, jit } = kit;
  const shell = new THREE.Group();
  shell.name = "roomShell";

  // Floor: one 7 x 6 m slab of aged red-oxide / terracotta tiles.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.width, ROOM.depth).rotateX(-Math.PI / 2), kit.mat("floor"));
  scaleUv(floor.geometry, kit.materials.repeatFor("floor", ROOM.width, ROOM.depth));
  floor.name = "floor";
  floor.receiveShadow = true;
  shell.add(floor);
  objects.floor = floor;

  // Walls: lime plaster above a red-oxide dado (0 .. 0.85 m); openings for the
  // window (north) and the entrance (south).
  const W = kit.parts();
  const D = WINDOW.sill;
  const H = ROOM.height;
  const north = [[-3.5, D], [-1.1, D], [-1.1, WINDOW.head], [1.1, WINDOW.head], [1.1, D], [3.5, D], [3.5, H], [-3.5, H]];
  const south = [[-3.5, D], [-0.8, D], [-0.8, DOOR.height], [0.8, DOOR.height], [0.8, D], [3.5, D], [3.5, H], [-3.5, H]];
  const side = [[-3, D], [3, D], [3, H], [-3, H]];
  wallPiece(kit, W, "plaster", north, 0, [0, 0, -3]);
  wallPiece(kit, W, "plaster", south, Math.PI, [0, 0, 3]);
  wallPiece(kit, W, "plaster", side, -Math.PI / 2, [3.5, 0, 0]);
  wallPiece(kit, W, "plaster", side, Math.PI / 2, [-3.5, 0, 0]);
  const dado = (x0, x1) => [[x0, 0], [x1, 0], [x1, D], [x0, D]];
  wallPiece(kit, W, "dadoOxide", dado(-3.5, 3.5), 0, [0, 0, -2.997]);
  wallPiece(kit, W, "dadoOxide", dado(-3.5, -0.8), Math.PI, [0, 0, 2.997]);
  wallPiece(kit, W, "dadoOxide", dado(0.8, 3.5), Math.PI, [0, 0, 2.997]);
  wallPiece(kit, W, "dadoOxide", dado(-3, 3), -Math.PI / 2, [3.497, 0, 0]);
  wallPiece(kit, W, "dadoOxide", dado(-3, 3), Math.PI / 2, [-3.497, 0, 0]);
  // Deep reveals (0.3 m walls): window jambs and head, door jambs and head.
  const T = ROOM.wallThickness;
  const reveal = (w, h, p, r) => W.add("plaster", new THREE.PlaneGeometry(w, h), mtx(p, r));
  reveal(T, WINDOW.height, [-1.1, 1.6, -3 - T / 2], [0, Math.PI / 2, 0]);
  reveal(T, WINDOW.height, [1.1, 1.6, -3 - T / 2], [0, -Math.PI / 2, 0]);
  reveal(2.2, T, [0, WINDOW.head, -3 - T / 2], [Math.PI / 2, 0, 0]);
  reveal(T, DOOR.height, [-0.8, DOOR.height / 2, 3 + T / 2], [0, Math.PI / 2, 0]);
  reveal(T, DOOR.height, [0.8, DOOR.height / 2, 3 + T / 2], [0, -Math.PI / 2, 0]);
  reveal(1.6, T, [0, DOOR.height, 3 + T / 2], [Math.PI / 2, 0, 0]);
  const wallMeshes = W.build(shell, "walls", { cast: false });
  objects.walls = wallMeshes.plaster;
  objects.dado = wallMeshes.dadoOxide;

  // Ceiling: 20 cm teak planks running north-south on exposed joists, slightly
  // uneven (a few mm of height and twist per plank), smoke-darkened.
  const C = kit.parts();
  for (let i = 0; i < 35; i++) {
    const x = -3.4 + i * 0.2;
    C.add("woodSmoked", new THREE.BoxGeometry(0.195, 0.02, 5.64), mtx([x + jit(0.002), 3.51 + jit(0.003), 0], [0, 0, jit(0.006)]), { grain: "z" });
  }
  C.add("woodSmoked", new THREE.PlaneGeometry(7, 6), mtx([0, 3.525, 0], [Math.PI / 2, 0, 0]), { grain: "y" });
  const ceiling = C.build(shell, "ceiling", { cast: false });
  objects.ceiling = ceiling.woodSmoked;

  // Wall plates (uttaram) round the top of the walls, joists across X, skirting
  // and the dado rail.
  const A = kit.parts();
  A.add("wood", roundedBox(7, 0.22, 0.18, 0.015), mtx([0, 3.39, -2.91]), { grain: "x" });
  A.add("wood", roundedBox(7, 0.22, 0.18, 0.015), mtx([0, 3.39, 2.91]), { grain: "x" });
  A.add("wood", roundedBox(0.18, 0.22, 5.64, 0.015), mtx([3.41, 3.39, 0]), { grain: "z" });
  A.add("wood", roundedBox(0.18, 0.22, 5.64, 0.015), mtx([-3.41, 3.39, 0]), { grain: "z" });
  const cove = [[0, 0], [0.034, 0], [0.034, -0.007], [0.026, -0.012], [0.014, -0.022], [0.006, -0.028], [0, -0.03]];
  const rail = [[0, -0.028], [0.012, -0.028], [0.016, -0.02], [0.024, -0.012], [0.026, 0], [0.022, 0.014], [0.012, 0.022], [0, 0.026]];
  // Mouldings run along local Z; rotation about Y turns their protrusion (local +X)
  // into the room: north -PI/2, south +PI/2, east PI, west 0.
  // Beam coves, hung under the inner face of each wall plate.
  A.add("wood", kit.moulding(cove, 6.64), mtx([0, 3.28, -2.82], [0, -Math.PI / 2, 0]), { uv: "keep" });
  A.add("wood", kit.moulding(cove, 6.64), mtx([0, 3.28, 2.82], [0, Math.PI / 2, 0]), { uv: "keep" });
  A.add("wood", kit.moulding(cove, 5.64), mtx([3.32, 3.28, 0], [0, Math.PI, 0]), { uv: "keep" });
  A.add("wood", kit.moulding(cove, 5.64), mtx([-3.32, 3.28, 0], [0, 0, 0]), { uv: "keep" });
  for (const z of JOISTS_Z) {
    A.add("wood", roundedBox(6.64, 0.12, 0.09, 0.012), mtx([0, (ROOM.joistBottom + 3.5) / 2, z + jit(0.004)], [jit(0.004), 0, 0]), { grain: "x" });
  }
  // Skirting (14 cm) and the dado rail at 0.85 m on every wall, broken by the door.
  const skirt = (len, p, r, grain) => A.add("wood", roundedBox(len, 0.14, 0.025, 0.006), mtx(p, r), { grain });
  skirt(6.6, [0, 0.07, -2.9875], [0, 0, 0], "x");
  skirt(2.38, [-2.11, 0.07, 2.9875], [0, 0, 0], "x");
  skirt(2.38, [2.11, 0.07, 2.9875], [0, 0, 0], "x");
  skirt(5.6, [3.4875, 0.07, 0], [0, Math.PI / 2, 0], "x");
  skirt(5.6, [-3.4875, 0.07, 0], [0, Math.PI / 2, 0], "x");
  A.add("wood", kit.moulding(rail, 6.6), mtx([0, D, -3], [0, -Math.PI / 2, 0]), { uv: "keep" });
  A.add("wood", kit.moulding(rail, 2.38), mtx([-2.11, D, 3], [0, Math.PI / 2, 0]), { uv: "keep" });
  A.add("wood", kit.moulding(rail, 2.38), mtx([2.11, D, 3], [0, Math.PI / 2, 0]), { uv: "keep" });
  A.add("wood", kit.moulding(rail, 5.6), mtx([3.5, D, 0], [0, Math.PI, 0]), { uv: "keep" });
  A.add("wood", kit.moulding(rail, 5.6), mtx([-3.5, D, 0], [0, 0, 0]), { uv: "keep" });
  const arch = A.build(shell, "architecture", { cast: false });
  objects.architecture = arch.wood;

  // Posts: square teak posts with softened edges and turned collars on granite
  // plinths, a capital block and carved brackets under the wall plates.
  const posts = new THREE.Group();
  posts.name = "posts";
  const Q = kit.parts();
  const bracket = (dir) => {
    const s = new THREE.Shape();
    const k = dir;
    s.moveTo(0, 0);
    s.lineTo(0.13 * k, 0);
    s.quadraticCurveTo(0.2 * k, 0.005, 0.26 * k, 0.06);
    s.quadraticCurveTo(0.3 * k, 0.1, 0.33 * k, 0.085);
    s.quadraticCurveTo(0.37 * k, 0.07, 0.4 * k, 0.12);
    s.lineTo(0.42 * k, 0.18);
    s.lineTo(0, 0.18);
    s.lineTo(0, 0);
    const g = kit.extrude(s, 0.11, 0.006, 1);
    g.translate(0, 0, -0.055);
    return g;
  };
  const postBlobs = [];
  for (const p of POSTS) {
    const tilt = [jit(0.003), 0, jit(0.003)];
    Q.add("stoneBase", roundedBox(0.3, 0.2, 0.3, 0.025), mtx([p.x, 0.1, p.z]), { grain: "x" });
    Q.add("stoneBase", roundedBox(0.25, 0.04, 0.25, 0.012), mtx([p.x, 0.22, p.z]), { grain: "x" });
    Q.add("wood", roundedBox(0.2, 2.76, 0.2, 0.02), mtx([p.x, 1.62, p.z], tilt), { grain: "y" });
    for (const y of [0.42, 0.47, 2.78, 2.83]) Q.add("wood", roundedBox(0.222, 0.035, 0.222, 0.012), mtx([p.x, y, p.z]), { grain: "y" });
    Q.add("wood", roundedBox(0.26, 0.1, 0.26, 0.012), mtx([p.x, 3.05, p.z]), { grain: "x" });
    for (const [ax, az] of p.arms) {
      const g = boxUvFirst(kit, bracket(ax !== 0 ? ax : az), "x");
      const yaw = ax !== 0 ? 0 : -Math.PI / 2;
      Q.add("wood", g, mtx([p.x, 3.1, p.z], [0, yaw, 0]), { uv: "keep" });
    }
    postBlobs.push({ x: p.x, z: p.z, w: 0.6, d: 0.6 });
  }
  Q.build(posts, "posts");
  kit.floorShadow(posts, "posts", postBlobs);
  posts.userData.support = { surface: "floor", axis: "y", side: "min", value: 0 };
  shell.add(posts);
  objects.posts = posts;
  return shell;
}

/** Box UVs computed on the unrotated part, so U follows its own long axis. */
function boxUvFirst(kit, geometry, grain) {
  kit.boxUv(geometry, grain);
  return geometry;
}

// ---------------------------------------------------------------------------
// Window: architrave, sill, heavy frame with mullions, turned bars (azhi),
// louvred transom and rain-streaked glass, set in the 0.3 m reveal.

function buildWindow(kit, objects) {
  const { THREE, mtx, roundedBox, jit } = kit;
  const group = new THREE.Group();
  group.name = "window";
  const P = kit.parts();
  const zIn = -3;
  // Architrave and hood moulding on the room face.
  P.add("wood", roundedBox(0.12, 1.62, 0.03, 0.008), mtx([-1.16, 1.66, zIn + 0.015]), { grain: "y" });
  P.add("wood", roundedBox(0.12, 1.62, 0.03, 0.008), mtx([1.16, 1.66, zIn + 0.015]), { grain: "y" });
  P.add("wood", roundedBox(2.44, 0.12, 0.03, 0.008), mtx([0, 2.41, zIn + 0.015]), { grain: "x" });
  const hood = [[0, 0], [0.05, 0], [0.056, 0.01], [0.048, 0.02], [0.024, 0.028], [0, 0.032]];
  P.add("wood", kit.moulding(hood, 2.56), mtx([0, 2.47, zIn], [0, -Math.PI / 2, 0]), { uv: "keep" });
  // Sill board, worn at the front.
  P.add("wood", roundedBox(2.46, 0.045, 0.36, 0.01), mtx([0, WINDOW.sill - 0.0225, -3.13]), { grain: "x" });
  // Frame (chowkat) members and mullions, mid-reveal.
  const zF = -3.08;
  P.add("wood", roundedBox(0.08, 1.5, 0.12, 0.01), mtx([-1.06, 1.6, zF]), { grain: "y" });
  P.add("wood", roundedBox(0.08, 1.5, 0.12, 0.01), mtx([1.06, 1.6, zF]), { grain: "y" });
  P.add("wood", roundedBox(2.2, 0.08, 0.12, 0.01), mtx([0, 2.31, zF]), { grain: "x" });
  P.add("wood", roundedBox(2.2, 0.06, 0.12, 0.01), mtx([0, 0.88, zF]), { grain: "x" });
  P.add("wood", roundedBox(2.04, 0.06, 0.12, 0.01), mtx([0, 2.06, zF]), { grain: "x" });
  const bayW = (2.04 - 0.14) / 3;
  const bays = [-1, 0, 1].map((k) => k * (bayW + 0.07));
  for (const x of [-(bayW / 2 + 0.035), bayW / 2 + 0.035]) P.add("wood", roundedBox(0.07, 1.42, 0.12, 0.01), mtx([x, 1.6, zF]), { grain: "y" });
  // Louvred transom: five tilted slats per bay.
  for (const x of bays) {
    for (let k = 0; k < 5; k++) {
      P.add("wood", roundedBox(bayW, 0.008, 0.07, 0.003, 1), mtx([x, 2.112 + k * 0.038, zF], [0.72 + jit(0.03), 0, 0]), { grain: "x" });
    }
  }
  // Turned teak bars in front of the glazing, four per bay.
  const barProfile = kit.smoothProfile([[0.013, 0], [0.016, 0.03], [0.012, 0.08], [0.011, 0.5], [0.016, 0.56], [0.011, 0.62], [0.011, 1.04], [0.016, 1.09], [0.013, 1.12]], 24);
  for (const x of bays) {
    for (let k = 0; k < 4; k++) {
      const g = kit.latheUv(kit.lathe(barProfile, Math.max(8, kit.lod.lathe >> 1)), 0.09, 1.12, true);
      P.add("wood", g, mtx([x + (k - 1.5) * 0.127, 0.91, -3.035]), { uv: "keep" });
    }
  }
  // Glazing: muntins and rain-streaked panes, set back towards the outside.
  const zG = -3.2;
  for (const x of bays) {
    for (const y of [0.91 + 1.12 / 3, 0.91 + (2 * 1.12) / 3]) P.add("wood", roundedBox(bayW, 0.022, 0.03, 0.004, 1), mtx([x, y, zG + 0.016]), { grain: "x" });
  }
  const meshes = P.build(group, "window", { cast: true });
  const G = kit.parts();
  for (const x of bays) {
    const g = new THREE.PlaneGeometry(bayW + 0.07, 1.12);
    g.translate(x, 1.47, zG);
    kit.boxUv(g, "x");
    const uv = g.getAttribute("uv");
    const uv1 = new Float32Array(uv.count * 2);
    for (let i = 0; i < uv.count; i++) {
      uv1[i * 2] = uv.getX(i) / 0.7;
      uv1[i * 2 + 1] = uv.getY(i) / 1.1;
    }
    g.setAttribute("uv1", new THREE.BufferAttribute(uv1, 2));
    G.add("rainGlass", g, null, { uv: "keep" });
  }
  const glass = G.build(group, "windowGlass", { cast: false });
  objects.window = group;
  objects.windowFrame = meshes.wood;
  objects.windowGlass = glass.rainGlass;
  return group;
}

// ---------------------------------------------------------------------------
// Outdoors: night ground, the backwater with the moon's broken reflection,
// coconut palms in three depths and a cloudy night sky (userData.outdoor).

function frondShape(THREE, cx, cy, angle, length, droop, width = 0.16) {
  const n = 14;
  const upper = [];
  const lower = [];
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = cx + ca * length * t;
    const y = cy + sa * length * t - droop * length * t * t;
    const dx = ca * length;
    const dy = sa * length - 2 * droop * length * t;
    const inv = 1 / Math.hypot(dx, dy);
    const half = width * length * Math.sin(Math.PI * Math.min(1, t * 1.1)) ** 0.8 * (i % 2 ? 1 : 0.45) + 0.004;
    upper.push([x - dy * inv * half, y + dx * inv * half]);
    lower.push([x + dy * inv * half, y - dx * inv * half]);
  }
  const s = new THREE.Shape();
  [...upper, ...lower.reverse()].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  return s;
}

function palmShapes(THREE, rng, { base, top, bend = 0.8, w0 = 0.34, w1 = 0.2, fronds = 11, frond = 2.4 }) {
  const shapes = [];
  const n = 16;
  const left = [];
  const right = [];
  const mid = [(base[0] + top[0]) / 2 + bend, (base[1] + top[1]) / 2];
  const at = (t) => [
    (1 - t) ** 2 * base[0] + 2 * (1 - t) * t * mid[0] + t * t * top[0],
    (1 - t) ** 2 * base[1] + 2 * (1 - t) * t * mid[1] + t * t * top[1],
  ];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const [x, y] = at(t);
    const [x2, y2] = at(Math.min(1, t + 0.01));
    const [x1, y1] = at(Math.max(0, t - 0.01));
    const inv = 1 / Math.hypot(x2 - x1, y2 - y1);
    const half = (w0 + (w1 - w0) * t) / 2 + (i % 3 === 0 ? 0.012 : 0);
    left.push([x - (y2 - y1) * inv * half, y + (x2 - x1) * inv * half]);
    right.push([x + (y2 - y1) * inv * half, y - (x2 - x1) * inv * half]);
  }
  const trunk = new THREE.Shape();
  [...left, ...right.reverse()].forEach(([x, y], i) => (i ? trunk.lineTo(x, y) : trunk.moveTo(x, y)));
  shapes.push(trunk);
  for (let k = 0; k < fronds; k++) {
    const a = (k / fronds) * TAU + (rng() - 0.5) * 0.4;
    const up = Math.sin(a);
    const droop = 0.35 + 0.45 * (up > 0 ? up : 0.2) + rng() * 0.2;
    shapes.push(frondShape(THREE, top[0], top[1], a, frond * (0.8 + rng() * 0.35), droop));
  }
  const crown = new THREE.Shape();
  crown.absellipse(top[0], top[1], 0.32, 0.26, 0, TAU, false, 0);
  shapes.push(crown);
  return shapes;
}

function buildOutdoors(kit, objects) {
  const { THREE, rng } = kit;
  const group = new THREE.Group();
  group.name = "outdoors";
  group.userData.outdoor = true;
  const add = (key, geometry, name) => {
    kit.boxUv(geometry, "x");
    scaleUv(geometry, kit.materials.repeatFor(kit.baseOf(key), 1, 1));
    const mesh = new THREE.Mesh(geometry, kit.mat(key));
    mesh.name = `outdoors:${name}`;
    mesh.userData.outdoor = true;
    group.add(mesh);
    return mesh;
  };
  // Wet garden ground below the raised plinth, then the water.
  add("groundNight", new THREE.PlaneGeometry(30, 11.7).rotateX(-Math.PI / 2).translate(0, -0.6, -9.15), "ground");
  const water = new THREE.PlaneGeometry(80, 30).rotateX(-Math.PI / 2).translate(0, -0.8, -30);
  const wuv = water.getAttribute("uv");
  const uv1 = new Float32Array(wuv.count * 2);
  for (let i = 0; i < wuv.count; i++) {
    uv1[i * 2] = wuv.getX(i);
    uv1[i * 2 + 1] = wuv.getY(i);
  }
  kit.boxUv(water, "x");
  water.setAttribute("uv1", new THREE.BufferAttribute(uv1, 2));
  scaleUv(water, kit.materials.repeatFor("lacquer", 1, 1));
  const waterMesh = new THREE.Mesh(water, kit.mat("water"));
  waterMesh.name = "outdoors:backwater";
  waterMesh.userData.outdoor = true;
  group.add(waterMesh);
  // Near: a frond spray hanging into the top right of the view (z -5.5).
  const near = [];
  for (let k = 0; k < 6; k++) near.push(frondShape(THREE, 2.4, 3.4, -2.0 - k * 0.22 + (rng() - 0.5) * 0.1, 1.9 + rng() * 0.5, 0.25 + rng() * 0.2, 0.13));
  add("silhouetteNear", new THREE.ShapeGeometry(near, 4).translate(0, 0, -5.5), "nearFronds");
  // Middle: a palm leaning far over the water from the left bank, and an upright one.
  const mid = [
    ...palmShapes(THREE, rng, { base: [-8.2, -0.8], top: [-1.6, 2.15], bend: -0.4, fronds: 12, frond: 2.5 }),
  ];
  add("silhouetteNear", new THREE.ShapeGeometry(mid, 4).translate(0, 0, -13), "leaningPalm");
  const mid2 = [
    ...palmShapes(THREE, rng, { base: [6.2, -0.8], top: [4.6, 6.4], bend: 0.5, w0: 0.38, w1: 0.24, fronds: 11, frond: 2.6 }),
  ];
  add("silhouetteNear", new THREE.ShapeGeometry(mid2, 4).translate(0, 0, -18), "palm");
  // Far bank: a treeline with palm crowns over the backwater (z -42).
  const bank = [];
  const line = [[-70, -1.2]];
  for (let x = -70; x <= 70; x += 1.5) line.push([x, 0.9 + 0.6 * Math.sin(x * 0.37) + 0.5 * Math.sin(x * 0.11 + 1) + rng() * 0.5]);
  line.push([70, -1.2]);
  bank.push(kit.polyShape(line));
  for (let k = 0; k < 9; k++) {
    const x = -18 + k * 4.3 + (rng() - 0.5) * 2;
    const h = 3 + rng() * 1.8;
    bank.push(...palmShapes(THREE, rng, { base: [x, 0.5], top: [x + (rng() - 0.5) * 1.5, h], bend: (rng() - 0.5) * 0.6, w0: 0.16, w1: 0.1, fronds: 9, frond: 1.3 }));
  }
  add("silhouetteFar", new THREE.ShapeGeometry(bank, 3).translate(0, 0, -42), "farBank");
  // Sky with the moon's glow behind rain clouds (unlit, fog off).
  const sky = new THREE.PlaneGeometry(SKY_PLANE.width, SKY_PLANE.height);
  sky.translate(0, SKY_PLANE.centreY, SKY_PLANE.z);
  const skyMesh = new THREE.Mesh(sky, kit.mat("sky"));
  skyMesh.name = "outdoors:sky";
  skyMesh.userData.outdoor = true;
  group.add(skyMesh);
  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  objects.outdoors = group;
  return group;
}

// ---------------------------------------------------------------------------
// Framed and raised-panel joinery (desk front and sides, door leaves).

/**
 * A frame of stiles and rails with bevelled raised (fielded) panels, in a local
 * XY plane facing +Z: x in [-w/2, w/2], y in [0, h], frame from z 0 to `depth`.
 */
function panelWall(kit, P, { w, h, cols = 1, rows = 1, stile = 0.08, rail = 0.1, depth = 0.02, bevel = 0.032 }, transform) {
  const { THREE, roundedBox, mtx, jit } = kit;
  const at = (g, p, r = [0, 0, 0]) => g.applyMatrix4(mtx(p, r)).applyMatrix4(transform);
  const xs = Array.from({ length: cols + 1 }, (_, k) => -w / 2 + stile / 2 + (k * (w - stile)) / cols);
  const ys = Array.from({ length: rows + 1 }, (_, k) => rail / 2 + (k * (h - rail)) / rows);
  for (const x of xs) P.add("wood", at(kit.boxUv(roundedBox(stile, h, depth, 0.004), "y"), [x, h / 2, depth / 2]), null, { uv: "keep" });
  for (let c = 0; c < cols; c++) {
    const bay = xs[c + 1] - xs[c] - stile;
    const cx = (xs[c] + xs[c + 1]) / 2;
    for (const y of ys) P.add("wood", at(kit.boxUv(roundedBox(bay, rail, depth * 0.96, 0.004), "x"), [cx, y, depth * 0.48]), null, { uv: "keep" });
    for (let r = 0; r < rows; r++) {
      const oh = ys[r + 1] - ys[r] - rail;
      const cy = (ys[r] + ys[r + 1]) / 2;
      const gap = 0.004;
      const field = kit.rectShape(bay - 2 * (bevel + gap), oh - 2 * (bevel + gap));
      const g = new THREE.ExtrudeGeometry(field, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.01, bevelSize: bevel, bevelSegments: 1, curveSegments: 1 });
      kit.boxUv(g, "y");
      P.add("wood", at(g, [cx + jit(0.0008), cy + jit(0.0008), depth - 0.002 - 0.014 + jit(0.0006)], [0, 0, jit(0.002)]), null, { uv: "keep" });
    }
  }
}

function buildDoor(kit, objects) {
  const { THREE, mtx, roundedBox } = kit;
  const group = new THREE.Group();
  group.name = "door";
  const P = kit.parts();
  // Raised threshold (padi), architrave and two closed panelled leaves.
  P.add("wood", roundedBox(1.84, 0.12, 0.32, 0.012), mtx([0, 0.06, 3.15]), { grain: "x" });
  P.add("wood", roundedBox(0.12, 2.52, 0.035, 0.008), mtx([-0.86, 1.26, 2.9825]), { grain: "y" });
  P.add("wood", roundedBox(0.12, 2.52, 0.035, 0.008), mtx([0.86, 1.26, 2.9825]), { grain: "y" });
  P.add("wood", roundedBox(1.84, 0.14, 0.04, 0.008), mtx([0, 2.47, 2.98]), { grain: "x" });
  for (const side of [-1, 1]) {
    const leaf = mtx([side * 0.4, 0.12, 3.11], [0, Math.PI, 0]);
    P.add("wood", kit.boxUv(roundedBox(0.79, 2.27, 0.04, 0.006), "y").applyMatrix4(mtx([0, 1.135, 0.02])).applyMatrix4(leaf), null, { uv: "keep" });
    panelWall(kit, P, { w: 0.79, h: 2.27, cols: 1, rows: 3, stile: 0.1, rail: 0.11 }, new THREE.Matrix4().multiplyMatrices(leaf, mtx([0, 0, 0.04])));
  }
  P.build(group, "door");
  const B = kit.parts();
  for (const side of [-1, 1]) {
    B.add("brass", new THREE.TorusGeometry(0.04, 0.006, kit.lod.tube, 24), mtx([side * 0.06, 1.12, 3.034]), { grain: "x" });
    B.add("brass", kit.lathe([[0.001, 0], [0.02, 0], [0.022, 0.006], [0.012, 0.012], [0.001, 0.014]], 12), mtx([side * 0.06, 1.165, 3.05], [-Math.PI / 2, 0, 0]), { grain: "x" });
  }
  B.build(group, "doorFittings");
  group.userData.support = { surface: "floor", axis: "y", side: "min", value: 0 };
  objects.door = group;
  return group;
}

// ---------------------------------------------------------------------------
// Reception desk (design §2.2: (0, 0, -0.2), top Y = 1.00, 2.4 x 0.8 m).

function buildDesk(kit, objects) {
  const { THREE, mtx, roundedBox } = kit;
  const group = new THREE.Group();
  group.name = "desk";
  group.position.set(...DESK.position);
  const halfD = DESK.depth / 2;
  // Top slab: 45 mm with rounded edges; the deskTop map spans it once (front edge v = 0).
  const slab = roundedBox(DESK.width, 0.045, DESK.depth, 0.009);
  const pos = slab.getAttribute("position");
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) + DESK.width / 2) / DESK.width;
    uv[i * 2 + 1] = (halfD - pos.getZ(i)) / DESK.depth;
  }
  slab.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  slab.translate(0, DESK.top - 0.0225, 0);
  const top = new THREE.Mesh(slab, kit.mat("deskWood"));
  top.name = "desk:top";
  top.castShadow = true;
  top.receiveShadow = true;
  group.add(top);
  objects.deskTop = top;

  const P = kit.parts();
  const bodyW = 2.32;
  const bodyD = 0.72;
  const yTop = DESK.top - 0.045;
  P.add("wood", roundedBox(bodyW, yTop - 0.1, bodyD, 0.012), mtx([0, (yTop + 0.1) / 2, 0]), { grain: "x" });
  // Ogee moulding under the overhanging top, front and sides.
  const ogee = [[0, 0], [0.03, 0], [0.03, -0.006], [0.022, -0.012], [0.014, -0.022], [0.006, -0.03], [0, -0.034]];
  P.add("wood", kit.moulding(ogee, bodyW + 0.06), mtx([0, yTop, bodyD / 2], [0, -Math.PI / 2, 0]), { uv: "keep" });
  P.add("wood", kit.moulding(ogee, bodyD), mtx([bodyW / 2, yTop, 0], [0, 0, 0]), { uv: "keep" });
  P.add("wood", kit.moulding(ogee, bodyD), mtx([-bodyW / 2, yTop, 0], [0, Math.PI, 0]), { uv: "keep" });
  // Bevelled raised-panel front (three panels) and sides (one panel each).
  const frameH = yTop - 0.034 - 0.1;
  panelWall(kit, P, { w: bodyW, h: frameH, cols: 3 }, mtx([0, 0.1, bodyD / 2]));
  panelWall(kit, P, { w: bodyD, h: frameH, cols: 1 }, mtx([bodyW / 2, 0.1, 0], [0, Math.PI / 2, 0]));
  panelWall(kit, P, { w: bodyD, h: frameH, cols: 1 }, mtx([-bodyW / 2, 0.1, 0], [0, -Math.PI / 2, 0]));
  // Corner posts close the joint between the front and side frames.
  for (const x of [-1, 1]) P.add("wood", roundedBox(0.026, frameH, 0.026, 0.006), mtx([x * (bodyW / 2 + 0.011), 0.1 + frameH / 2, bodyD / 2 + 0.011]), { grain: "y" });
  // Moulded plinth, a centimetre proud of the frame.
  P.add("wood", roundedBox(2.38, 0.1, 0.78, 0.012), mtx([0, 0.05, 0]), { grain: "x" });
  P.add("wood", roundedBox(2.36, 0.018, 0.77, 0.008), mtx([0, 0.105, 0]), { grain: "x" });
  P.build(group, "desk");
  // Brass corner caps on the plinth, kicked and dulled.
  const B = kit.parts();
  for (const x of [-1.17, 1.17]) B.add("brass", roundedBox(0.04, 0.09, 0.04, 0.006), mtx([x, 0.047, 0.372]), { grain: "y" });
  B.build(group, "deskFittings");
  kit.floorShadow(group, "desk", [
    { x: 0, z: 0, w: 2.95, d: 1.25 },
    { x: -0.8, z: 0, w: 1.1, d: 1.0 },
    { x: 0, z: 0, w: 1.1, d: 1.0 },
    { x: 0.8, z: 0, w: 1.1, d: 1.0 },
  ]);
  group.userData.support = { surface: "floor", axis: "y", side: "min", value: 0 };
  objects.desk = group;
  return group;
}

// ---------------------------------------------------------------------------
// The clerk's chair: tall-backed teak chair, empty, pushed back and turned.

function buildChair(kit, objects) {
  const { THREE, mtx, roundedBox } = kit;
  const group = new THREE.Group();
  group.name = "chair";
  group.position.set(...PLACEMENT.chair);
  group.rotation.y = PLACEMENT.chairTurn;
  const P = kit.parts();
  const seatY = 0.45;
  const rake = -0.12;
  const backZ = (y) => -0.195 + (y - 0.43) * Math.tan(rake);
  P.add("wood", roundedBox(0.48, 0.035, 0.45, 0.01), mtx([0, seatY - 0.0175, 0.005]), { grain: "x" });
  P.add("wood", roundedBox(0.43, 0.06, 0.022, 0.005), mtx([0, 0.385, 0.195]), { grain: "x" });
  P.add("wood", roundedBox(0.43, 0.06, 0.022, 0.005), mtx([0, 0.385, -0.195]), { grain: "x" });
  for (const s of [-1, 1]) {
    P.add("wood", roundedBox(0.022, 0.06, 0.37, 0.005), mtx([s * 0.205, 0.385, 0]), { grain: "z" });
    P.add("wood", roundedBox(0.042, 0.415, 0.042, 0.007), mtx([s * 0.205, 0.2075, 0.195]), { grain: "y" });
    P.add("wood", roundedBox(0.045, 0.43, 0.045, 0.007), mtx([s * 0.205, 0.215, -0.195]), { grain: "y" });
    // Raked back post above the seat.
    const len = 0.58;
    P.add("wood", roundedBox(0.04, len, 0.04, 0.007), mtx([s * 0.205, 0.43 + (len / 2) * Math.cos(rake), -0.195 + (len / 2) * Math.sin(rake)], [rake, 0, 0]), { grain: "y" });
    const finial = kit.latheUv(kit.lathe(kit.smoothProfile([[0.019, 0], [0.022, 0.012], [0.014, 0.024], [0.016, 0.034], [0.004, 0.044], [0.001, 0.045]], 10), 12), 0.13, 0.045, true);
    P.add("wood", finial, mtx([s * 0.205, 0.43 + len * Math.cos(rake) - 0.004, -0.195 + len * Math.sin(rake)], [rake, 0, 0]), { uv: "keep" });
    // Arms on turned supports, side stretchers.
    P.add("wood", roundedBox(0.05, 0.024, 0.43, 0.008), mtx([s * 0.225, 0.66, -0.005]), { grain: "z" });
    P.add("wood", roundedBox(0.03, 0.2, 0.03, 0.006), mtx([s * 0.222, 0.555, 0.17]), { grain: "y" });
    P.add("wood", roundedBox(0.02, 0.025, 0.36, 0.005), mtx([s * 0.205, 0.14, 0]), { grain: "z" });
  }
  P.add("wood", roundedBox(0.39, 0.025, 0.02, 0.005), mtx([0, 0.14, 0]), { grain: "x" });
  // Back: lower rail, three slats and a carved crest rail.
  P.add("wood", roundedBox(0.37, 0.04, 0.022, 0.005), mtx([0, 0.52, backZ(0.52)], [rake, 0, 0]), { grain: "x" });
  for (const x of [-0.1, 0, 0.1]) P.add("wood", roundedBox(0.05, 0.4, 0.014, 0.004), mtx([x, 0.73, backZ(0.73)], [rake, 0, 0]), { grain: "y" });
  const crest = kit.extrude(kit.crestShape(0.41, 0.115, false), 0.022, 0.003, 1);
  kit.boxUv(crest, "x");
  crest.translate(0, 0, -0.011);
  P.add("wood", crest, mtx([0, 0.925, backZ(0.925)], [rake, 0, 0]), { uv: "keep" });
  P.build(group, "chair");
  kit.floorShadow(group, "chair", [
    { x: 0, z: 0, w: 0.75, d: 0.7 },
    ...[[-0.205, 0.195], [0.205, 0.195], [-0.205, -0.195], [0.205, -0.195]].map(([x, z]) => ({ x, z, w: 0.13, d: 0.13 })),
  ]);
  group.userData.support = { surface: "floor", axis: "y", side: "min", value: 0 };
  objects.chair = group;
  return group;
}

// ---------------------------------------------------------------------------
// Key rack: carved teak board, 8 brass hooks with number plaques, 7 keys with
// wooden tags; hook 3 is empty and the board is darker where its tag hung.

function buildKeyRack(kit, objects) {
  const { THREE, mtx, roundedBox, rng } = kit;
  const group = new THREE.Group();
  group.name = "keyRack";
  group.position.set(...PLACEMENT.keyRack);
  const hookY = MISSING_HOOK_POSITION[1] - PLACEMENT.keyRack[1];
  const seatZ = MISSING_HOOK_POSITION[2] - PLACEMENT.keyRack[2];
  const hookX = (i) => (i - (HOOK_COUNT - 1) / 2) * HOOK_SPACING;
  const P = kit.parts();
  P.add("wood", roundedBox(1.07, 0.36, 0.025, 0.006), mtx([0, 0, 0.0125]), { grain: "x" });
  for (const [w, h, x, y] of [[1.07, 0.02, 0, 0.17], [1.07, 0.02, 0, -0.17], [0.02, 0.32, -0.525, 0], [0.02, 0.32, 0.525, 0]]) {
    P.add("wood", roundedBox(w, h, 0.01, 0.004, 1), mtx([x, y, 0.029]), { grain: w > h ? "x" : "y" });
  }
  const crest = kit.extrude(kit.crestShape(0.95, 0.1), 0.016, 0.003, 1);
  kit.boxUv(crest, "x");
  P.add("wood", crest, mtx([0, 0.18, 0.004]), { uv: "keep" });
  P.build(group, "keyRack");
  // Where the missing key's tag hung: unfaded wood under the dust.
  const C = kit.parts();
  C.add("woodClean", roundedBox(0.032, 0.08, 0.0008, 0.0003, 1), mtx([hookX(MISSING_HOOK), hookY - 0.055, 0.0254]), { grain: "y" });
  C.build(group, "keyRackOutline", { cast: false });

  const B = kit.parts();
  const hooks = [];
  for (let i = 0; i < HOOK_COUNT; i++) {
    const x = hookX(i);
    B.add("brass", kit.lathe([[0.001, 0], [0.009, 0], [0.0095, 0.002], [0.006, 0.004], [0.001, 0.0045]], 12), mtx([x, hookY, 0.025], [Math.PI / 2, 0, 0]), { grain: "x" });
    const curve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(x, hookY, 0.026), new THREE.Vector3(x, hookY, 0.046),
      new THREE.Vector3(x, hookY - 0.004, 0.056), new THREE.Vector3(x, hookY + 0.012, 0.058),
    );
    B.add("brass", new THREE.TubeGeometry(curve, 10, 0.0018, kit.lod.tube, false), null, { grain: "x" });
    B.add("paper", roundedBox(0.03, 0.02, 0.0012, 0.0005, 1), mtx([x + kit.jit(0.0015), 0.085, 0.0256], [0, 0, kit.jit(0.03)]), { grain: "x" });
    hooks.push({ index: i, occupied: i !== MISSING_HOOK, local: new THREE.Vector3(x, hookY, seatZ) });
  }
  B.build(group, "keyHooks");

  // Keys and tags: one InstancedMesh each, 7 instances (hook 3 has none).
  const keyParts = kit.parts();
  keyParts.add("brass", new THREE.TorusGeometry(0.011, 0.0013, 6, 18), mtx([0, -0.0097, 0]), { grain: "x" });
  keyParts.add("brass", new THREE.TorusGeometry(0.0075, 0.0018, 6, 16), mtx([0, -0.0265, 0], [0, Math.PI / 2, 0]), { grain: "x" });
  keyParts.add("brass", new THREE.CylinderGeometry(0.0022, 0.0022, 0.056, 8), mtx([0, -0.062, 0]), { grain: "y" });
  keyParts.add("brass", roundedBox(0.011, 0.012, 0.003, 0.001, 1), mtx([0.006, -0.083, 0]), { grain: "x" });
  keyParts.add("brass", new THREE.CylinderGeometry(0.004, 0.004, 0.004, 10), mtx([0, -0.036, 0]), { grain: "y" });
  const keyGeometry = keyParts.take("brass");
  const tagShape = kit.polyShape([[-0.013, -0.006], [0.013, -0.006], [0.013, -0.042], [0, -0.05], [-0.013, -0.042], [-0.013, -0.006]]);
  const tagGeometry = kit.extrude(tagShape, 0.005, 0.0012, 1);
  kit.boxUv(tagGeometry, "y");
  scaleUv(tagGeometry, kit.materials.repeatFor("wood", 1, 1));
  tagGeometry.translate(0, -0.012, 0.006);
  const count = HOOK_COUNT - 1;
  const keys = new THREE.InstancedMesh(keyGeometry, kit.mat("brass"), count);
  const tags = new THREE.InstancedMesh(tagGeometry, kit.mat("tagWood"), count);
  keys.name = "keyRack:keys";
  tags.name = "keyRack:tags";
  const hookIndices = [];
  let n = 0;
  for (const h of hooks) {
    if (!h.occupied) continue;
    const swing = (rng() - 0.5) * 0.12;
    const twist = (rng() - 0.5) * 0.5;
    const seat = [h.local.x, h.local.y - 0.001, h.local.z];
    keys.setMatrixAt(n, mtx(seat, [0, twist, swing], 1, "YXZ"));
    tags.setMatrixAt(n, mtx(seat, [0, twist * 0.6 + 0.12, swing * 0.8], 1, "YXZ"));
    hookIndices.push(h.index);
    h.instance = n;
    n++;
  }
  for (const m of [keys, tags]) {
    m.instanceMatrix.needsUpdate = true;
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.hookIndices = hookIndices;
    m.computeBoundingBox();
    m.computeBoundingSphere();
    group.add(m);
  }
  kit.wallShadow(group, "keyRack", 1.3, 0.62, 0, 0.02);
  group.userData.support = { surface: "north wall", axis: "z", side: "min", value: ROOM.min[2] };
  group.userData.hooks = hooks;
  group.userData.missingHook = MISSING_HOOK;
  objects.keyRack = group;
  objects.rackKeys = keys;
  objects.rackTags = tags;
  return group;
}

// ---------------------------------------------------------------------------
// Printed faces

const INK = [36, 40, 62, 0.88];
const RED_INK = [128, 40, 28, 0.9];
const ROMAN = ["XII", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"];

function drawClockFace(p, s) {
  const c = s / 2;
  p.disc(c + s * 0.17, c + s * 0.21, s * 0.11, [150, 110, 60, 0.1]); // old water stain
  p.circle(c, c, s * 0.47, s * 0.014, INK);
  p.circle(c, c, s * 0.445, s * 0.004, INK);
  for (let m = 0; m < 60; m++) {
    const a = (m / 60) * TAU;
    const major = m % 5 === 0;
    const r0 = major ? 0.39 : 0.415;
    p.line([[c + Math.sin(a) * s * r0, c - Math.cos(a) * s * r0], [c + Math.sin(a) * s * 0.44, c - Math.cos(a) * s * 0.44]], major ? s * 0.012 : s * 0.004, INK);
  }
  if (p.canText) {
    for (let hr = 0; hr < 12; hr++) {
      const a = (hr / 12) * TAU;
      p.text(ROMAN[hr], c + Math.sin(a) * s * 0.33, c - Math.cos(a) * s * 0.33, s * 0.075, INK, { weight: "normal" });
    }
  } else {
    for (let hr = 0; hr < 12; hr++) {
      const a = (hr / 12) * TAU;
      p.disc(c + Math.sin(a) * s * 0.33, c - Math.cos(a) * s * 0.33, s * 0.018, INK);
    }
  }
  p.circle(c, c, s * 0.05, s * 0.006, INK);
}

function drawCalendar(p, w, h) {
  p.rect(0, 0, w, h * 0.2, [122, 34, 26, 0.94]);
  for (let k = 0; k < 9; k++) p.disc(w * (0.1 + k * 0.1), h * 0.035, w * 0.012, [40, 20, 16, 0.8]);
  p.text("OCTOBER", w / 2, h * 0.115, h * 0.085, [242, 230, 206, 1], { spacing: w * 0.012 });
  p.text("31", w / 2, h * 0.56, h * 0.44, [30, 26, 24, 0.95]);
  p.line([[w * 0.2, h * 0.86], [w * 0.8, h * 0.86]], Math.max(1.5, w * 0.008), [70, 56, 44, 0.55]);
  p.line([[w * 0.32, h * 0.92], [w * 0.68, h * 0.92]], Math.max(1, w * 0.005), [70, 56, 44, 0.35]);
}

/** Two notes side by side: hooks sketched with the fourth circled, and a clock at 11:59. */
function drawNotes(p, w, h, rng) {
  const k = h / 256; // drawn for 512 x 256, scaled to the preset's size
  const half = w / 2;
  const scribble = (x0, x1, y) => {
    let x = x0;
    while (x < x1) {
      const len = (12 + rng() * 34) * k;
      const pts = [];
      for (let t = 0; t <= len; t += 2.5 * k) pts.push([x + t, y + 2.4 * k * Math.sin((x + t) * (0.42 / k) + rng()) + (rng() - 0.5) * 1.6 * k]);
      p.line(pts, 1.6 * k, INK);
      x += len + (6 + rng() * 6) * k;
    }
  };
  for (let y = 22 * k; y < h; y += 18 * k) p.line([[6 * k, y], [half - 6 * k, y]], k, [120, 140, 170, 0.25]);
  for (const y of [30, 48, 66, 84]) scribble(16 * k, half - (18 + rng() * 30) * k, y * k);
  // First note: the rack's eight hooks, the fourth one empty and circled.
  const hy = h * 0.68;
  const step = (half - 48 * k) / (HOOK_COUNT - 1);
  for (let i = 0; i < HOOK_COUNT; i++) {
    const x = 24 * k + i * step;
    p.circle(x, hy, 4 * k, 1.6 * k, INK);
    if (i !== MISSING_HOOK) p.line([[x, hy + 4 * k], [x, hy + 16 * k]], 1.4 * k, INK);
  }
  const mx = 24 * k + MISSING_HOOK * step;
  p.circle(mx, hy + 3 * k, 13 * k, 2 * k, RED_INK);
  p.circle(mx, hy + 3 * k, 16.5 * k, 1.2 * k, RED_INK);
  p.line([[mx + 30 * k, hy - 34 * k], [mx + 12 * k, hy - 14 * k]], 1.8 * k, RED_INK);
  scribble(20 * k, half - 40 * k, h * 0.88);
  // Second note: a clock face at 11:59 and a few lines.
  const cx = half + half * 0.5;
  const cy = h * 0.32;
  const r = h * 0.2;
  p.circle(cx, cy, r, 2 * k, INK);
  for (let q = 0; q < 4; q++) {
    const a = (q / 4) * TAU;
    p.line([[cx + Math.sin(a) * r * 0.82, cy - Math.cos(a) * r * 0.82], [cx + Math.sin(a) * r, cy - Math.cos(a) * r]], 2 * k, INK);
  }
  const hand = (deg, len, width) => p.line([[cx, cy], [cx + Math.sin((deg * Math.PI) / 180) * len, cy - Math.cos((deg * Math.PI) / 180) * len]], width, INK);
  hand(359.5, r * 0.55, 2.6 * k);
  hand(354, r * 0.85, 1.8 * k);
  p.text("?", cx + r * 1.35, cy - r * 0.3, h * 0.16, RED_INK, { weight: "normal" });
  for (const y of [h * 0.64, h * 0.74, h * 0.84]) scribble(half + 16 * k, w - (20 + rng() * 30) * k, y);
}

// ---------------------------------------------------------------------------
// Investigator's notes pinned beside the key rack.

function buildNotes(kit, objects) {
  const { THREE, mtx } = kit;
  const group = new THREE.Group();
  group.name = "notes";
  group.position.set(...PLACEMENT.notes);
  const note = (w, h, u0, x, y, rot, z) => {
    const g = new THREE.BoxGeometry(w, h, 0.0004);
    const pos = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    for (let i = 0; i < pos.count; i++) uv.setXY(i, u0 + 0.5 * (pos.getX(i) / w + 0.5), pos.getY(i) / h + 0.5);
    g.applyMatrix4(mtx([x, y, z], [0, 0, rot]));
    return g;
  };
  const sheets = [
    { w: 0.12, h: 0.16, u0: 0, x: 0, y: 0.035, rot: 0.07, z: 0.007 },
    { w: 0.11, h: 0.14, u0: 0.5, x: 0.115, y: -0.055, rot: -0.09, z: 0.0078 },
  ];
  const P = kit.parts();
  for (const s of sheets) P.add("notePaper", note(s.w, s.h, s.u0, s.x, s.y, s.rot, s.z), null, { uv: "raw" });
  P.build(group, "notes", { cast: false });
  const B = kit.parts();
  for (const s of sheets) {
    const tx = s.x - Math.sin(s.rot) * (s.h / 2 - 0.012);
    const ty = s.y + Math.cos(s.rot) * (s.h / 2 - 0.012);
    B.add("brass", new THREE.CylinderGeometry(0.0008, 0.0008, s.z, 6).rotateX(Math.PI / 2), mtx([tx, ty, s.z / 2]), { grain: "x" });
    B.add("brass", new THREE.SphereGeometry(0.005, 10, 6, 0, TAU, 0, Math.PI / 2), mtx([tx, ty, s.z + 0.0003], [Math.PI / 2, 0, 0]), { grain: "x" });
  }
  B.build(group, "notePins");
  // A thin halo just around each sheet (paper flat on the wall shades little).
  const halo = sheets.map((s) => new THREE.PlaneGeometry(s.w * 1.3, s.h * 1.25).rotateZ(s.rot).translate(s.x, s.y - 0.004, 0.002));
  const haloMesh = new THREE.Mesh(kit.merge(halo), kit.mat("contactShadowSoft"));
  haloMesh.name = "notes:contactShadow";
  haloMesh.userData.decal = true;
  haloMesh.renderOrder = 1;
  group.add(haloMesh);
  group.userData.support = { surface: "north wall", axis: "z", side: "min", value: ROOM.min[2] };
  objects.notes = group;
  return group;
}

// ---------------------------------------------------------------------------
// Wall clock (dial centre (1.90, 2.25)), stopped at 11:59, and the date card.

function handShape(THREE, length, width, spade) {
  const s = new THREE.Shape();
  s.moveTo(-width, -0.016);
  s.lineTo(width, -0.016);
  if (spade) {
    s.lineTo(width * 0.7, length * 0.66);
    s.quadraticCurveTo(width * 3, length * 0.74, width * 0.5, length * 0.84);
    s.lineTo(0, length);
    s.lineTo(-width * 0.5, length * 0.84);
    s.quadraticCurveTo(-width * 3, length * 0.74, -width * 0.7, length * 0.66);
  } else {
    s.lineTo(width * 0.5, length * 0.9);
    s.lineTo(0, length);
    s.lineTo(-width * 0.5, length * 0.9);
  }
  s.lineTo(-width, -0.016);
  return s;
}

/** Clockwise angle of each hand from 12, in radians. */
export function clockHandAngles(hours, minutes) {
  const m = ((minutes % 60) + 60) % 60;
  return { hour: (((hours % 12) + m / 60) / 12) * TAU, minute: (m / 60) * TAU };
}

function buildClock(kit, objects, faceKey) {
  const { THREE, mtx, roundedBox } = kit;
  const group = new THREE.Group();
  group.name = "clock";
  group.position.set(...PLACEMENT.clock);
  const P = kit.parts();
  P.add("wood", roundedBox(0.36, 0.36, 0.1, 0.014), mtx([0, 0, 0.05]), { grain: "x" });
  const crest = kit.extrude(kit.crestShape(0.34, 0.09), 0.026, 0.003, 1);
  kit.boxUv(crest, "x");
  P.add("wood", crest, mtx([0, 0.18, 0.035]), { uv: "keep" });
  P.add("wood", roundedBox(0.3, 0.03, 0.095, 0.008), mtx([0, -0.18, 0.0475]), { grain: "x" });
  P.add("wood", roundedBox(0.26, 0.44, 0.085, 0.01), mtx([0, -0.415, 0.0425]), { grain: "y" });
  for (const [w, h, x, y] of [[0.2, 0.018, 0, -0.245], [0.2, 0.018, 0, -0.565], [0.018, 0.32, -0.094, -0.405], [0.018, 0.32, 0.094, -0.405]]) {
    P.add("wood", roundedBox(w, h, 0.01, 0.003, 1), mtx([x, y, 0.089]), { grain: w > h ? "x" : "y" });
  }
  P.add("woodSmoked", new THREE.PlaneGeometry(0.17, 0.3), mtx([0, -0.405, 0.0855]), { grain: "y" }); // dark back of the case
  const finial = kit.latheUv(kit.lathe(kit.smoothProfile([[0.001, -0.07], [0.012, -0.066], [0.02, -0.05], [0.014, -0.03], [0.03, -0.012], [0.032, 0]], 12)), 0.2, 0.07, true);
  P.add("wood", finial, mtx([0, -0.635, 0.04]), { uv: "keep" });
  P.build(group, "clockCase");
  const F = kit.parts();
  F.add(faceKey, new THREE.CircleGeometry(0.136, Math.max(24, kit.lod.lathe * 2)), mtx([0, 0, 0.1005]), { uv: "raw" });
  F.build(group, "clockFace", { cast: false });
  const B = kit.parts();
  B.add("brass", new THREE.TorusGeometry(0.142, 0.009, kit.lod.tube, 48), mtx([0, 0, 0.102]), { grain: "x" });
  B.add("brass", new THREE.CylinderGeometry(0.006, 0.006, 0.006, 12).rotateX(Math.PI / 2), mtx([0, 0, 0.106]), { grain: "x" });
  B.build(group, "clockBrass");
  const capR = 0.3;
  const theta = Math.asin(0.139 / capR);
  const dome = new THREE.SphereGeometry(capR, Math.max(24, kit.lod.lathe), 6, 0, TAU, 0, theta).rotateX(Math.PI / 2);
  dome.translate(0, 0, 0.103 - capR * Math.cos(theta));
  const G = kit.parts();
  G.add("glass", dome, null, { grain: "x" });
  G.add("glass", new THREE.PlaneGeometry(0.17, 0.3), mtx([0, -0.405, 0.0935]), { grain: "x" });
  G.build(group, "clockGlass", { cast: false });
  // Hands on pivots at the dial centre; rotation.z = -angle turns them clockwise.
  const pivot = (name, shape, z) => {
    const p = new THREE.Object3D();
    p.name = name;
    p.position.set(0, 0, z);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.0012, bevelEnabled: false, curveSegments: 4 });
    kit.boxUv(g, "y");
    scaleUv(g, kit.materials.repeatFor("brass", 1, 1));
    const m = new THREE.Mesh(g, kit.mat("brass"));
    m.name = `${name}:brass`;
    m.castShadow = true;
    p.add(m);
    group.add(p);
    return p;
  };
  const hourHand = pivot("clockHourHand", handShape(THREE, 0.078, 0.0032, true), 0.1028);
  const minuteHand = pivot("clockMinuteHand", handShape(THREE, 0.115, 0.0022, false), 0.1043);
  // Pendulum behind the lower glass, at rest.
  const pendulum = new THREE.Object3D();
  pendulum.name = "clockPendulum";
  pendulum.position.set(0, -0.255, 0.0895); // in the bead-framed recess, behind the glass
  const Pp = kit.parts();
  Pp.add("brass", roundedBox(0.006, 0.24, 0.003, 0.001, 1), mtx([0, -0.12, 0]), { grain: "y" });
  Pp.add("brass", new THREE.CylinderGeometry(0.036, 0.036, 0.006, 24).rotateX(Math.PI / 2), mtx([0, -0.25, 0]), { grain: "x" });
  Pp.build(pendulum, "clockPendulum");
  group.add(pendulum);
  kit.wallShadow(group, "clock", 0.58, 1.05, 0, -0.17);
  group.userData.support = { surface: "north wall", axis: "z", side: "min", value: ROOM.min[2] };
  objects.clock = group;
  objects.clockHourHand = hourHand;
  objects.clockMinuteHand = minuteHand;
  objects.clockPendulum = pendulum;
  return group;
}

function buildCalendar(kit, objects) {
  const { THREE, mtx, roundedBox } = kit;
  const group = new THREE.Group();
  group.name = "calendar";
  group.position.set(...PLACEMENT.calendar);
  const P = kit.parts();
  P.add("wood", roundedBox(0.23, 0.33, 0.006, 0.002, 1), mtx([0, 0, 0.003]), { grain: "y" });
  P.build(group, "calendarBoard");
  const Q = kit.parts();
  Q.add("paper", new THREE.BoxGeometry(0.2, 0.24, 0.008), mtx([0, -0.03, 0.01]), { grain: "x" });
  for (let k = 0; k < 3; k++) Q.add("paper", roundedBox(0.2, 0.012 + k * 0.003, 0.0006, 0.0002, 1), mtx([kit.jit(0.003), 0.096 - k * 0.002, 0.0145 + k * 0.0004], [0, 0, kit.jit(0.02)]), { grain: "x" });
  Q.build(group, "calendarPad");
  const F = kit.parts();
  F.add("calendarCard", new THREE.PlaneGeometry(0.2, 0.24), mtx([0, -0.03, 0.0142]), { uv: "raw" });
  F.build(group, "calendarFace", { cast: false });
  const B = kit.parts();
  B.add("brass", new THREE.TorusGeometry(0.009, 0.0016, 6, 16), mtx([0, 0.15, 0.008]), { grain: "x" });
  B.build(group, "calendarRing");
  kit.wallShadow(group, "calendar", 0.32, 0.42, 0, -0.01);
  group.userData.support = { surface: "north wall", axis: "z", side: "min", value: ROOM.min[2] };
  group.userData.text = DATE_TEXT;
  objects.calendar = group;
  return group;
}

// ---------------------------------------------------------------------------
// Carved mirror on the east wall (glass 0.50 x 0.80, frame 8 cm, centre 1.60 m),
// facing -X, with a broken bottom corner and its fallen chip on the floor.

function buildMirror(kit, objects) {
  const { THREE, mtx } = kit;
  const group = new THREE.Group();
  group.name = "mirror";
  group.position.set(...PLACEMENT.mirror);
  group.rotation.y = -Math.PI / 2; // local +Z faces -X; local +X runs toward +Z
  // Outline and opening are inset by the 11 mm bevel, which grows the frame outward
  // and the opening inward: outer 0.66 x 0.96, opening 0.50 x 0.80, frame 8 cm.
  const bevel = 0.011;
  const W = 0.33 - bevel;
  const H = 0.48 - bevel;
  const hw = 0.25 + bevel;
  const hh = 0.4 + bevel;
  const outline = [
    [-W, -H], [W - 0.046, -H], [W - 0.04, -H + 0.006], [W - 0.03, -H + 0.004], [W - 0.022, -H + 0.017],
    [W - 0.01, -H + 0.02], [W - 0.006, -H + 0.035], [W, -H + 0.044], [W, H], [-W, H], [-W, -H],
  ];
  const frame = kit.polyShape(outline);
  const hole = new THREE.Path();
  hole.moveTo(-hw, -hh);
  hole.lineTo(-hw, hh);
  hole.lineTo(hw, hh);
  hole.lineTo(hw, -hh);
  hole.lineTo(-hw, -hh);
  frame.holes.push(hole);
  const P = kit.parts();
  const g = kit.extrude(frame, 0.026, bevel, kit.lod.bevel + 1);
  kit.boxUv(g, "y");
  P.add("wood", g, mtx([0, 0, bevel]), { uv: "keep" });
  const lip = kit.rectShape(0.535, 0.835);
  const lipHole = new THREE.Path();
  lipHole.moveTo(-0.25, -0.4);
  lipHole.lineTo(-0.25, 0.4);
  lipHole.lineTo(0.25, 0.4);
  lipHole.lineTo(0.25, -0.4);
  lipHole.lineTo(-0.25, -0.4);
  lip.holes.push(lipHole);
  const lg = kit.extrude(lip, 0.006, 0.004, 1);
  kit.boxUv(lg, "y");
  P.add("wood", lg, mtx([0, 0, 0.05]), { uv: "keep" });
  const crest = kit.extrude(kit.crestShape(0.5, 0.14), 0.02, 0.004, 1);
  kit.boxUv(crest, "x");
  P.add("wood", crest, mtx([0, H - 0.01, 0.014]), { uv: "keep" });
  const rosette = kit.lathe([[0.001, 0], [0.022, 0], [0.024, 0.004], [0.018, 0.008], [0.012, 0.007], [0.008, 0.012], [0.001, 0.013]], 16);
  for (const [x, y] of [[-W + 0.04, H - 0.04], [W - 0.04, H - 0.04], [-W + 0.04, -H + 0.04]]) {
    P.add("wood", rosette.clone(), mtx([x, y, 0.046], [Math.PI / 2, 0, 0]), { grain: "x" });
  }
  rosette.dispose();
  P.build(group, "mirrorFrame");
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.8).translate(0, 0, 0.025), kit.mat("mirror"));
  glass.name = "mirror:glass";
  glass.receiveShadow = true;
  group.add(glass);
  kit.wallShadow(group, "mirror", 0.85, 1.18, 0, 0.02);
  group.userData.support = { surface: "east wall", axis: "x", side: "max", value: ROOM.max[0] };
  objects.mirror = group;
  objects.mirrorGlass = glass;

  const chip = new THREE.Group();
  chip.name = "mirrorChip";
  const C = kit.parts();
  C.add("wood", kit.roundedBox(0.03, 0.008, 0.018, 0.003, 1), mtx([3.36, 0.004, -0.22], [0, 0.6, 0]), { grain: "x" });
  C.build(chip, "mirrorChip");
  chip.userData.support = { surface: "floor", axis: "y", side: "min", value: 0 };
  objects.mirrorChip = chip;
  return [group, chip];
}

// ---------------------------------------------------------------------------
// Hanging oil lamp: brass fount, burner and smoke bell, glass chimney and an
// emissive flame at the anchor (0.45, 2.30, -0.70); chain to the joist above.

function buildOilLamp(kit, objects) {
  const { THREE, mtx } = kit;
  const group = new THREE.Group();
  group.name = "oilLamp";
  group.position.set(...PLACEMENT.oilLamp);
  const body = new THREE.Group();
  body.name = "lampBody";
  const B = kit.parts();
  const fount = kit.smoothProfile([[0.001, -0.166], [0.008, -0.163], [0.01, -0.156], [0.007, -0.15], [0.014, -0.144], [0.036, -0.134], [0.058, -0.116],
    [0.066, -0.096], [0.062, -0.076], [0.045, -0.058], [0.03, -0.048], [0.026, -0.042], [0.03, -0.038], [0.03, -0.032], [0.001, -0.032]], 40);
  B.add("brass", kit.latheUv(kit.lathe(fount), 0.41, 0.2), null, { uv: "keep" });
  const burner = [[0.001, -0.032], [0.024, -0.032], [0.026, -0.026], [0.034, -0.024], [0.034, -0.02], [0.028, -0.02], [0.02, -0.016], [0.012, -0.012], [0.004, -0.01], [0.001, -0.01]];
  B.add("brass", kit.latheUv(kit.lathe(burner), 0.21, 0.04), null, { uv: "keep" });
  B.build(body, "lampBody");
  const G = kit.parts();
  const chimney = kit.smoothProfile([[0.028, -0.018], [0.031, -0.01], [0.04, 0.01], [0.043, 0.025], [0.04, 0.042], [0.03, 0.06], [0.021, 0.078], [0.019, 0.1], [0.02, 0.118], [0.022, 0.124]], 30);
  G.add("glass", kit.latheUv(kit.lathe(chimney), 0.27, 0.15), null, { uv: "keep" });
  G.build(body, "lampChimney", { cast: false });
  const flameGeometry = kit.lathe(kit.smoothProfile([[0.001, -0.02], [0.006, -0.012], [0.0085, -0.002], [0.007, 0.01], [0.003, 0.022], [0.0005, 0.028]], 16), 14);
  const flame = new THREE.Mesh(flameGeometry, kit.mat("flame"));
  flame.name = "lampFlame";
  flame.castShadow = false;
  flame.renderOrder = 2;
  body.add(flame);
  group.add(body);

  // Hanger: cradle ring, three arms, smoke bell, chain and ceiling rosette.
  const hanger = new THREE.Group();
  hanger.name = "lampHanger";
  const top = ROOM.joistBottom - PLACEMENT.oilLamp[1];
  const H = kit.parts();
  H.add("brass", new THREE.TorusGeometry(0.068, 0.004, kit.lod.tube, 40).rotateX(Math.PI / 2), mtx([0, -0.096, 0]), { grain: "x" });
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU + 0.3;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0.068 * c, -0.096, 0.068 * s), new THREE.Vector3(0.095 * c, 0.03, 0.095 * s), new THREE.Vector3(0.06 * c, 0.152, 0.06 * s));
    H.add("brass", new THREE.TubeGeometry(curve, 12, 0.0025, kit.lod.tube, false), null, { grain: "x" });
  }
  H.add("brass", kit.lathe([[0.001, 0.16], [0.074, 0.15], [0.076, 0.154], [0.05, 0.172], [0.015, 0.184], [0.001, 0.186]]), null, { grain: "x" });
  const link = new THREE.TorusGeometry(0.0075, 0.0016, Math.max(4, kit.lod.tube - 2), 10);
  const pitch = 0.021;
  for (let y = 0.186 + 0.014, k = 0; y < top - 0.02; y += pitch, k++) {
    H.add("brass", link.clone(), mtx([0, y, 0], [0, (k % 2) * (Math.PI / 2), 0], [1, 1.6, 1]), { grain: "x" });
  }
  link.dispose();
  H.add("brass", kit.lathe([[0.001, top - 0.012], [0.03, top - 0.012], [0.033, top - 0.006], [0.028, top], [0.001, top]]), null, { grain: "x" });
  H.build(hanger, "lampHanger");
  // Soot on the ceiling boards and joist above the lamp.
  const soot = new THREE.PlaneGeometry(0.55, 0.55).rotateX(Math.PI / 2).translate(0, 3.499 - PLACEMENT.oilLamp[1], 0);
  const sootJoist = new THREE.PlaneGeometry(0.088, 0.3).rotateX(Math.PI / 2).rotateY(Math.PI / 2).translate(0, top - 0.001, 0);
  const sootMesh = new THREE.Mesh(kit.merge([soot, sootJoist]), kit.mat("contactShadowSoft"));
  sootMesh.name = "oilLamp:contactShadow";
  sootMesh.userData.decal = true;
  sootMesh.renderOrder = 1;
  hanger.add(sootMesh);
  group.add(hanger);
  // The fixture sits around its own flame: as shadow casters for the lamp's point
  // light the arms would throw hard bands across the room and the fount a dark
  // disc over the desk, so the lamp never casts shadows (it still receives them).
  group.traverse((o) => {
    if (o.isMesh) o.castShadow = false;
  });
  group.userData.support = { surface: "ceiling joist", axis: "y", side: "max", value: ROOM.joistBottom };
  objects.oilLamp = group;
  objects.lampBody = body;
  objects.lampHanger = hanger;
  objects.lampFlame = flame;
  return group;
}

// ---------------------------------------------------------------------------
// Halloween lantern: a carved, ribbed gourd glowing on a brass dish, on a small
// teak stool by the window. Restrained: small almond eyes, a thin mouth, a ring
// of pierced holes.

function buildLantern(kit, objects) {
  const { THREE, mtx, roundedBox } = kit;
  const [lx, , lz] = PLACEMENT.lantern;
  const stool = new THREE.Group();
  stool.name = "lanternStool";
  stool.position.set(lx, 0, lz);
  const S = kit.parts();
  const topY = 0.555;
  const seat = kit.lathe([[0.001, 0], [0.15, 0], [0.158, 0.008], [0.16, 0.02], [0.155, 0.032], [0.145, 0.035], [0.001, 0.035]], kit.lod.lathe);
  S.add("wood", seat, mtx([0, topY - 0.035, 0]), { grain: "x" });
  const splay = 0.12;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU + 0.3;
    const r = 0.1 + 0.27 * Math.sin(splay);
    S.add("wood", kit.boxUv(roundedBox(0.034, 0.54, 0.034, 0.006), "y").applyMatrix4(mtx([r * Math.sin(a), 0.27, r * Math.cos(a)], [-splay, a, 0], 1, "YXZ")), null, { uv: "keep" });
  }
  S.add("wood", new THREE.TorusGeometry(0.135, 0.008, kit.lod.tube, 28).rotateX(Math.PI / 2), mtx([0, 0.18, 0]), { grain: "x" });
  S.build(stool, "lanternStool");
  settle(THREE, stool, 0);
  kit.floorShadow(stool, "lanternStool", [{ x: 0, z: 0, w: 0.6, d: 0.6 }], -stool.position.y);
  stool.userData.support = { surface: "floor", axis: "y", side: "min", value: 0 };

  const lantern = new THREE.Group();
  lantern.name = "lantern";
  lantern.position.set(lx, objectBox(THREE, stool).max.y, lz);
  lantern.rotation.y = Math.PI + Math.atan2(-lx, 2.6 - lz); // carved face toward the OPENING anchor
  const D = kit.parts();
  D.add("brass", kit.lathe([[0.001, 0], [0.08, 0], [0.11, 0.008], [0.125, 0.018], [0.12, 0.02], [0.105, 0.012], [0.001, 0.008]]), null, { grain: "x" });
  D.build(lantern, "lanternDish");
  // Ribbed gourd body with the carving map on uv1 (lathe UV) and paper maps in metres.
  const profile = [[0.001, 0.0], ...kit.smoothProfile([[0.036, 0.0], [0.1, 0.03], [0.128, 0.08], [0.122, 0.14], [0.085, 0.19], [0.05, 0.215]], 18)].map(([r, y]) => [r, y + 0.009]);
  const body = kit.lathe(profile, Math.max(24, kit.lod.lathe + 8));
  const bpos = body.getAttribute("position");
  for (let i = 0; i < bpos.count; i++) {
    const x = bpos.getX(i);
    const z = bpos.getZ(i);
    const phi = Math.atan2(x, z);
    const k = 1 - 0.045 * (1 - Math.cos(phi * 8)) * 0.5;
    bpos.setXYZ(i, x * k, bpos.getY(i), z * k);
  }
  body.computeVertexNormals();
  smoothLatheSeam(body, profile.length, Math.max(24, kit.lod.lathe + 8));
  const buv = body.getAttribute("uv");
  body.setAttribute("uv1", new THREE.BufferAttribute(new Float32Array(buv.array), 2));
  kit.latheUv(body, TAU * 0.125, 0.25);
  scaleUv(body, kit.materials.repeatFor("paper", 1, 1));
  const gourd = new THREE.Mesh(body, kit.mat("lanternSkin"));
  gourd.name = "lantern:gourd";
  gourd.castShadow = true;
  gourd.receiveShadow = true;
  lantern.add(gourd);
  // Lid, set slightly ajar, and a curled stem.
  const L = kit.parts();
  const lid = kit.lathe([[0.052, 0], [0.05, 0.006], [0.038, 0.016], [0.018, 0.022], [0.001, 0.023]], 20);
  L.add("lanternLid", lid, mtx([0.003, 0.226, 0], [0, 0, 0.06]), { grain: "x" });
  L.build(lantern, "lanternLid");
  const stem = new THREE.TubeGeometry(new THREE.CubicBezierCurve3(new THREE.Vector3(0.002, 0.248, 0), new THREE.Vector3(0.004, 0.27, 0), new THREE.Vector3(0.02, 0.28, 0.004), new THREE.Vector3(0.026, 0.268, 0.01)), 10, 0.0045, 6, false);
  const T = kit.parts();
  T.add("stem", stem, null, { grain: "y" });
  T.build(lantern, "lanternStem");
  kit.floorShadow(lantern, "lantern", [{ x: 0, z: 0, w: 0.34, d: 0.34 }], 0);
  lantern.userData.support = { surface: "lanternStool", axis: "y", side: "min", object: "lanternStool" };
  objects.lanternStool = stool;
  objects.lantern = lantern;
  objects.lanternGourd = gourd;
  return [stool, lantern];
}

/** After computeVertexNormals on a lathe, average the duplicated seam normals. */
function smoothLatheSeam(geometry, points, segments) {
  const n = geometry.getAttribute("normal");
  for (let j = 0; j < points; j++) {
    const a = j;
    const b = segments * points + j;
    const x = (n.getX(a) + n.getX(b)) / 2;
    const y = (n.getY(a) + n.getY(b)) / 2;
    const z = (n.getZ(a) + n.getZ(b)) / 2;
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l);
    n.setXYZ(b, x / l, y / l, z / l);
  }
  n.needsUpdate = true;
}

/** Move an object along Y so its lowest point rests on `floorY`. */
function settle(THREE, object, floorY) {
  const box = objectBox(THREE, object);
  object.position.y += floorY - box.min.y;
  object.updateMatrixWorld(true);
}

/** World-space AABB of an object's meshes, without contact-shadow decals. */
export function objectBox(THREE, object, { decals = false } = {}) {
  object.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  object.traverse((o) => {
    if (!o.isMesh || (!decals && o.userData.decal)) return;
    if (o.isInstancedMesh) {
      o.computeBoundingBox();
      part.copy(o.boundingBox);
    } else {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      part.copy(o.geometry.boundingBox);
    }
    box.union(part.applyMatrix4(o.matrixWorld));
  });
  return box;
}

// ---------------------------------------------------------------------------
// Assembly

/**
 * Build the reception room.
 * Options: THREE (defaults to the import-map module), materials (a library from
 * createMaterialLibrary; made and owned here when omitted), preset, seed,
 * createCanvas(width, height) for the printed faces (defaults to a DOM or
 * Offscreen canvas; without one a dot-font fallback draws into pixels).
 * Returns { group, anchors, bounds, objects, update(dt, t), setClockTime(h, m),
 * stats(), dispose() }.
 */
export function buildRoom({ THREE = THREE_MODULE, materials = null, preset, seed = 1031, createCanvas = null } = {}) {
  const presetName = normalisePreset(preset ?? materials?.preset);
  const ownsMaterials = !materials;
  const lib = materials ?? createMaterialLibrary({ THREE, preset: presetName });
  const lod = LOD[presetName];
  const rng = makeRng(seed);
  const kit = createKit(THREE, lib, lod, { rng, createCanvas, anisotropy: lib.textures?.anisotropy ?? 1 });

  // Room-owned maps, then the material variants that use them.
  const sky = skyPixels(seed);
  const rain = rainPixels(makeRng(seed + 1));
  const glint = glintPixels(seed + 2);
  const carving = carvingPixels(TAU * 0.125, 0.25);
  const maps = {
    sky: kit.dataTexture("sky", sky.bytes, sky.w, sky.h),
    rain: {
      alpha: kit.dataTexture("rainAlpha", rain.alpha, rain.w, rain.h, { srgb: false, repeat: true }),
      normal: kit.dataTexture("rainNormal", rain.normal, rain.w, rain.h, { srgb: false, repeat: true }),
    },
    glint: kit.dataTexture("waterGlint", glint.bytes, glint.w, glint.h),
    carving: kit.dataTexture("lanternCarving", carving.bytes, carving.w, carving.h),
    clockFace: kit.labelTexture("clockFace", lod.label, lod.label, seed + 3, (p, w) => drawClockFace(p, w)),
    calendar: kit.labelTexture("calendar", lod.label, Math.round(lod.label * 1.2), seed + 4, (p, w, h) => drawCalendar(p, w, h)),
    notes: kit.labelTexture("notes", lod.label * 2, lod.label, seed + 5, (p, w, h) => drawNotes(p, w, h, makeRng(seed + 6))),
  };
  maps.carving.wrapS = THREE.RepeatWrapping;
  defineVariants(kit, maps);
  kit.variant("lanternLid", "paper", (m) => m.color.setRGB(0.6, 0.4, 0.2));

  const objects = {};
  const group = new THREE.Group();
  group.name = "room";
  group.add(buildShell(kit, objects));
  group.add(buildWindow(kit, objects));
  group.add(buildOutdoors(kit, objects));
  group.add(buildDoor(kit, objects));
  group.add(buildDesk(kit, objects));
  group.add(buildChair(kit, objects));
  group.add(buildKeyRack(kit, objects));
  group.add(buildNotes(kit, objects));
  group.add(buildClock(kit, objects, "clockFace"));
  group.add(buildCalendar(kit, objects));
  group.add(...buildMirror(kit, objects));
  group.add(buildOilLamp(kit, objects));
  group.add(...buildLantern(kit, objects));
  group.updateMatrixWorld(true);

  function setClockTime(hours, minutes) {
    const a = clockHandAngles(hours, minutes);
    objects.clockHourHand.rotation.z = -a.hour;
    objects.clockMinuteHand.rotation.z = -a.minute;
    objects.clock.userData.time = { hours, minutes };
  }
  setClockTime(CLOCK_TIME.hours, CLOCK_TIME.minutes);

  const v = (p) => new THREE.Vector3(...p);
  const rackHooks = objects.keyRack.userData.hooks.map((h) => objects.keyRack.localToWorld(h.local.clone()));
  objects.keyRack.userData.hooks.forEach((h, i) => (h.position = rackHooks[i]));
  const gourdCentre = objectBox(THREE, objects.lanternGourd).getCenter(new THREE.Vector3());
  const anchors = {
    lampFlame: objects.lampFlame.getWorldPosition(new THREE.Vector3()),
    lamp: v(PLACEMENT.oilLamp),
    window: v(WINDOW.centre),
    windowLight: { position: new THREE.Vector3(-0.9, 3.4, -6.5), target: new THREE.Vector3(0.3, 0.9, -0.4) },
    moon: new THREE.Vector3(MOON[0], MOON[1], SKY_PLANE.z),
    rainVolume: new THREE.Box3(new THREE.Vector3(-2.6, -0.6, -7), new THREE.Vector3(2.6, 3.4, -3.35)),
    mirror: new THREE.Vector3(3.4, 1.6, -0.6),
    mirrorGlass: objects.mirrorGlass.getWorldPosition(new THREE.Vector3()),
    mirrorNormal: new THREE.Vector3(-1, 0, 0),
    clock: v(PLACEMENT.clock).setZ(-2.9),
    calendar: objectBox(THREE, objects.calendar).getCenter(new THREE.Vector3()),
    keyRack: v(PLACEMENT.keyRack).setZ(-2.975),
    missingHook: v(MISSING_HOOK_POSITION),
    hooks: rackHooks,
    notes: objectBox(THREE, objects.notes).getCenter(new THREE.Vector3()),
    lantern: gourdCentre,
    lanternBase: v(PLACEMENT.lantern),
    chair: v(PLACEMENT.chair),
    desk: v(DESK.position),
    deskTopY: DESK.top,
    entrance: v(PLACEMENT.entrance),
    heroSlots: Object.fromEntries(Object.entries(HERO_SLOTS).map(([k, p]) => [k, v(p)])),
  };

  // Furniture AABBs for the camera rule (design §3.2); walls, door and window are
  // covered by the room clamp.
  const BOUND_NAMES = ["desk", "chair", "lanternStool", "lantern", "oilLamp", "keyRack", "notes", "clock", "calendar", "mirror"];
  const bounds = BOUND_NAMES.map((name) => ({ name, box: objectBox(THREE, objects[name]) }));
  for (const p of POSTS) {
    bounds.push({ name: `post-${p.name}`, box: new THREE.Box3(new THREE.Vector3(p.x - 0.15, 0, p.z - 0.15), new THREE.Vector3(p.x + 0.15, ROOM.height, p.z + 0.15)) });
  }

  const lantern = kit.mat("lanternSkin");
  const lanternBase = lantern.emissiveIntensity;
  const flame = objects.lampFlame;
  function update(dt, t = 0) {
    const f = 1 + 0.035 * Math.sin(t * 9.1) + 0.02 * Math.sin(t * 23.7 + 1.3);
    flame.scale.set(1 / Math.sqrt(f), f, 1 / Math.sqrt(f));
    lantern.emissiveIntensity = lanternBase * (0.93 + 0.05 * Math.sin(t * 5.3) + 0.02 * Math.sin(t * 13.1 + 0.7));
  }

  function stats() {
    let meshes = 0;
    let triangles = 0;
    let instances = 0;
    const mats = new Set();
    group.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      meshes++;
      mats.add(o.material);
      const g = o.geometry;
      const tri = (g.index ? g.index.count : g.getAttribute("position").count) / 3;
      const n = o.isInstancedMesh ? o.count : 1;
      triangles += tri * n;
      instances += o.isInstancedMesh ? o.count : 0;
    });
    return { drawCalls: meshes, meshes, triangles: Math.round(triangles), instances, materials: mats.size, roomTextures: kit.ownedTextures.size };
  }

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    const geometries = new Set();
    group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      if (o.geometry) geometries.add(o.geometry);
    });
    for (const g of geometries) g.dispose();
    for (const m of kit.variants.values()) m.dispose();
    for (const t of kit.ownedTextures) t.dispose();
    kit.variants.clear();
    kit.ownedTextures.clear();
    if (ownsMaterials) lib.dispose();
  }

  return { group, anchors, bounds, objects, preset: presetName, update, setClockTime, stats, dispose };
}
