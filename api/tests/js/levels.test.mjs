// Run with: node --test tests/js
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CONFIDENCE_NOTE,
  apConfidenceText,
  isLowConfidence,
  isPositionDetermined,
  POSITION_NOT_DETERMINED,
  ZONE_ALPHA,
  ZONE_HATCH_ALPHA,
  ZONE_HATCH_RGB,
  zoneLegendEntries,
  zonePixels,
  FOOTPRINT_FAIR_ALPHA,
  FOOTPRINT_GOOD_ALPHA,
  LINK_COLORS,
  ROUTER_PALETTE,
  footprintPixels,
  linkText,
  extendedNetworks,
  networkNamed,
  networkFloorOf,
  uniqueNetworkRouters,
  routerRoleText,
  routerColor,
  routerTitle,
  LEVEL_COLORS,
  MIN_CONFIDENCE_SHARE,
  cellAt,
  cellLevels,
  cellPixels,
  confidenceAlpha,
  confidenceOf,
  countLevels,
  dataExtent,
  fadedColor,
  floorElevation,
  formatDbm,
  hexToRgb,
  isUuid,
  LEGEND_STORAGE_KEY,
  NARROW_MAX_PX,
  legendEntries,
  legendStartsOpen,
  levelFor,
  networkLabel,
  parseFragment,
  toLocal,
} from '../../app/static/viewer/levels.mjs';

test('levelFor uses good at or above, dead below', () => {
  assert.equal(levelFor(-67, -67, -80), 'good');
  assert.equal(levelFor(-67.1, -67, -80), 'fair');
  assert.equal(levelFor(-80, -67, -80), 'fair');
  assert.equal(levelFor(-80.1, -67, -80), 'dead');
  assert.equal(levelFor(-60, -55, -75), 'fair');
});

test('legend text comes from the API thresholds', () => {
  const entries = legendEntries({ good_dbm: -55, dead_dbm: -75 });
  assert.deepEqual(
    entries.map((e) => e.level),
    ['good', 'fair', 'dead'],
  );
  assert.equal(entries[0].text, 'Good: -55 dBm or stronger');
  assert.equal(entries[1].text, 'Fair: -75 to -55 dBm');
  assert.equal(entries[2].text, 'Dead zone: weaker than -75 dBm');
  assert.equal(entries[2].color, LEVEL_COLORS.dead);
});

test('cellLevels keeps empty cells empty and counts the rest', () => {
  const levels = cellLevels([-50, null, -70, -90, undefined], {
    good_dbm: -67,
    dead_dbm: -80,
  });
  assert.deepEqual(levels, ['good', null, 'fair', 'dead', null]);
  assert.deepEqual(countLevels(levels), { good: 1, fair: 1, dead: 1 });
});

test('cellPixels paints one RGBA pixel per cell', () => {
  const pixels = cellPixels(['good', null, 'dead'], 200);
  assert.equal(pixels.length, 12);
  assert.deepEqual([...pixels.slice(0, 4)], [...hexToRgb(LEVEL_COLORS.good), 200]);
  assert.deepEqual([...pixels.slice(4, 8)], [0, 0, 0, 0]);
  assert.deepEqual([...pixels.slice(8, 12)], [...hexToRgb(LEVEL_COLORS.dead), 200]);
  assert.deepEqual(hexToRgb('#1d4ed8'), [29, 78, 216]);
});

test('toLocal matches the API projection', () => {
  const origin = toLocal(14.5995, 120.9842, 14.5995, 120.9842);
  assert.deepEqual(origin, { x: 0, y: 0 });
  const north = toLocal(60.00001, 10, 60, 10);
  assert.ok(Math.abs(north.y - 1.11195) < 1e-4);
  const east = toLocal(60, 10.00001, 60, 10);
  assert.ok(Math.abs(east.x - 0.555975) < 1e-4);
});

test('floors are stacked at level x height, stretched for readability', () => {
  assert.equal(floorElevation(0, 3), 0);
  assert.equal(floorElevation(2, 3), 18);
  assert.equal(floorElevation(-1, 3.5, 1), -3.5);
});

test('cellAt maps texture coordinates to cells and clamps the edges', () => {
  assert.deepEqual(cellAt(0.5, 0.5, 4, 2), { col: 2, row: 1, index: 6 });
  assert.deepEqual(cellAt(0, 0, 4, 2), { col: 0, row: 0, index: 0 });
  assert.deepEqual(cellAt(1, 1, 4, 2), { col: 3, row: 1, index: 7 });
  assert.deepEqual(cellAt(-1, 2, 4, 2), { col: 0, row: 1, index: 4 });
});

test('labels', () => {
  assert.equal(formatDbm(-62), '-62 dBm');
  assert.equal(formatDbm(-62.34), '-62.3 dBm');
  assert.equal(networkLabel({ ssid: 'Lab', bssid: 'aa:bb:cc:dd:ee:01' }), 'Lab · aa:bb:cc:dd:ee:01');
  assert.equal(networkLabel({ ssid: '', bssid: 'aa:bb:cc:dd:ee:01' }), '(hidden network) · aa:bb:cc:dd:ee:01');
});

test('fragment settings need a UUID survey id and a token', () => {
  const id = '0b5f6f0e-2b0c-4a0c-9a4e-3f1d2c1b0a99';
  assert.deepEqual(parseFragment(`#survey=${id}&token=abc.def.ghi`), {
    surveyId: id,
    token: 'abc.def.ghi',
  });
  assert.equal(parseFragment(`survey=${id}`), null);
  assert.equal(parseFragment(`#survey=nope&token=abc`), null);
  assert.equal(parseFragment(`#token=abc`), null);
  assert.equal(parseFragment(''), null);
  assert.ok(isUuid(id));
  assert.ok(!isUuid('../etc/passwd'));
  assert.ok(!isUuid(null));
});

test('dataExtent is the block of cells that have data', () => {
  // 4 columns x 3 rows, south row first; data only in the middle.
  const values = [
    null, null, null, null,
    null, -60, null, null,
    null, null, -70, null,
  ];
  assert.deepEqual(dataExtent(values, 4), { col0: 1, col1: 2, row0: 1, row1: 2 });
  assert.deepEqual(dataExtent([-50], 1), { col0: 0, col1: 0, row0: 0, row1: 0 });
  assert.equal(dataExtent([null, undefined, null, null], 2), null);
  assert.equal(dataExtent([], 1), null);
});

test('confidenceOf treats a missing value as full confidence and clamps', () => {
  assert.equal(confidenceOf(undefined), 1);
  assert.equal(confidenceOf(null), 1);
  assert.equal(confidenceOf(Number.NaN), 1);
  assert.equal(confidenceOf('0.2'), 1);
  assert.equal(confidenceOf(0.4), 0.4);
  assert.equal(confidenceOf(-1), 0);
  assert.equal(confidenceOf(7), 1);
});

test('confidenceAlpha fades from full opacity to 30% of it', () => {
  assert.equal(confidenceAlpha(1), 217);
  assert.equal(confidenceAlpha(undefined), 217);
  assert.equal(confidenceAlpha(0), Math.round(217 * MIN_CONFIDENCE_SHARE));
  assert.ok(confidenceAlpha(0.5) > confidenceAlpha(0.1));
  assert.equal(confidenceAlpha(1, 100), 100);
});

test('fadedColor is the level colour at the lowest opacity', () => {
  assert.equal(fadedColor('#f2a900'), 'rgba(242, 169, 0, 0.3)');
  assert.equal(CONFIDENCE_NOTE, 'Faded = few readings');
});

test('the legend starts collapsed on a phone and open on a desktop, unless chosen', () => {
  assert.equal(NARROW_MAX_PX, 600);
  assert.equal(legendStartsOpen(null, 390), false);
  assert.equal(legendStartsOpen(null, 600), false);
  assert.equal(legendStartsOpen(null, 601), true);
  assert.equal(legendStartsOpen(null, 1280), true);
  // What was chosen earlier in the session wins, either way.
  assert.equal(legendStartsOpen('1', 390), true);
  assert.equal(legendStartsOpen('0', 1280), false);
  // Anything else stored is ignored.
  assert.equal(legendStartsOpen('maybe', 390), false);
  assert.equal(LEGEND_STORAGE_KEY, 'signalscape.legend');
});

test('access point confidence text and flag (FR-24, FR-25)', () => {
  const sure = { reading_count: 12, confidence: 0.87, low_confidence: false, spread_m: 6.42 };
  assert.equal(isLowConfidence(sure), false);
  assert.equal(apConfidenceText(sure), 'Confidence 87%: 12 readings · spread 6.4 m');
  const unsure = { reading_count: 3, confidence: 0.1, low_confidence: true, spread_m: 1.2 };
  assert.equal(isLowConfidence(unsure), true);
  assert.equal(apConfidenceText(unsure), 'Low confidence: 3 readings · spread 1.2 m · 10%');
  // processed before v1.1: no rating, drawn as low confidence
  const old = { reading_count: 1, confidence: null, low_confidence: null, spread_m: null };
  assert.equal(isLowConfidence(old), true);
  assert.equal(apConfidenceText(old), 'Low confidence: 1 reading · not rated, process the survey again');
});

test('an access point position is determined only with coordinates and a strong reading', () => {
  assert.equal(POSITION_NOT_DETERMINED, 'Position not determined');
  const placed = { lat: 14.6, lng: 121.0, position_determined: true };
  assert.equal(isPositionDetermined(placed), true);
  const hidden = { lat: 14.6, lng: 121.0, position_determined: false };
  assert.equal(isPositionDetermined(hidden), false);
  const missing = { lat: null, lng: null, position_determined: false };
  assert.equal(isPositionDetermined(missing), false);
  // Older payloads have no flag: coordinates mean it can be plotted.
  assert.equal(isPositionDetermined({ lat: 14.6, lng: 121.0 }), true);
  assert.equal(isPositionDetermined({ lat: null, lng: null }), false);
});

test('zone layer legend ranges follow the thresholds (FR-26)', () => {
  assert.deepEqual(
    zoneLegendEntries({ good_dbm: -60, dead_dbm: -75 }).map((e) => e.text),
    ['Weak: -75 to -60 dBm', 'Dead: below -75 dBm'],
  );
  assert.deepEqual(
    zoneLegendEntries({ good_dbm: -67, dead_dbm: -80 }).map((e) => e.text),
    ['Weak: -80 to -67 dBm', 'Dead: below -80 dBm'],
  );
});

test('zone pixels: weak amber, dead red and hatched, good and empty clear', () => {
  const t = { good_dbm: -60, dead_dbm: -75 };
  const scale = 8;
  // one row: good, weak, dead, no data
  const p = zonePixels([-50, -70, -90, null], 4, 1, t, scale);
  assert.equal(p.width, 32);
  assert.equal(p.height, 8);
  const alpha = (px, py) => p.data[(py * p.width + px) * 4 + 3];
  const rgb = (px, py) => Array.from(p.data.slice((py * p.width + px) * 4, (py * p.width + px) * 4 + 3));
  const fill = Math.round(ZONE_ALPHA * 255);
  const hatch = Math.round(ZONE_HATCH_ALPHA * 255);
  assert.equal(alpha(3, 3), 0); // good
  assert.equal(alpha(27, 3), 0); // no data
  assert.deepEqual(rgb(11, 3), hexToRgb(LEVEL_COLORS.fair));
  const weak = new Set();
  const dead = new Set();
  for (let px = 0; px < 8; px += 1) {
    weak.add(alpha(8 + px, 0));
    dead.add(alpha(16 + px, 0));
  }
  assert.deepEqual([...weak], [fill]);
  assert.deepEqual([...dead].sort(), [fill, hatch].sort());
  assert.deepEqual(rgb(19, 3), hexToRgb(LEVEL_COLORS.dead));
  // The hatch lines are the dark Graphite ground, not the dead colour.
  assert.deepEqual(rgb(18, 0), [...ZONE_HATCH_RGB]);
  assert.equal(alpha(18, 0), hatch);
  // looser thresholds: -70 is good and -90 only weak
  const loose = zonePixels([-50, -70, -90, null], 4, 1, { good_dbm: -72, dead_dbm: -95 }, scale);
  assert.equal(loose.data[(3 * 32 + 11) * 4 + 3], 0);
  assert.deepEqual(Array.from(loose.data.slice((3 * 32 + 19) * 4, (3 * 32 + 19) * 4 + 3)), hexToRgb(LEVEL_COLORS.fair));
});

test('zone pixels: row 0 of the picture is the north row', () => {
  // two rows: south dead, north good
  const p = zonePixels([-90, -50], 1, 2, { good_dbm: -60, dead_dbm: -75 }, 4);
  assert.equal(p.data[(1 * 4 + 1) * 4 + 3], 0); // top (north) is clear
  assert.ok(p.data[(5 * 4 + 1) * 4 + 3] > 0); // bottom (south) is shaded
});

test('level colours are the phone app colours', () => {
  assert.deepEqual({ ...LEVEL_COLORS }, { good: '#22C55E', fair: '#FBBF24', dead: '#FB7185' });
});

test('router colours are not signal colours and repeat (FR-27)', () => {
  const signal = Object.values(LEVEL_COLORS).map((c) => c.toLowerCase());
  for (const color of ROUTER_PALETTE) assert.ok(!signal.includes(color.toLowerCase()));
  assert.equal(routerColor(1), '#3b82f6');
  assert.equal(routerColor(ROUTER_PALETTE.length + 1), routerColor(1));
  assert.equal(routerColor(0), routerColor(1));
  assert.equal(LINK_COLORS.dead, LEVEL_COLORS.dead);
  assert.equal(LINK_COLORS.weak, LEVEL_COLORS.fair);
});

// WCAG relative luminance and contrast ratio.
function luminance(hex) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = hexToRgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
// CIELAB (D65), for a plain colour distance without a colour library.
function lab(hex) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = hexToRgb(hex).map(lin);
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

test('every router colour reads on the dark 3D scene (3:1 or more on #08090B)', () => {
  for (const color of ROUTER_PALETTE) {
    assert.ok(contrast(color, '#08090B') >= 3, `${color} is ${contrast(color, '#08090B').toFixed(2)}:1`);
  }
});

test('router colours stay apart from each other (CIELAB distance 15 or more)', () => {
  for (let i = 0; i < ROUTER_PALETTE.length; i += 1) {
    for (let j = i + 1; j < ROUTER_PALETTE.length; j += 1) {
      const a = lab(ROUTER_PALETTE[i]);
      const b = lab(ROUTER_PALETTE[j]);
      const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      assert.ok(distance >= 15, `${ROUTER_PALETTE[i]} and ${ROUTER_PALETTE[j]} are only ${distance.toFixed(1)} apart`);
    }
  }
});

test('a link with no data is grey, not a router colour', () => {
  assert.ok(!ROUTER_PALETTE.includes(LINK_COLORS.no_data));
});

test('footprint pixels: good stronger than fair, dead and empty clear (FR-28)', () => {
  const t = { good_dbm: -60, dead_dbm: -75 };
  const p = footprintPixels([-50, -70, -90, null], 4, 1, t, '#7c3aed', 2);
  assert.equal(p.width, 8);
  assert.equal(p.height, 2);
  const alpha = (px) => p.data[px * 4 + 3];
  assert.equal(alpha(0), Math.round(FOOTPRINT_GOOD_ALPHA * 255));
  assert.equal(alpha(2), Math.round(FOOTPRINT_FAIR_ALPHA * 255));
  assert.equal(alpha(4), 0);
  assert.equal(alpha(6), 0);
  assert.deepEqual(Array.from(p.data.slice(0, 3)), hexToRgb('#7c3aed'));
  // row 0 of the picture is the north row
  const two = footprintPixels([-90, -50], 1, 2, t, '#7c3aed', 1);
  assert.ok(two.data[3] > 0);
  assert.equal(two.data[7], 0);
});

test('router titles and link texts match the app (FR-27, FR-29)', () => {
  assert.equal(routerTitle({ label: 'Router 1', ssids: ['guest', 'staff'] }), 'Router 1: guest, staff');
  assert.equal(routerTitle({ label: 'Router 2', ssids: [''] }), 'Router 2: (hidden network)');
  assert.equal(routerTitle({ label: 'Router 3', ssids: [] }), 'Router 3: (hidden network)');
  const link = { length_m: 10.4, min_rssi_dbm: -91.2, weak_m: 2, dead_m: 4.2, no_data_m: 0 };
  assert.equal(
    linkText({ ...link, status: 'dead' }, 'Router 1', 'Router 2'),
    'Router 1 → Router 2 · 10 m · dead gap 4 m (weakest -91 dBm)',
  );
  assert.equal(linkText({ ...link, status: 'weak', min_rssi_dbm: null }, 'A', 'B'), 'A → B · 10 m · weak gap 2 m');
  assert.equal(
    linkText({ ...link, status: 'covered', min_rssi_dbm: -55 }, 'A', 'B'),
    'A → B · 10 m · covered all the way (weakest -55 dBm)',
  );
  assert.equal(linkText({ ...link, status: 'no_data' }, 'A', 'B'), 'A → B · 10 m · not walked, no data');
});

test('extended networks list routers with a likely-main estimate', () => {
  const data = {
    extended_networks: [
      {
        ssid: 'staff',
        floors: [
          {
            floor_id: 'f0',
            routers: [
              { router_id: 'r1', number: 1, role: 'likely_main', position_determined: true, lat: 1, lng: 2 },
              { router_id: 'r2', number: 2, role: 'extender', position_determined: false, lat: null, lng: null },
            ],
          },
          {
            floor_id: 'f1',
            routers: [
              { router_id: 'r2', number: 2, role: 'extender', position_determined: false, lat: null, lng: null },
            ],
          },
        ],
      },
    ],
  };
  assert.equal(extendedNetworks(data).length, 1);
  assert.equal(networkNamed(data, 'staff').ssid, 'staff');
  assert.equal(networkNamed(data, 'guest'), null);
  assert.equal(networkFloorOf(networkNamed(data, 'staff'), 'f1').floor_id, 'f1');
  const routers = uniqueNetworkRouters(networkNamed(data, 'staff'));
  assert.deepEqual(
    routers.map((r) => r.router_id),
    ['r1', 'r2'],
  );
  assert.equal(routerRoleText(routers[0]), 'Likely main (estimate)');
  assert.equal(routerRoleText(routers[1]), POSITION_NOT_DETERMINED);
  assert.equal(routerRoleText({ role: 'extender', position_determined: true, lat: 1, lng: 2 }), 'Extender');
});
