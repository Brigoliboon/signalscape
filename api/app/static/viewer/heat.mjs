// Smooth heatmap maths for the 3D coverage page: no DOM, no Three.js, so it can be
// tested with plain Node (see tests/js/heat.test.mjs). The Flutter app has the same
// maths in app/lib/core/heatmap.dart; keep the ramp stops and the rules below in step.
//
// The API still sends a plain grid (1 m cells, null = no data, confidence 0..1).
// This module turns it into a continuous picture:
//   1. upsampleGrid: bilinear upsampling that never mixes in empty cells.
//   2. renderPixels: dBm -> the unified ramp, with soft edges and the confidence fade.
//   3. contourSegments: marching squares, a thin line every few dB or at fixed levels
//      (the good and dead limits).

import { MIN_CONFIDENCE_SHARE, confidenceOf, hexToRgb } from './levels.mjs';

/**
 * The unified ramp, strong to weak: pale aqua at -30 dBm, teal, green (-58),
 * olive, amber (-76), rose (-88) and deep rose at -100 dBm. The stops were
 * interpolated in OKLab and are shipped as a 1 dBm table, the same rows as
 * app/lib/core/heatmap.dart, so linear RGB between rows stays within ΔE 1 of the
 * curve. Values are clamped outside the table. The level colours of the 2D map
 * (good green, weak amber, dead rose) sit on this ramp.
 */
export const RAMP_STOPS = Object.freeze([
  { dbm: -30, color: '#A5F3FC' },
  { dbm: -31, color: '#9FF1F8' },
  { dbm: -32, color: '#9AEFF4' },
  { dbm: -33, color: '#94EDF0' },
  { dbm: -34, color: '#8EEBED' },
  { dbm: -35, color: '#88E9E9' },
  { dbm: -36, color: '#81E8E5' },
  { dbm: -37, color: '#7BE6E1' },
  { dbm: -38, color: '#74E4DD' },
  { dbm: -39, color: '#6EE2D9' },
  { dbm: -40, color: '#66E0D6' },
  { dbm: -41, color: '#5FDED2' },
  { dbm: -42, color: '#57DCCE' },
  { dbm: -43, color: '#4EDACA' },
  { dbm: -44, color: '#45D8C6' },
  { dbm: -45, color: '#3AD6C3' },
  { dbm: -46, color: '#2DD4BF' },
  { dbm: -47, color: '#2BD3B8' },
  { dbm: -48, color: '#2AD2B0' },
  { dbm: -49, color: '#29D1A9' },
  { dbm: -50, color: '#27CFA1' },
  { dbm: -51, color: '#26CE99' },
  { dbm: -52, color: '#25CD92' },
  { dbm: -53, color: '#24CC8A' },
  { dbm: -54, color: '#24CA81' },
  { dbm: -55, color: '#23C979' },
  { dbm: -56, color: '#22C870' },
  { dbm: -57, color: '#22C667' },
  { dbm: -58, color: '#22C55E' },
  { dbm: -59, color: '#3AC35A' },
  { dbm: -60, color: '#49C156' },
  { dbm: -61, color: '#56BF52' },
  { dbm: -62, color: '#61BD4E' },
  { dbm: -63, color: '#6ABB49' },
  { dbm: -64, color: '#73B945' },
  { dbm: -65, color: '#7BB740' },
  { dbm: -66, color: '#82B43B' },
  { dbm: -67, color: '#89B235' },
  { dbm: -68, color: '#8FB02F' },
  { dbm: -69, color: '#9EB22E' },
  { dbm: -70, color: '#ACB42D' },
  { dbm: -71, color: '#B9B62C' },
  { dbm: -72, color: '#C7B82B' },
  { dbm: -73, color: '#D4BA2A' },
  { dbm: -74, color: '#E1BC28' },
  { dbm: -75, color: '#EEBE26' },
  { dbm: -76, color: '#FBBF24' },
  { dbm: -77, color: '#FBB936' },
  { dbm: -78, color: '#FCB344' },
  { dbm: -79, color: '#FCAD4E' },
  { dbm: -80, color: '#FCA757' },
  { dbm: -81, color: '#FCA15F' },
  { dbm: -82, color: '#FC9B66' },
  { dbm: -83, color: '#FC946C' },
  { dbm: -84, color: '#FC8D72' },
  { dbm: -85, color: '#FC8777' },
  { dbm: -86, color: '#FC807C' },
  { dbm: -87, color: '#FB7981' },
  { dbm: -88, color: '#FB7185' },
  { dbm: -89, color: '#F66B7F' },
  { dbm: -90, color: '#F16479' },
  { dbm: -91, color: '#EC5D72' },
  { dbm: -92, color: '#E7576C' },
  { dbm: -93, color: '#E25066' },
  { dbm: -94, color: '#DD4960' },
  { dbm: -95, color: '#D8425A' },
  { dbm: -96, color: '#D33A54' },
  { dbm: -97, color: '#CD324E' },
  { dbm: -98, color: '#C82948' },
  { dbm: -99, color: '#C31F42' },
  { dbm: -100, color: '#BE123C' },
]);

export const RAMP_STRONG_DBM = RAMP_STOPS[0].dbm;
export const RAMP_WEAK_DBM = RAMP_STOPS[RAMP_STOPS.length - 1].dbm;

/** Ticks on the legend bar. */
export const LEGEND_TICKS = Object.freeze([-100, -90, -80, -67, -50, -30]);

export const DEFAULT_CONTOUR_STEP_DB = 5;
export const DEFAULT_UPSAMPLE = 6;
export const MAX_IMAGE_SIDE = 2048;
// The picture has one blank cell all around the grid, so the edge can fade out.
export const PAD_CELLS = 1;
// Contour lines are only drawn where the picture is at least this solid.
export const CONTOUR_MIN_COVERAGE = 0.5;

const STOP_RGB = RAMP_STOPS.map((stop) => hexToRgb(stop.color));

/** [r, g, b] (0-255) of a signal strength in dBm, on the ramp. */
export function rampColor(dbm) {
  if (!(dbm < RAMP_STRONG_DBM)) return STOP_RGB[0].slice();
  if (dbm <= RAMP_WEAK_DBM) return STOP_RGB[STOP_RGB.length - 1].slice();
  for (let i = 0; i < RAMP_STOPS.length - 1; i += 1) {
    const hi = RAMP_STOPS[i].dbm;
    const lo = RAMP_STOPS[i + 1].dbm;
    if (dbm <= hi && dbm >= lo) {
      const t = (hi - dbm) / (hi - lo);
      return STOP_RGB[i].map((c, k) => Math.round(c + (STOP_RGB[i + 1][k] - c) * t));
    }
  }
  return STOP_RGB[STOP_RGB.length - 1].slice();
}

/** Position of a dBm value along the legend bar: 0 = weakest end (left), 1 = strongest. */
export function rampFraction(dbm) {
  const t = (dbm - RAMP_WEAK_DBM) / (RAMP_STRONG_DBM - RAMP_WEAK_DBM);
  return Math.min(1, Math.max(0, t));
}

export function smoothstep(x) {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/** The upsampling factor actually used: as asked, but the picture stays within maxSide. */
export function chooseFactor(cols, rows, requested = DEFAULT_UPSAMPLE, maxSide = MAX_IMAGE_SIDE) {
  const longest = Math.max(cols, rows) + 2 * PAD_CELLS;
  return Math.max(1, Math.min(Math.floor(requested), Math.floor(maxSide / longest)));
}

function isNumber(x) {
  return typeof x === 'number' && !Number.isNaN(x);
}

/**
 * Bilinear upsampling of a grid (values row-major, row 0 = south row, null = no
 * data). The result is a picture in image order (row 0 = north) that covers the grid
 * plus one blank cell on every side:
 *   width  = (cols + 2) * factor, height = (rows + 2) * factor
 *   value[i]     dBm at the pixel, NaN where nothing is near
 *   coverage[i]  0..1, the share of the four nearest cell centres that have data;
 *                it falls to 0 about one cell away from the data
 *   confidence[i] 0..1, from the API confidence of the cells that count
 * Empty cells are left out of the blend (weights are renormalised), so colours never
 * bleed into empty areas and the value never drifts towards zero.
 */
export function upsampleGrid({ values, confidence = null, cols, rows, factor = DEFAULT_UPSAMPLE, maxSide = MAX_IMAGE_SIDE }) {
  const f = chooseFactor(cols, rows, factor, maxSide);
  const width = (cols + 2 * PAD_CELLS) * f;
  const height = (rows + 2 * PAD_CELLS) * f;
  const value = new Float32Array(width * height).fill(Number.NaN);
  const coverage = new Float32Array(width * height);
  const conf = new Float32Array(width * height);
  const sampleCols = new Int32Array(2);
  const weightsX = new Float64Array(2);
  for (let py = 0; py < height; py += 1) {
    const ys = (height - py - 0.5) / f - 0.5; // padded row index, south = 0
    const y0 = Math.floor(ys);
    const ty = ys - y0;
    for (let px = 0; px < width; px += 1) {
      const xs = (px + 0.5) / f - 0.5;
      const x0 = Math.floor(xs);
      const tx = xs - x0;
      sampleCols[0] = x0 - PAD_CELLS;
      sampleCols[1] = x0 + 1 - PAD_CELLS;
      weightsX[0] = 1 - tx;
      weightsX[1] = tx;
      let wsum = 0;
      let vsum = 0;
      let csum = 0;
      for (let dy = 0; dy < 2; dy += 1) {
        const row = y0 + dy - PAD_CELLS;
        if (row < 0 || row >= rows) continue;
        const wy = dy === 0 ? 1 - ty : ty;
        for (let dx = 0; dx < 2; dx += 1) {
          const col = sampleCols[dx];
          if (col < 0 || col >= cols) continue;
          const index = row * cols + col;
          const v = values[index];
          if (!isNumber(v)) continue;
          const w = wy * weightsX[dx];
          wsum += w;
          vsum += w * v;
          csum += w * confidenceOf(confidence ? confidence[index] : 1);
        }
      }
      if (wsum > 1e-6) {
        const i = py * width + px;
        value[i] = vsum / wsum;
        coverage[i] = Math.min(1, wsum);
        conf[i] = csum / wsum;
      }
    }
  }
  return { width, height, factor: f, pad: PAD_CELLS, cols, rows, value, coverage, confidence: conf };
}

/**
 * RGBA bytes of the picture. A pixel is transparent where there is no data or where
 * the value is below minRssi. Elsewhere its colour is the ramp colour of the value,
 * and its opacity is: edge softness (coverage, smoothed) x confidence fade x opacity.
 */
export function renderPixels(field, { minRssi = RAMP_WEAK_DBM, opacity = 1 } = {}) {
  const out = new Uint8ClampedArray(field.width * field.height * 4);
  const total = field.width * field.height;
  for (let i = 0; i < total; i += 1) {
    const v = field.value[i];
    const cover = field.coverage[i];
    if (cover <= 0 || Number.isNaN(v) || v < minRssi) continue;
    const share = MIN_CONFIDENCE_SHARE + (1 - MIN_CONFIDENCE_SHARE) * field.confidence[i];
    const alpha = smoothstep(cover) * share * opacity;
    const [r, g, b] = rampColor(v);
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, alpha)));
  }
  return out;
}

// Marching squares. A cell has corners TL, TR, BR, BL (bits 0..3, set when the corner
// is at or above the level) and edges top=0, right=1, bottom=2, left=3. Each case
// lists the edge pairs a line joins.
const SEGMENTS = [
  [], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], null, [[0, 2]], [[3, 2]],
  [[2, 3]], [[0, 2]], null, [[1, 2]], [[3, 1]], [[0, 1]], [[3, 0]], [],
];

/** Contour levels every `step` dB strictly inside (lo, hi), as the step loop always did. */
function stepLevels(lo, hi, step) {
  const out = [];
  for (let level = Math.ceil(lo / step) * step; level < hi; level += step) out.push(level);
  return out;
}

/**
 * Contour lines of the picture at every `step` dB (multiples of step, so -50, -55 ...),
 * or only at the given `levels` (for example the good and dead limits) when set.
 * Returns a flat Float32Array [x0, y0, x1, y1, ...] in pixel units, y down, where
 * pixel (i, j) has its centre at (i + 0.5, j + 0.5). Lines are only made between
 * pixels that have data, are at least CONTOUR_MIN_COVERAGE solid and are not below
 * minRssi, so there are none in the fade-out or in empty areas.
 */
export function contourSegments(field, { step = DEFAULT_CONTOUR_STEP_DB, minRssi = RAMP_WEAK_DBM, levels = null } = {}) {
  if (!levels && !(step > 0)) return new Float32Array(0);
  const { width, height, value, coverage } = field;
  const ok = (i) => coverage[i] >= CONTOUR_MIN_COVERAGE && !Number.isNaN(value[i]) && value[i] >= minRssi;
  const out = [];
  const point = (edge, x, y, level, vtl, vtr, vbr, vbl) => {
    // Position along the edge where the field crosses the level.
    switch (edge) {
      case 0: return [x + 0.5 + (level - vtl) / (vtr - vtl), y + 0.5];
      case 1: return [x + 1.5, y + 0.5 + (level - vtr) / (vbr - vtr)];
      case 2: return [x + 0.5 + (level - vbl) / (vbr - vbl), y + 1.5];
      default: return [x + 0.5, y + 0.5 + (level - vtl) / (vbl - vtl)];
    }
  };
  for (let y = 0; y < height - 1; y += 1) {
    for (let x = 0; x < width - 1; x += 1) {
      const itl = y * width + x;
      const ibl = itl + width;
      if (!(ok(itl) && ok(itl + 1) && ok(ibl) && ok(ibl + 1))) continue;
      const vtl = value[itl];
      const vtr = value[itl + 1];
      const vbl = value[ibl];
      const vbr = value[ibl + 1];
      const lo = Math.min(vtl, vtr, vbl, vbr);
      const hi = Math.max(vtl, vtr, vbl, vbr);
      const cellLevels = levels ? levels.filter((level) => level > lo && level < hi) : stepLevels(lo, hi, step);
      for (const level of cellLevels) {
        if (level <= lo) continue; // a level at the very bottom or top of a cell has no line
        const index = (vtl >= level ? 1 : 0) | (vtr >= level ? 2 : 0) | (vbr >= level ? 4 : 0) | (vbl >= level ? 8 : 0);
        let pairs = SEGMENTS[index];
        if (pairs === null) {
          const centreHigh = (vtl + vtr + vbr + vbl) / 4 >= level;
          if (index === 5) pairs = centreHigh ? [[0, 1], [3, 2]] : [[3, 0], [1, 2]];
          else pairs = centreHigh ? [[3, 0], [1, 2]] : [[0, 1], [3, 2]];
        }
        for (const [a, b] of pairs) {
          const p = point(a, x, y, level, vtl, vtr, vbr, vbl);
          const q = point(b, x, y, level, vtl, vtr, vbr, vbl);
          out.push(p[0], p[1], q[0], q[1]);
        }
      }
    }
  }
  return Float32Array.from(out);
}

/**
 * The grid cell under a texture coordinate of the picture (u west to east, v south
 * to north, both 0..1 over the padded picture). Points in the blank border give the
 * nearest cell, so a tap just outside the data still reports the nearest value.
 */
export function cellAtPadded(u, v, cols, rows) {
  const col = Math.min(cols - 1, Math.max(0, Math.floor(u * (cols + 2 * PAD_CELLS)) - PAD_CELLS));
  const row = Math.min(rows - 1, Math.max(0, Math.floor(v * (rows + 2 * PAD_CELLS)) - PAD_CELLS));
  return { col, row, index: row * cols + col };
}

/** Text for a slider: "-75 dBm". */
export function dbmText(value) {
  return `${Math.round(value)} dBm`;
}
