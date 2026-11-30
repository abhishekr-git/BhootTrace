// BhootTrace 1.0 — "The Guest Who Never Left": procedural texture pixels.
//
// Seeded noise and one pixel generator per material type, used by
// geometry/textures.js (task 8.2; Requirements 28.7, 60.2–60.7, 60.11).
//
// Pure functions only: no DOM, no THREE and no Math.random. The same
// (name, width, height, seed) always gives the same bytes, whatever was
// generated before, so textures can be built lazily in any order and tested
// in Node.
//
// Each generator returns RGBA byte arrays (Uint8ClampedArray, alpha 255):
//   color  - albedo, sRGB-encoded (tag SRGBColorSpace)
//   data   - R = ambient occlusion, G = roughness, B = metalness: the channels
//            three.js reads for aoMap, roughnessMap and metalnessMap (linear
//            data, tag NoColorSpace)
//   normal - tangent-space normal map, OpenGL convention (green = +V), derived
//            from the generator's height field (tag NoColorSpace)
// The contact shadow returns colour only: black with a radial alpha falloff.
//
// Canvas orientation: row 0 is the top of the canvas, which three.js shows at
// v = 1 (CanvasTexture flipY). On a BoxGeometry +Y face that is the back
// (−Z) edge, so the desk top's front edge is the bottom rows of its canvas.
//
// Scale: every texture covers TEXTURE_SPECS[name].tileMetres of real surface.
// Noise is set in cells per metre and strokes in metres, so the look stays the
// same at every preset size; only the detail changes.

/** Real-world size each texture covers, and whether it repeats seamlessly. */
export const TEXTURE_SPECS = Object.freeze({
  wood: { tileMetres: [0.6, 0.6], tileable: true, aspect: 1, scale: 1,
    about: "dark teak/rosewood: three 20 cm boards across V, grain along U" },
  deskTop: { tileMetres: [2.4, 0.8], tileable: false, aspect: 2, scale: 1,
    about: "one 2.4 x 0.8 m desk top: four boards, worn edges, writing-area wear near the front (bottom rows)" },
  floor: { tileMetres: [1.2, 1.2], tileable: true, aspect: 1, scale: 1,
    about: "aged Kerala terracotta / red-oxide tiles, 4 x 4 tiles of 30 cm" },
  plaster: { tileMetres: [2.0, 2.0], tileable: true, aspect: 1, scale: 1,
    about: "lime plaster wall with damp stains, flaking limewash and hairline cracks" },
  brass: { tileMetres: [0.12, 0.12], tileable: true, aspect: 1, scale: 1,
    about: "tarnished brass: blotchy brown-green tarnish, bright finger wear, fine polishing scratches along U" },
  paper: { tileMetres: [0.24, 0.24], tileable: true, aspect: 1, scale: 1,
    about: "plain aged off-white paper with fibres and foxing" },
  slipPaper: { tileMetres: [0.24, 0.24], tileable: true, aspect: 1, scale: 1,
    about: "registration-slip paper: buff, faint ruling every 8 mm" },
  pagePaper: { tileMetres: [0.24, 0.24], tileable: true, aspect: 1, scale: 1,
    about: "guestbook page paper: cream, aged, faint blue ruling every 10 mm" },
  carbon: { tileMetres: [0.24, 0.24], tileable: true, aspect: 1, scale: 1,
    about: "carbon paper: blue-black waxy coat, rubbed patches, creases" },
  leather: { tileMetres: [0.16, 0.23], tileable: false, aspect: 1, scale: 1,
    about: "one guestbook cover face: pebbled grain, creases, scuffed corners and edges" },
  glass: { tileMetres: [0.25, 0.25], tileable: true, aspect: 1, scale: 1,
    about: "old glass: grime, smudges, fingerprints, dust specks, faint waviness" },
  mirror: { tileMetres: [0.5, 0.8], tileable: false, aspect: 1, scale: 1,
    about: "one 50 x 80 cm mirror glass: silvering with desilvered edges and spots" },
  lacquer: { tileMetres: [0.12, 0.12], tileable: true, aspect: 1, scale: 1,
    about: "black enamel / ebonite: micro-scratches, rubbed brownish patches" },
  ink: { tileMetres: [0.05, 0.05], tileable: true, aspect: 1, scale: 0.5,
    about: "blue-black ink, glossy, with pooling" },
  contactShadow: { tileMetres: [1, 1], tileable: false, aspect: 1, scale: 1, fixed: 256,
    about: "radial soft shadow blob (alpha only), stretched to each object's footprint" },
});

/** Pixel size [width, height] of a texture for a preset's base size (256, 512 or 1024). */
export function textureSize(name, baseSize) {
  const spec = specOf(name);
  if (spec.fixed) return [spec.fixed, spec.fixed];
  const height = Math.max(256, Math.round(baseSize * spec.scale));
  return [height * spec.aspect, height];
}

/** Generate one texture's pixels. Sizes must be at least 8 pixels. */
export function generateTextureData(name, { width, height, seed = 1 }) {
  const spec = specOf(name);
  if (!(width >= 8 && height >= 8 && Number.isInteger(width) && Number.isInteger(height))) {
    throw new RangeError(`texture size must be whole pixels >= 8, got ${width} x ${height}`);
  }
  const c = setup(name, spec, width, height, seed);
  GENERATORS[name](c);
  const out = { name, width, height, tileMetres: spec.tileMetres, tileable: spec.tileable, color: c.color, data: null, normal: null };
  if (name !== "contactShadow") {
    out.data = c.data;
    out.normal = heightToNormal(c.height, width, height, c.relief * c.ppmX, c.relief * c.ppmY, spec.tileable);
  }
  return out;
}

function specOf(name) {
  const spec = Object.prototype.hasOwnProperty.call(TEXTURE_SPECS, name) ? TEXTURE_SPECS[name] : null;
  if (!spec) throw new RangeError(`unknown texture set "${name}"`);
  return spec;
}

// ---------------------------------------------------------------------------
// Seeded randomness and noise

/** FNV-1a hash of a string, as an unsigned 32-bit integer. */
export function hashString(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: a small seeded generator returning numbers in [0, 1). */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Smooth 0→1 ramp between a and b (b may be smaller than a). */
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** 1 inside [b, c], fading to 0 at a and d: a soft band. */
const band = (a, b, c, d, v) => smooth(a, b, v) * (1 - smooth(c, d, v));
const mix = (a, b, t) => a + (b - a) * t;

// Add amp × tileable value noise on a cellsX × cellsY lattice into out.
// Separable: each lattice row is first interpolated across all w columns, so
// every pixel is then one blend between two of those rows.
function addValueNoise(out, w, h, cellsX, cellsY, rng, amp) {
  const lattice = new Float32Array(cellsX * cellsY);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng();
  const x0 = new Int32Array(w);
  const x1 = new Int32Array(w);
  const sx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const g = ((x + 0.5) * cellsX) / w;
    const i = Math.floor(g);
    const f = g - i;
    x0[x] = i % cellsX;
    x1[x] = (i + 1) % cellsX;
    sx[x] = f * f * (3 - 2 * f);
  }
  const rows = new Float32Array(cellsY * w);
  for (let j = 0; j < cellsY; j++) {
    const l = j * cellsX;
    const r = j * w;
    for (let x = 0; x < w; x++) {
      const a = lattice[l + x0[x]];
      rows[r + x] = a + (lattice[l + x1[x]] - a) * sx[x];
    }
  }
  for (let y = 0; y < h; y++) {
    const g = ((y + 0.5) * cellsY) / h;
    const j = Math.floor(g);
    const f = g - j;
    const sy = f * f * (3 - 2 * f);
    const r0 = (j % cellsY) * w;
    const r1 = ((j + 1) % cellsY) * w;
    const row = y * w;
    const k0 = amp * (1 - sy);
    const k1 = amp * sy;
    for (let x = 0; x < w; x++) out[row + x] += k0 * rows[r0 + x] + k1 * rows[r1 + x];
  }
}

/** Stretch a field to exactly [0, 1] (in place). */
function normalise(field) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < field.length; i++) {
    const v = field[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const k = hi > lo ? 1 / (hi - lo) : 0;
  for (let i = 0; i < field.length; i++) field[i] = (field[i] - lo) * k;
  return field;
}

/**
 * Tileable fractal value noise (fBm) in [0, 1]. Each octave doubles the cell
 * count; octaves finer than 2 pixels per cell are skipped. Smooth octaves
 * (cells at least 12 pixels wide) are summed at quarter size and scaled up,
 * which looks the same and costs a sixteenth; only fine octaves run at full
 * size.
 */
export function fbm(w, h, cellsX, cellsY, octaves, gain, seed) {
  const quarter = w >= 64 && h >= 64 && w % 4 === 0 && h % 4 === 0;
  const sw = w >> 2;
  const sh = h >> 2;
  const rng = makeRng(seed);
  let small = null;
  let full = null;
  let amp = 1;
  let cx = cellsX;
  let cy = cellsY;
  for (let o = 0; o < octaves; o++) {
    if (o > 0 && (cx > w / 2 || cy > h / 2)) break;
    if (quarter && cx * 12 <= w && cy * 12 <= h) {
      small ??= new Float32Array(sw * sh);
      addValueNoise(small, sw, sh, cx, cy, rng, amp);
    } else {
      full ??= new Float32Array(w * h);
      addValueNoise(full, w, h, Math.min(cx, w >> 1), Math.min(cy, h >> 1), rng, amp);
    }
    amp *= gain;
    cx *= 2;
    cy *= 2;
  }
  // A smooth-only field is normalised at quarter size; blending keeps it in [0, 1].
  if (!full) return upsample4(normalise(small), sw, sh, new Float32Array(w * h));
  if (small) upsample4(small, sw, sh, full);
  return normalise(full);
}

// Bilinear, wrapping 4x enlargement of a small field, added into out (separable,
// as in addValueNoise).
function upsample4(small, sw, sh, out) {
  const w = sw * 4;
  const h = sh * 4;
  const x0 = new Int32Array(w);
  const x1 = new Int32Array(w);
  const fx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const g = (x + 0.5) / 4 - 0.5;
    const i = Math.floor(g);
    fx[x] = g - i;
    x0[x] = (i + sw) % sw;
    x1[x] = (i + 1) % sw;
  }
  const rows = new Float32Array(sh * w);
  for (let j = 0; j < sh; j++) {
    const l = j * sw;
    const r = j * w;
    for (let x = 0; x < w; x++) {
      const a = small[l + x0[x]];
      rows[r + x] = a + (small[l + x1[x]] - a) * fx[x];
    }
  }
  for (let y = 0; y < h; y++) {
    const g = (y + 0.5) / 4 - 0.5;
    const j = Math.floor(g);
    const fy = g - j;
    const r0 = ((j + sh) % sh) * w;
    const r1 = ((j + 1) % sh) * w;
    const row = y * w;
    for (let x = 0; x < w; x++) out[row + x] += rows[r0 + x] + (rows[r1 + x] - rows[r0 + x]) * fy;
  }
  return out;
}

/** Tileable cellular (Worley) noise: distances to the nearest and second point, in cells. */
export function worley(w, h, cellsX, cellsY, seed) {
  const rng = makeRng(seed);
  const count = cellsX * cellsY;
  const px = new Float32Array(count);
  const py = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    px[i] = 0.15 + 0.7 * rng();
    py[i] = 0.15 + 0.7 * rng();
  }
  const f1 = new Float32Array(w * h);
  const f2 = new Float32Array(w * h);
  // Per column: the position in cells and the three wrapped neighbour columns.
  const gxs = new Float32Array(w);
  const cols = new Int32Array(w * 3);
  for (let x = 0; x < w; x++) {
    const gx = ((x + 0.5) * cellsX) / w;
    const ci = Math.floor(gx);
    gxs[x] = gx - ci; // position inside its own cell
    for (let d = 0; d < 3; d++) cols[x * 3 + d] = (ci + d - 1 + cellsX) % cellsX;
  }
  for (let y = 0; y < h; y++) {
    const gy = ((y + 0.5) * cellsY) / h;
    const cj = Math.floor(gy);
    const fy = gy - cj;
    const rows = [((cj - 1 + cellsY) % cellsY) * cellsX, cj * cellsX, ((cj + 1) % cellsY) * cellsX];
    for (let x = 0; x < w; x++) {
      const fx = gxs[x];
      let d1 = 9;
      let d2 = 9;
      for (let dj = 0; dj < 3; dj++) {
        const rk = rows[dj];
        const oy = dj - 1 - fy;
        for (let di = 0; di < 3; di++) {
          const k = rk + cols[x * 3 + di];
          const ddx = di - 1 + px[k] - fx;
          const ddy = oy + py[k];
          const d = ddx * ddx + ddy * ddy;
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }
      f1[y * w + x] = Math.sqrt(d1);
      f2[y * w + x] = Math.sqrt(d2);
    }
  }
  return { f1, f2 };
}

/** Height field → RGBA normal map. sx, sy convert one height unit per pixel to a slope. */
export function heightToNormal(height, w, h, sx, sy, wrap = true) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const up = y > 0 ? y - 1 : wrap ? h - 1 : 0;
    const down = y < h - 1 ? y + 1 : wrap ? 0 : h - 1;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const left = x > 0 ? x - 1 : wrap ? w - 1 : 0;
      const right = x < w - 1 ? x + 1 : wrap ? 0 : w - 1;
      const dx = (height[row + right] - height[row + left]) * 0.5 * sx;
      // Canvas row y - 1 is higher v, so dh/dv = (up - down) / 2.
      const dy = (height[up * w + x] - height[down * w + x]) * 0.5 * sy;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const o = (row + x) * 4;
      out[o] = (0.5 - 0.5 * dx * inv) * 255;
      out[o + 1] = (0.5 - 0.5 * dy * inv) * 255;
      out[o + 2] = (0.5 + 0.5 * inv) * 255;
      out[o + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Generator context and drawing helpers

function setup(name, spec, w, h, seed) {
  const [mw, mh] = spec.tileMetres;
  const base = (hashString(name) ^ Math.imul(seed | 0, 0x9e3779b1)) >>> 0;
  let stream = 0;
  const nextSeed = () => (base + Math.imul(++stream, 0x85ebca6b)) >>> 0;
  const cells = (count, px) => Math.max(1, Math.min(Math.round(count), px >> 1));
  const n = w * h;
  return {
    w, h, n, spec, mw, mh,
    ppmX: w / mw, // pixels per metre along U
    ppmY: h / mh, // pixels per metre along V
    relief: 0.0003, // metres of relief per height unit (set by each generator)
    rng: makeRng(nextSeed()),
    /** fBm with the given cells per metre along U and V. */
    noise(cpmX, cpmY = cpmX, octaves = 4, gain = 0.5) {
      return fbm(w, h, cells(cpmX * mw, w), cells(cpmY * mh, h), octaves, gain, nextSeed());
    },
    /** fBm whose finest cells are about `px` pixels wide (pixel-level grain). */
    grain(px = 2, octaves = 1) {
      return fbm(w, h, cells(w / px, w), cells(h / px, h), octaves, 0.5, nextSeed());
    },
    worley(cpm) {
      return worley(w, h, cells(cpm * mw, w), cells(cpm * mh, h), nextSeed());
    },
    buffer: () => new Float32Array(n),
    color: new Uint8ClampedArray(n * 4),
    data: new Uint8ClampedArray(n * 4),
    height: new Float32Array(n),
  };
}

// Write v into buf at a pixel (wrapping), keeping the larger value.
function put(buf, w, h, x, y, v) {
  const xw = ((x % w) + w) % w;
  const yw = ((y % h) + h) % h;
  const i = yw * w + xw;
  if (v > buf[i]) buf[i] = v;
}

// Bilinear splat of v at a sub-pixel point.
function deposit(buf, w, h, x, y, v) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  put(buf, w, h, xi, yi, v * (1 - fx) * (1 - fy));
  put(buf, w, h, xi + 1, yi, v * fx * (1 - fy));
  put(buf, w, h, xi, yi + 1, v * (1 - fx) * fy);
  put(buf, w, h, xi + 1, yi + 1, v * fx * fy);
}

// A thin, slightly bent stroke that tapers at both ends. (u, v) in [0, 1),
// angle in radians in metre space, length in metres.
function stroke(c, buf, u, v, angle, lengthM, value, bend = 0) {
  const dxp = Math.cos(angle) * lengthM * c.ppmX;
  const dyp = Math.sin(angle) * lengthM * c.ppmY;
  const lengthPx = Math.hypot(dxp, dyp);
  if (lengthPx < 0.5) return;
  const nx = -dyp / lengthPx;
  const ny = dxp / lengthPx;
  const steps = Math.max(2, Math.ceil(lengthPx * 2));
  const x0 = u * c.w;
  const y0 = v * c.h;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const arc = Math.sin(Math.PI * t);
    const off = bend * lengthPx * arc;
    deposit(buf, c.w, c.h, x0 + dxp * t + nx * off, y0 + dyp * t + ny * off, value * Math.sqrt(arc));
  }
}

/**
 * Scatter scratches. Options: count, min/max length (metres), along (angle of
 * the preferred direction), alongShare (share near that direction), strength
 * range, bend, and accept(u, v) → probability, to keep them in an area.
 */
function scratches(c, buf, { count, minM, maxM, along = 0, alongShare = 0.7, lo = 0.35, hi = 1, bend = 0.08, accept = null }) {
  const { rng } = c;
  for (let k = 0; k < count; k++) {
    let u = rng();
    let v = rng();
    if (accept) {
      let tries = 0;
      while (rng() > accept(u, v) && tries++ < 12) {
        u = rng();
        v = rng();
      }
    }
    const a = rng() < alongShare ? along + (rng() - 0.5) * 0.3 : rng() * Math.PI * 2;
    const len = minM + (maxM - minM) * rng() * rng();
    stroke(c, buf, u, v, a, len, lo + (hi - lo) * rng(), (rng() - 0.5) * bend);
  }
}

// A branching random-walk crack starting at pixel (x, y).
function crack(c, buf, x, y, angle, lengthPx, value, depth = 0) {
  const { rng } = c;
  const steps = Math.ceil(lengthPx);
  let a = angle;
  for (let i = 0; i < steps; i++) {
    a += (rng() - 0.5) * 0.7;
    x += Math.cos(a);
    y += Math.sin(a);
    deposit(buf, c.w, c.h, x, y, value * (1 - (0.6 * i) / steps));
    if (depth < 2 && rng() < 0.02) {
      const turn = (rng() < 0.5 ? -1 : 1) * (0.5 + 0.6 * rng());
      crack(c, buf, x, y, a + turn, lengthPx * (0.25 + 0.3 * rng()), value * 0.75, depth + 1);
    }
  }
}

// A soft round spot (gaussian, irregular edge from `edge` noise) kept with max.
function spot(c, buf, cx, cy, radiusPx, value, edge = null) {
  const r = Math.max(0.6, radiusPx);
  const reach = Math.ceil(r * 2.2);
  for (let yy = -reach; yy <= reach; yy++) {
    for (let xx = -reach; xx <= reach; xx++) {
      const x = Math.round(cx) + xx;
      const y = Math.round(cy) + yy;
      const xw = ((x % c.w) + c.w) % c.w;
      const yw = ((y % c.h) + c.h) % c.h;
      const i = yw * c.w + xw;
      const wobble = edge ? 0.7 + 0.6 * edge[i] : 1;
      const d2 = ((x - cx) ** 2 + (y - cy) ** 2) / (r * r * wobble * wobble);
      const v = value * Math.exp(-2.2 * d2);
      if (v > buf[i]) buf[i] = v;
    }
  }
}

// Write one pixel of every output map.
function write(c, i, r, g, b, ao, rough, metal, height) {
  const o = i * 4;
  const col = c.color;
  col[o] = r;
  col[o + 1] = g;
  col[o + 2] = b;
  col[o + 3] = 255;
  const d = c.data;
  d[o] = clamp01(ao) * 255;
  d[o + 1] = clamp01(rough) * 255;
  d[o + 2] = clamp01(metal) * 255;
  d[o + 3] = 255;
  c.height[i] = height;
}

// Distance in metres from each column (or row) to the nearest texture edge.
function edgeDistances(count, metres) {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    out[i] = Math.min(t, 1 - t) * metres;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Wood: dark teak / rosewood boards (Requirement 60.3)
//
// Each board has a "flow": a smooth vertical offset (warp + broad figure) that
// bends its rings. Fibres, dark streaks and pores are sampled along the same
// flow, so all of them follow one grain direction, as in a real board.

const WOOD_EARLY = [108, 62, 38];
const WOOD_LATE = [54, 28, 18];
const WOOD_STREAK = [32, 17, 13];
const WOOD_RAW = [156, 108, 70];
const WOOD_SCRATCH = [168, 126, 90];

function wood(c, desk) {
  c.relief = 0.003;
  const { w, h, rng, mh } = c;
  const boards = Math.max(1, Math.round(mh / 0.2)); // 20 cm boards across V
  const warp = c.noise(1.5, 10, 4, 0.5); // gentle waviness of the grain lines
  const figure = c.noise(0.8, 3, 3, 0.5); // broad "cathedral" arches
  const ringVar = c.noise(2, 6, 3, 0.5); // uneven ring spacing
  const fibre = c.noise(6, 420, 3, 0.55); // fine streaks along the grain
  const streak = c.noise(1.2, 45, 3, 0.5); // dark rosewood streaks
  const pores = c.noise(90, 1100, 1, 0.5); // pore dashes, long along the grain
  const tone = c.noise(3, 3, 3, 0.5); // broad colour variation
  const wearN = c.noise(3, 3, 4, 0.55); // irregular contact patches and edge wear
  const board = [];
  for (let b = 0; b < boards; b++) {
    board.push({
      shiftX: Math.floor(rng() * w),
      shiftY: rng() * h,
      phase: rng() * 10,
      rings: 60 + 50 * rng(), // latewood lines per metre across the board
      tone: 0.86 + 0.24 * rng(),
      warm: rng() * 2 - 1,
      figure: 0.03 + 0.05 * rng(), // metres of arch displacement
    });
  }
  const scratch = c.buffer();
  // Writing area: a soft ellipse centred left-right, nearer the front edge.
  const areaU = (u) => Math.exp(-(((u - 0.5) / 0.24) ** 2));
  const areaV = (v) => Math.exp(-(((v - 0.66) / 0.28) ** 2));
  scratches(c, scratch, { count: desk ? 240 : 70, minM: 0.008, maxM: 0.12, alongShare: 0.65, lo: 0.25, hi: 0.9 });
  if (desk) scratches(c, scratch, { count: 260, minM: 0.005, maxM: 0.07, alongShare: 0.4, lo: 0.2, hi: 0.7, accept: (u, v) => areaU(u) * areaV(v) });
  const boardPx = h / boards;
  const seamWidth = 1.2 * Math.max(1, c.ppmY / 853);
  const edgeX = edgeDistances(w, c.mw);
  const edgeY = edgeDistances(h, c.mh);
  const areaX = Float32Array.from({ length: w }, (_, x) => areaU((x + 0.5) / w));
  const areaY = Float32Array.from({ length: h }, (_, y) => areaV((y + 0.5) / h));
  // Tea-glass ring on the desk, right of the writing area (6.5 cm across).
  const ringU = 0.83;
  const ringV = 0.6;
  const ringR = 0.0325;
  for (let y = 0; y < h; y++) {
    const b = Math.min(boards - 1, Math.floor(y / boardPx));
    const B = board[b];
    const inBoard = (y + 0.5 - b * boardPx) / boardPx; // 0..1 across this board
    const seamPx = Math.min(inBoard, 1 - inBoard) * boardPx;
    const seam = 1 - smooth(0.3, seamWidth, seamPx);
    const vm = inBoard * (mh / boards);
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      let xs = x + B.shiftX;
      if (xs >= w) xs -= w;
      const j = row + xs;
      const flowM = 0.006 * (warp[j] - 0.5) * 2 + B.figure * (figure[j] - 0.5) * 2;
      // Sample the grain fields along the flow: rows r0/r1 around y + flow.
      const yf = y + B.shiftY + flowM * c.ppmY + h;
      const y0 = Math.floor(yf);
      const fy = yf - y0;
      const r0 = (y0 % h) * w + xs;
      const r1 = ((y0 + 1) % h) * w + xs;
      const t = B.phase + B.rings * (vm + flowM) + 1.2 * (ringVar[j] - 0.5);
      const ring = t - Math.floor(t);
      const late = smooth(0.35, 0.92, ring) * (1 - smooth(0.95, 1, ring));
      const fib = fibre[r0] + (fibre[r1] - fibre[r0]) * fy - 0.5;
      const st = smooth(0.64, 0.86, streak[r0] + (streak[r1] - streak[r0]) * fy) * 0.6;
      const pore = smooth(0.84, 0.96, pores[r0] + (pores[r1] - pores[r0]) * fy) * (0.5 + 0.5 * (1 - late));
      const tn = tone[i] - 0.5;
      const d = clamp01(0.25 + 0.3 * late + 0.55 * fib + 0.22 * tn);
      let r = mix(mix(WOOD_EARLY[0], WOOD_LATE[0], d), WOOD_STREAK[0], st);
      let g = mix(mix(WOOD_EARLY[1], WOOD_LATE[1], d), WOOD_STREAK[1], st);
      let bl = mix(mix(WOOD_EARLY[2], WOOD_LATE[2], d), WOOD_STREAK[2], st);
      const mul = B.tone * (1 - 0.3 * pore) * (1 + 0.1 * tn);
      r *= mul * (1 + 0.05 * B.warm);
      g *= mul;
      bl *= mul * (1 - 0.05 * B.warm);
      // Wear: contact patches everywhere; on the desk also the writing area and edges.
      let patch = smooth(0.62, 0.82, wearN[i]);
      let writing = 0;
      let edge = 0;
      let ringStain = 0;
      if (desk) {
        const ex = edgeX[x];
        const ey = edgeY[y];
        const u = (x + 0.5) / w;
        const v = (y + 0.5) / h;
        writing = clamp01(areaX[x] * areaY[y] * 1.25 + 0.4 * (wearN[i] - 0.5) - 0.15);
        const front = v > 0.5 ? ey * 0.6 : ey; // the front edge (player side) wears most
        edge = 1 - smooth(0.003, 0.03, Math.min(ex, front) + 0.025 * (wearN[i] - 0.5));
        patch *= 0.5;
        const du = ((u - ringU) * c.mw) / ringR;
        const dv = ((v - ringV) * c.mh) / ringR;
        const dist = Math.sqrt(du * du + dv * dv);
        ringStain = band(0.88, 0.95, 1.0, 1.06, dist) * smooth(0.3, 0.6, warp[i]);
      }
      const wearLight = clamp01(0.25 * patch + 0.35 * writing + 0.6 * edge);
      const rawMul = 0.85 + 0.6 * fib;
      r = mix(r, WOOD_RAW[0] * rawMul, wearLight);
      g = mix(g, WOOD_RAW[1] * rawMul, wearLight);
      bl = mix(bl, WOOD_RAW[2] * rawMul, wearLight);
      const s = scratch[i];
      r = mix(r, WOOD_SCRATCH[0], 0.35 * s);
      g = mix(g, WOOD_SCRATCH[1], 0.35 * s);
      bl = mix(bl, WOOD_SCRATCH[2], 0.35 * s);
      const dark = (1 - 0.6 * seam) * (1 - 0.14 * ringStain);
      const rough = 0.46 + 0.07 * (1 - late) + 0.22 * pore + 0.12 * s + 0.35 * seam + 0.06 * tn
        - 0.1 * patch - 0.14 * writing + 0.2 * edge + 0.1 * ringStain;
      const ao = 1 - 0.35 * pore - 0.6 * seam - 0.1 * s;
      const height = 0.5 + 0.08 * late + 0.12 * fib - 0.25 * pore - 0.25 * s - 0.7 * seam - 0.06 * edge;
      write(c, i, r * dark, g * dark, bl * dark, ao, rough, 0, height);
    }
  }
}

// ---------------------------------------------------------------------------
// Floor: aged terracotta / red-oxide tiles (design §10.1 row 2)

const TILE_DEEP = [116, 47, 32];
const TILE_MID = [146, 64, 42];
const TILE_FADED = [166, 100, 74];
const GROUT = [76, 63, 54];
const FLOOR_DIRT = [86, 60, 46];
const CLAY = [178, 106, 72];
const EFFLO = [184, 152, 130];

function floor(c) {
  c.relief = 0.012;
  const { w, h, rng, mw } = c;
  const tiles = Math.max(1, Math.round(mw / 0.3));
  const tileM = mw / tiles;
  const mottle = c.noise(12, 12, 5, 0.55);
  const clay = c.noise(120, 120, 2, 0.5); // fine clay mottling
  const grain = c.grain(2, 2);
  const pitsN = c.grain(1.5, 1);
  const polishN = c.noise(1.6, 1.6, 3, 0.5);
  const dirtN = c.noise(5, 5, 4, 0.55);
  const jitter = c.noise(40, 40, 2, 0.5);
  const effloN = c.noise(3, 3, 4, 0.55);
  const tile = [];
  for (let k = 0; k < tiles * tiles; k++) {
    tile.push({
      tone: 0.3 + 0.4 * rng(), // tiles from one batch: varied, but not a checkerboard
      tiltX: (rng() - 0.5) * 0.12,
      tiltY: (rng() - 0.5) * 0.12,
      lift: (rng() - 0.5) * 0.08,
      polish: 0.4 + 0.6 * rng(),
      chip: rng(),
    });
  }
  const cracks = c.buffer();
  const crackCount = Math.max(1, Math.round(tiles * tiles * 0.14));
  for (let k = 0; k < crackCount; k++) {
    const ti = Math.floor(rng() * tiles);
    const tj = Math.floor(rng() * tiles);
    const x = ((ti + 0.05) * w) / tiles;
    const y = ((tj + 0.2 + 0.6 * rng()) * h) / tiles;
    crack(c, cracks, x, y, (rng() - 0.5) * 0.8, (w / tiles) * (0.5 + 0.5 * rng()), 0.8);
  }
  const groutHalf = 0.0025;
  for (let y = 0; y < h; y++) {
    const ty = ((y + 0.5) * tiles) / h;
    const tj = Math.floor(ty);
    const fv = ty - tj;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const tx = ((x + 0.5) * tiles) / w;
      const ti = Math.floor(tx);
      const fu = tx - ti;
      const T = tile[tj * tiles + ti];
      const eu = Math.min(fu, 1 - fu) * tileM;
      const ev = Math.min(fv, 1 - fv) * tileM;
      const dEdge = Math.min(eu, ev) + 0.0016 * (jitter[i] - 0.5);
      const grout = 1 - smooth(groutHalf - 0.0004, groutHalf + 0.0006, dEdge);
      const bevel = smooth(groutHalf, groutHalf + 0.006, dEdge);
      const cu = Math.max(0, 0.012 - eu);
      const cv = Math.max(0, 0.012 - ev);
      const corner = Math.sqrt(cu * cu + cv * cv) / 0.012;
      const chip = corner > 0.55 && T.chip < 0.35 ? smooth(0.55, 0.8, corner + 0.3 * (jitter[i] - 0.5)) : 0;
      const tone = T.tone;
      const lo = tone < 0.5;
      const k = lo ? tone * 2 : tone * 2 - 1;
      const m = 0.88 + 0.2 * mottle[i] + 0.1 * (clay[i] - 0.5) + 0.06 * (grain[i] - 0.5);
      let r = (lo ? mix(TILE_DEEP[0], TILE_MID[0], k) : mix(TILE_MID[0], TILE_FADED[0], k)) * m;
      let g = (lo ? mix(TILE_DEEP[1], TILE_MID[1], k) : mix(TILE_MID[1], TILE_FADED[1], k)) * m;
      let b = (lo ? mix(TILE_DEEP[2], TILE_MID[2], k) : mix(TILE_MID[2], TILE_FADED[2], k)) * m;
      const polish = smooth(0.4, 0.75, polishN[i]) * T.polish;
      r *= 1 - 0.07 * polish;
      g *= 1 - 0.1 * polish;
      b *= 1 - 0.1 * polish;
      const dirt = clamp01((1 - smooth(0.003, 0.02, dEdge)) * 0.45 + 0.35 * smooth(0.55, 0.85, dirtN[i]) * (1 - polish));
      r = mix(r, FLOOR_DIRT[0], dirt * 0.5);
      g = mix(g, FLOOR_DIRT[1], dirt * 0.5);
      b = mix(b, FLOOR_DIRT[2], dirt * 0.5);
      const efflo = smooth(0.74, 0.88, effloN[i]) * (1 - polish);
      const speck = smooth(0.06, 0.01, pitsN[i]); // pale sand inclusions
      const lift = clamp01(0.22 * efflo + 0.3 * speck);
      r = mix(r, EFFLO[0], lift);
      g = mix(g, EFFLO[1], lift);
      b = mix(b, EFFLO[2], lift);
      const pit = smooth(0.9, 0.97, pitsN[i]);
      r = mix(r, CLAY[0], 0.5 * chip) * (1 - 0.25 * pit);
      g = mix(g, CLAY[1], 0.5 * chip) * (1 - 0.25 * pit);
      b = mix(b, CLAY[2], 0.5 * chip) * (1 - 0.25 * pit);
      const cr = cracks[i] * (1 - grout);
      r *= 1 - 0.45 * cr;
      g *= 1 - 0.45 * cr;
      b *= 1 - 0.45 * cr;
      const gm = 0.85 + 0.3 * grain[i];
      r = mix(r, GROUT[0] * gm, grout);
      g = mix(g, GROUT[1] * gm, grout);
      b = mix(b, GROUT[2] * gm, grout);
      const body = 0.6 + T.lift + T.tiltX * (fu - 0.5) + T.tiltY * (0.5 - fv) + 0.04 * (mottle[i] - 0.5) + 0.03 * (clay[i] - 0.5) + 0.02 * (grain[i] - 0.5);
      const height = mix(0.12 + 0.05 * grain[i], body * (0.75 + 0.25 * bevel) - 0.12 * pit - 0.2 * cr - 0.1 * chip, 1 - grout);
      const rough = mix(0.92, 0.66 + 0.1 * (mottle[i] - 0.5) - 0.3 * polish + 0.15 * dirt + 0.1 * efflo + 0.2 * pit + 0.2 * cr + 0.15 * chip, 1 - grout);
      const ao = mix(0.55, 1 - 0.35 * pit - 0.4 * cr - 0.25 * (1 - bevel), 1 - grout);
      write(c, i, r, g, b, ao, rough, 0, height);
    }
  }
}

// ---------------------------------------------------------------------------
// Plaster: Kerala lime plaster with damp stains and small cracks

const LIME = [218, 208, 184];
const OCHRE = [204, 184, 148];
const DAMP = [182, 168, 138];
const TIDE = [150, 128, 94];
const MOULD = [96, 98, 84];
const UNDERCOAT = [192, 180, 158];

function plaster(c) {
  c.relief = 0.012;
  const { w, h, rng, n } = c;
  const broad = c.noise(0.8, 0.8, 5, 0.55);
  const mid = c.noise(4, 4, 4, 0.5);
  const trowel = c.noise(1.5, 5, 3, 0.5);
  const sand = c.grain(1.5, 2);
  const damp = c.noise(0.9, 0.9, 6, 0.6);
  const ragged = c.noise(30, 30, 3, 0.5);
  const peel = c.noise(4, 4, 4, 0.55);
  const specks = c.grain(2, 1);
  const cracks = c.buffer();
  const count = Math.max(3, Math.round(8 * (n / (512 * 512)) ** 0.25));
  for (let k = 0; k < count; k++) {
    crack(c, cracks, rng() * w, rng() * h, rng() * Math.PI * 2, (40 + 120 * rng()) * (w / 512), 0.8);
  }
  for (let i = 0; i < n; i++) {
    const dv = damp[i] + 0.06 * (ragged[i] - 0.5);
    const s = smooth(0.55, 0.8, dv);
    const tide = band(0.6, 0.62, 0.63, 0.66, dv);
    const pv = peel[i] + 0.05 * (ragged[i] - 0.5);
    const p = smooth(0.8, 0.82, pv);
    const rim = band(0.78, 0.8, 0.805, 0.82, pv);
    const mould = s * smooth(0.86, 0.95, specks[i]);
    const m = 0.94 + 0.12 * broad[i] + 0.05 * (sand[i] - 0.5);
    let r = mix(LIME[0], OCHRE[0], 0.3 * mid[i]) * m;
    let g = mix(LIME[1], OCHRE[1], 0.3 * mid[i]) * m;
    let b = mix(LIME[2], OCHRE[2], 0.3 * mid[i]) * m;
    r = mix(mix(mix(r, DAMP[0], 0.45 * s), TIDE[0], 0.25 * tide), MOULD[0], 0.4 * mould);
    g = mix(mix(mix(g, DAMP[1], 0.45 * s), TIDE[1], 0.25 * tide), MOULD[1], 0.4 * mould);
    b = mix(mix(mix(b, DAMP[2], 0.45 * s), TIDE[2], 0.25 * tide), MOULD[2], 0.4 * mould);
    r = mix(r, UNDERCOAT[0], 0.45 * p);
    g = mix(g, UNDERCOAT[1], 0.45 * p);
    b = mix(b, UNDERCOAT[2], 0.45 * p);
    const cr = cracks[i];
    const dark = 1 - 0.35 * cr;
    const rough = 0.9 + 0.05 * (sand[i] - 0.5) - 0.08 * s + 0.03 * p + 0.05 * cr;
    const ao = 1 - 0.5 * cr - 0.15 * p;
    const height = 0.5 + 0.1 * (mid[i] - 0.5) + 0.08 * (sand[i] - 0.5) + 0.06 * (trowel[i] - 0.5) - 0.05 * p + 0.04 * rim - 0.4 * cr;
    write(c, i, r * dark, g * dark, b * dark, ao, rough, 0, height);
  }
}

// ---------------------------------------------------------------------------
// Brass: tarnish, finger wear and polishing scratches (Requirement 60.4)

const BRASS = [192, 152, 84];
const BRASS_BRIGHT = [228, 196, 130];
const TARNISH = [104, 80, 46];
const PATINA = [90, 98, 64];

function brass(c) {
  c.relief = 0.00035;
  const tarnishN = c.noise(22, 22, 5, 0.55); // blotches a few centimetres across
  const dapple = c.noise(90, 90, 3, 0.5); // finer dappled tarnish
  const ragged = c.noise(300, 300, 2, 0.5); // grainy blotch edges
  const patinaN = c.noise(60, 60, 4, 0.5);
  const wearN = c.noise(10, 10, 4, 0.5);
  const dents = c.noise(15, 15, 3, 0.5);
  const scratch = c.buffer();
  scratches(c, scratch, { count: 280, minM: 0.002, maxM: 0.02, alongShare: 0.7, lo: 0.3, hi: 1, bend: 0.04 });
  const pits = c.buffer(); // small round corrosion pits, 0.1–0.35 mm
  for (let k = 0; k < 160; k++) {
    spot(c, pits, c.rng() * c.w, c.rng() * c.h, (0.0001 + 0.00025 * c.rng()) * c.ppmX, 0.5 + 0.5 * c.rng(), ragged);
  }
  for (let i = 0; i < c.n; i++) {
    const wr = smooth(0.55, 0.78, wearN[i]);
    const edge = 0.18 * (ragged[i] - 0.5);
    let tar = 0.8 * smooth(0.3, 0.8, tarnishN[i] + edge) + 0.25 * smooth(0.45, 0.85, dapple[i] + edge);
    tar = clamp01(tar) * (1 - 0.85 * wr);
    const green = smooth(0.6, 0.85, patinaN[i]) * tar;
    const pit = pits[i] * (0.4 + 0.6 * tar);
    const s = scratch[i];
    let r = mix(BRASS[0], BRASS_BRIGHT[0], 0.8 * wr);
    let g = mix(BRASS[1], BRASS_BRIGHT[1], 0.8 * wr);
    let b = mix(BRASS[2], BRASS_BRIGHT[2], 0.8 * wr);
    const lift = (1 + 0.12 * s) * (1 - 0.35 * pit);
    r = mix(mix(r, TARNISH[0], 0.85 * tar), PATINA[0], 0.6 * green) * lift;
    g = mix(mix(g, TARNISH[1], 0.85 * tar), PATINA[1], 0.6 * green) * lift;
    b = mix(mix(b, TARNISH[2], 0.85 * tar), PATINA[2], 0.6 * green) * lift;
    const rough = Math.min(0.6, Math.max(0.25, 0.28 - 0.03 * wr + 0.3 * tar + 0.07 * s + 0.1 * pit));
    const metal = 1 - 0.15 * tar - 0.12 * green;
    const ao = 1 - 0.3 * tar - 0.3 * pit;
    const height = 0.5 + 0.1 * (dents[i] - 0.5) + 0.06 * tar - 0.3 * s - 0.25 * pit;
    write(c, i, r, g, b, ao, rough, metal, height);
  }
}

// ---------------------------------------------------------------------------
// Paper: fibres, aging and foxing; optional ruling (Requirement 60.5)

const PAPERS = {
  paper: { tint: [236, 230, 214], aged: [222, 208, 174], aging: 0.35, foxing: 18, lines: 0, ink: null },
  slipPaper: { tint: [237, 226, 198], aged: [220, 202, 160], aging: 0.3, foxing: 14, lines: 30, ink: [150, 148, 160] },
  pagePaper: { tint: [233, 222, 194], aged: [214, 192, 146], aging: 0.55, foxing: 34, lines: 24, ink: [128, 146, 178] },
};
const FOXING = [176, 126, 80];

function paper(c, kind) {
  c.relief = 0.0006;
  const P = PAPERS[kind];
  const { w, h, rng } = c;
  const formation = c.noise(70, 70, 4, 0.6); // the cloudy "look-through" of the sheet
  const fine = c.grain(2, 2);
  const aging = c.noise(5, 5, 4, 0.55);
  const cockle = c.noise(8, 8, 3, 0.5);
  const edgeN = c.noise(120, 120, 2, 0.5);
  const fibreLight = c.buffer();
  const fibreDark = c.buffer();
  const fibres = Math.round(1200 * ((w * h) / (512 * 512)) ** 0.5);
  scratches(c, fibreLight, { count: fibres, minM: 0.0008, maxM: 0.004, alongShare: 0, lo: 0.3, hi: 0.8, bend: 0.4 });
  scratches(c, fibreDark, { count: Math.round(fibres * 0.4), minM: 0.0008, maxM: 0.003, alongShare: 0, lo: 0.2, hi: 0.6, bend: 0.4 });
  const fox = c.buffer();
  for (let k = 0; k < P.foxing; k++) {
    const big = rng() < 0.15;
    const radiusM = big ? 0.002 + 0.004 * rng() : 0.0004 + 0.0012 * rng();
    spot(c, fox, rng() * w, rng() * h, radiusM * c.ppmX, (big ? 0.2 : 0.3) + 0.3 * rng(), edgeN);
  }
  const lineSpacing = P.lines ? h / P.lines : 0;
  const lineHalf = Math.max(0.35, 0.00012 * c.ppmY); // 0.25 mm rule
  for (let y = 0; y < h; y++) {
    let rule = 0;
    if (lineSpacing) {
      const pos = (y + 0.5) % lineSpacing;
      const dist = Math.abs(pos - lineSpacing / 2);
      rule = 1 - smooth(lineHalf * 0.5, lineHalf + 0.6, dist);
    }
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const age = P.aging * smooth(0.3, 0.9, aging[i]);
      const m = 0.97 + 0.06 * (formation[i] - 0.5) + 0.03 * (fine[i] - 0.5) + 0.05 * fibreLight[i] - 0.06 * fibreDark[i];
      let r = mix(P.tint[0], P.aged[0], age) * m;
      let g = mix(P.tint[1], P.aged[1], age) * m;
      let b = mix(P.tint[2], P.aged[2], age) * m;
      const f = fox[i];
      r = mix(r, FOXING[0], f);
      g = mix(g, FOXING[1], f);
      b = mix(b, FOXING[2], f);
      let ruleInk = 0;
      if (rule > 0 && P.ink) {
        ruleInk = rule * (0.35 + 0.25 * formation[i]) * (1 - 0.5 * smooth(0.6, 0.9, aging[i]));
        r = mix(r, P.ink[0], ruleInk);
        g = mix(g, P.ink[1], ruleInk);
        b = mix(b, P.ink[2], ruleInk);
      }
      const rough = 0.9 + 0.05 * (fine[i] - 0.5) - 0.1 * ruleInk - 0.03 * fibreLight[i];
      const ao = 1 - 0.08 * fibreDark[i];
      const height = 0.5 + 0.2 * (formation[i] - 0.5) + 0.15 * (fine[i] - 0.5) + 0.25 * fibreLight[i] - 0.1 * fibreDark[i] + 0.3 * (cockle[i] - 0.5);
      write(c, i, r, g, b, ao, rough, 0, height);
    }
  }
}

// ---------------------------------------------------------------------------
// Carbon paper: blue-black waxy coat, rubbed patches and creases

const CARBON = [26, 28, 44];
const CARBON_RUBBED = [56, 60, 82];

function carbon(c) {
  c.relief = 0.0005;
  const { rng } = c;
  const formation = c.noise(70, 70, 4, 0.6);
  const fine = c.grain(2, 2);
  const rub = c.noise(6, 6, 4, 0.55);
  const crumple = c.noise(12, 12, 4, 0.5);
  const creases = c.buffer();
  for (let k = 0; k < 3; k++) {
    stroke(c, creases, rng(), rng(), rng() * Math.PI, 0.2 + 0.15 * rng(), 0.8 + 0.2 * rng(), (rng() - 0.5) * 0.05);
  }
  const marks = c.buffer();
  scratches(c, marks, { count: 90, minM: 0.002, maxM: 0.012, alongShare: 0.5, lo: 0.2, hi: 0.6, bend: 0.3 });
  for (let i = 0; i < c.n; i++) {
    const rb = smooth(0.6, 0.85, rub[i]);
    const cr = creases[i];
    const mk = marks[i];
    const m = 0.92 + 0.16 * (formation[i] - 0.5) + 0.06 * (fine[i] - 0.5);
    const lift = clamp01(0.45 * rb + 0.5 * cr + 0.35 * mk);
    const r = mix(CARBON[0], CARBON_RUBBED[0], lift) * m;
    const g = mix(CARBON[1], CARBON_RUBBED[1], lift) * m;
    const b = mix(CARBON[2], CARBON_RUBBED[2], lift) * m;
    const rough = 0.44 + 0.1 * (formation[i] - 0.5) + 0.18 * rb + 0.12 * cr + 0.1 * mk;
    const ao = 1 - 0.1 * cr;
    const height = 0.5 + 0.12 * (formation[i] - 0.5) + 0.08 * (fine[i] - 0.5) + 0.3 * (crumple[i] - 0.5) + 0.4 * cr - 0.15 * mk;
    write(c, i, r, g, b, ao, rough, 0, height);
  }
}

// ---------------------------------------------------------------------------
// Leather: one guestbook cover face (Requirement 60.6)

const LEATHER = [88, 42, 28];
const LEATHER_SCUFF = [134, 92, 66];

function leather(c) {
  c.relief = 0.0006;
  const { w, h } = c;
  const { f1, f2 } = c.worley(450); // ~2.2 mm pebbles
  const crease = c.noise(40, 40, 3, 0.5);
  const tone = c.noise(8, 8, 4, 0.55);
  const mottle = c.noise(60, 60, 3, 0.5);
  const scuffN = c.noise(80, 80, 3, 0.55);
  const fine = c.grain(1.5, 1);
  const scratch = c.buffer();
  scratches(c, scratch, { count: 40, minM: 0.002, maxM: 0.015, alongShare: 0, lo: 0.2, hi: 0.6, bend: 0.2 });
  const edgeX = edgeDistances(w, c.mw);
  const edgeY = edgeDistances(h, c.mh);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const ey = edgeY[y];
    const cv = Math.max(0, 0.015 - ey);
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const pebble = 1 - smooth(0.0, 0.75, f1[i]);
      const groove = 1 - smooth(0.0, 0.25, f2[i] - f1[i]);
      const ridged = 1 - Math.abs(2 * crease[i] - 1);
      const cr = smooth(0.965, 0.995, ridged);
      const ex = edgeX[x];
      const cu = Math.max(0, 0.015 - ex);
      const corner = Math.sqrt(cu * cu + cv * cv) / 0.015;
      // Scuffs: a ragged 1–4 mm band along the edges, wider at the corners.
      const edge = 1 - smooth(0.0005, 0.003, Math.min(ex, ey) + 0.005 * (scuffN[i] - 0.5));
      const wear = smooth(0.4, 0.75, clamp01(0.8 * edge + 0.9 * corner) * (0.3 + 1.1 * scuffN[i]));
      const s = scratch[i];
      const m = (0.82 + 0.3 * tone[i] + 0.1 * (mottle[i] - 0.5)) * (1 - 0.15 * groove) * (1 + 0.06 * pebble) * (1 - 0.12 * cr) * (1 + 0.04 * (fine[i] - 0.5));
      const lighten = clamp01(0.8 * wear + 0.3 * s);
      const r = mix(LEATHER[0] * m, LEATHER_SCUFF[0], lighten);
      const g = mix(LEATHER[1] * m, LEATHER_SCUFF[1], lighten);
      const b = mix(LEATHER[2] * m, LEATHER_SCUFF[2], lighten);
      const rough = 0.55 + 0.15 * groove - 0.08 * pebble + 0.08 * cr + 0.3 * wear + 0.1 * s;
      const ao = 1 - 0.4 * groove - 0.25 * cr;
      const raw = 0.5 + 0.25 * pebble - 0.3 * groove - 0.25 * cr + 0.05 * (fine[i] - 0.5) - 0.1 * s;
      write(c, i, r, g, b, ao, rough, 0, mix(raw, 0.45, 0.7 * wear));
    }
  }
}

// ---------------------------------------------------------------------------
// Glass: grime, smudges, fingerprints, dust (lens, lamp chimney, window, clock)

const GLASS = [236, 242, 236];
const GRIME = [206, 200, 182];

function glass(c) {
  c.relief = 0.0002;
  const { w, h, rng } = c;
  const grime = c.noise(6, 6, 4, 0.55);
  const smudge = c.noise(14, 14, 5, 0.6);
  const dust = c.grain(2.5, 1);
  const wave = c.noise(5, 5, 3, 0.5);
  const prints = c.buffer();
  const ridgePx = Math.max(3, 0.0005 * c.ppmX); // 0.5 mm ridges, never finer than 3 px
  for (let k = 0; k < 5; k++) {
    const cx = rng() * w;
    const cy = rng() * h;
    const rx = 0.008 * c.ppmX * (0.8 + 0.4 * rng());
    const ry = 0.011 * c.ppmY * (0.8 + 0.4 * rng());
    const reach = Math.ceil(Math.max(rx, ry));
    for (let yy = -reach; yy <= reach; yy++) {
      for (let xx = -reach; xx <= reach; xx++) {
        const d = Math.sqrt((xx / rx) ** 2 + (yy / ry) ** 2);
        if (d >= 1) continue;
        const ridge = 0.5 + 0.5 * Math.sin(((d * Math.max(rx, ry)) / ridgePx) * Math.PI * 2);
        put(prints, w, h, Math.round(cx) + xx, Math.round(cy) + yy, (1 - d * d) * ridge * 0.8);
      }
    }
  }
  for (let i = 0; i < c.n; i++) {
    const gr = 0.3 * smooth(0.5, 0.85, grime[i]);
    const sm = smooth(0.55, 0.85, smudge[i]);
    const ds = smooth(0.9, 0.97, dust[i]);
    const r = mix(GLASS[0], GRIME[0], gr) + 12 * ds;
    const g = mix(GLASS[1], GRIME[1], gr) + 12 * ds;
    const b = mix(GLASS[2], GRIME[2], gr) + 12 * ds;
    const rough = 0.04 + 0.15 * sm + 0.22 * prints[i] + 0.45 * ds + 0.06 * gr;
    write(c, i, r, g, b, 1, rough, 0, 0.5 + 0.5 * (wave[i] - 0.5));
  }
}

// ---------------------------------------------------------------------------
// Mirror: antique silvered glass, desilvered at the edges and in spots

const SILVER = [212, 210, 202];
const DESILVER = [66, 60, 52];
const SILVER_RIM = [128, 104, 72];

function mirror(c) {
  c.relief = 0.0002;
  const { w, h } = c;
  const desilver = c.noise(4, 4, 5, 0.55);
  const ragged = c.noise(120, 120, 3, 0.55);
  const spots = c.noise(60, 60, 2, 0.5);
  const haze = c.noise(2, 2, 3, 0.5);
  const edgeX = edgeDistances(w, c.mw);
  const edgeY = edgeDistances(h, c.mh);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const edge = 1 - smooth(0.005, 0.07, Math.min(edgeX[x], edgeY[y]));
      const field = 0.55 * desilver[i] + 0.6 * edge + 0.3 * (ragged[i] - 0.5);
      const des = Math.max(smooth(0.58, 0.72, field), 0.7 * smooth(0.86, 0.95, spots[i] + 0.15 * (ragged[i] - 0.5)));
      const rim = band(0.52, 0.57, 0.59, 0.63, field);
      const m = 0.95 + 0.1 * haze[i];
      const r = mix(mix(SILVER[0] * m, SILVER_RIM[0], 0.4 * rim), DESILVER[0], des);
      const g = mix(mix(SILVER[1] * m, SILVER_RIM[1], 0.4 * rim), DESILVER[1], des);
      const b = mix(mix(SILVER[2] * m, SILVER_RIM[2], 0.4 * rim), DESILVER[2], des);
      const rough = 0.04 + 0.08 * haze[i] + 0.15 * rim + 0.45 * des;
      write(c, i, r, g, b, 1 - 0.3 * des, rough, 1 - 0.8 * des, 0.5 - 0.3 * des);
    }
  }
}

// ---------------------------------------------------------------------------
// Lacquer: black enamel / ebonite (telephone body, pen barrel, lens handle)

const LACQUER = [21, 19, 18];
const EBONITE_FADED = [58, 42, 30];

function lacquer(c) {
  c.relief = 0.00015;
  const peel = c.grain(6, 2); // orange-peel surface
  const rub = c.noise(20, 20, 4, 0.55);
  const tone = c.noise(4, 4, 3, 0.5);
  const scratch = c.buffer();
  scratches(c, scratch, { count: 320, minM: 0.001, maxM: 0.008, alongShare: 0.3, lo: 0.2, hi: 0.8, bend: 0.15 });
  for (let i = 0; i < c.n; i++) {
    const rb = 0.3 * smooth(0.55, 0.85, rub[i]);
    const s = scratch[i];
    const m = 0.9 + 0.2 * tone[i];
    const r = mix(LACQUER[0], EBONITE_FADED[0], rb) * m + 22 * s;
    const g = mix(LACQUER[1], EBONITE_FADED[1], rb) * m + 20 * s;
    const b = mix(LACQUER[2], EBONITE_FADED[2], rb) * m + 18 * s;
    const rough = 0.2 + 0.15 * rb + 0.15 * s + 0.04 * (peel[i] - 0.5);
    write(c, i, r, g, b, 1, rough, 0, 0.5 + 0.3 * (peel[i] - 0.5) - 0.4 * s);
  }
}

// ---------------------------------------------------------------------------
// Ink: blue-black, glossy, with pooling

const INK = [16, 20, 46];

function ink(c) {
  c.relief = 0.0001;
  const pool = c.noise(60, 60, 4, 0.55);
  const fine = c.grain(2, 1);
  for (let i = 0; i < c.n; i++) {
    const m = 0.8 + 0.4 * pool[i] + 0.06 * (fine[i] - 0.5);
    write(c, i, INK[0] * m, INK[1] * m, INK[2] * m, 1, 0.14 + 0.12 * (1 - pool[i]), 0, pool[i]);
  }
}

// ---------------------------------------------------------------------------
// Contact shadow: black, alpha falling off from the centre (Requirement 60.7)

function contactShadow(c) {
  const { w, h, rng } = c;
  const col = c.color;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = ((x + 0.5) / w) * 2 - 1;
      const dy = ((y + 0.5) / h) * 2 - 1;
      const r = Math.sqrt(dx * dx + dy * dy);
      // Dense core under the contact, long soft tail; zero at the rim.
      const core = 1 - smooth(0, 0.45, r);
      const tail = (1 - smooth(0, 1, r)) ** 1.6;
      const a = clamp01(0.55 * core + 0.6 * tail);
      const o = (y * w + x) * 4;
      col[o] = 0;
      col[o + 1] = 0;
      col[o + 2] = 0;
      col[o + 3] = r >= 1 ? 0 : a * 255 + (rng() - 0.5); // ±0.5 dither against banding
    }
  }
}

const GENERATORS = {
  wood: (c) => wood(c, false),
  deskTop: (c) => wood(c, true),
  floor,
  plaster,
  brass,
  paper: (c) => paper(c, "paper"),
  slipPaper: (c) => paper(c, "slipPaper"),
  pagePaper: (c) => paper(c, "pagePaper"),
  carbon,
  leather,
  glass,
  mirror,
  lacquer,
  ink,
  contactShadow,
};
