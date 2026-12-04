import 'dart:math' as math;
import 'dart:typed_data';

import 'levels.dart';
import 'png.dart';

// The smooth heatmap maths, shared by the 2D map and the live preview. It is
// plain Dart (no dart:ui), so it can run in an isolate and be tested directly.
// The 3D page has the same maths in api/app/static/viewer/heat.mjs; keep the
// ramp stops and the rules below in step with it.
//
// The API sends a plain grid (1 m cells, null = no data, confidence 0..1). The
// picture is made in three steps:
//   1. [upsampleGrid]: bilinear upsampling that never mixes in empty cells.
//   2. [renderHeatRgba]: dBm -> the unified ramp, soft edge, confidence fade.
//   3. [contourSegments]: marching squares, a thin line every few dB.

/// One stop of the colour ramp.
class RampStop {
  const RampStop(this.dbm, this.r, this.g, this.b);
  final int dbm;
  final int r;
  final int g;
  final int b;
}

/// The unified ramp, strong to weak: pale aqua at -30 dBm, teal, green, olive,
/// amber, rose and deep rose at -100 dBm. The stops were interpolated in OKLab
/// and are kept here as a 1 dBm table, the same rows as RAMP_STOPS in
/// api/app/static/viewer/heat.mjs, so linear RGB between rows stays within
/// ΔE 1 of the curve. Values are clamped outside the table. The level colours
/// (good green, weak amber, dead rose) sit on this ramp.
const List<RampStop> rampStops = [
  RampStop(-30, 0xa5, 0xf3, 0xfc), // pale aqua: very strong
  RampStop(-31, 0x9f, 0xf1, 0xf8),
  RampStop(-32, 0x9a, 0xef, 0xf4),
  RampStop(-33, 0x94, 0xed, 0xf0),
  RampStop(-34, 0x8e, 0xeb, 0xed),
  RampStop(-35, 0x88, 0xe9, 0xe9),
  RampStop(-36, 0x81, 0xe8, 0xe5),
  RampStop(-37, 0x7b, 0xe6, 0xe1),
  RampStop(-38, 0x74, 0xe4, 0xdd),
  RampStop(-39, 0x6e, 0xe2, 0xd9),
  RampStop(-40, 0x66, 0xe0, 0xd6),
  RampStop(-41, 0x5f, 0xde, 0xd2),
  RampStop(-42, 0x57, 0xdc, 0xce),
  RampStop(-43, 0x4e, 0xda, 0xca),
  RampStop(-44, 0x45, 0xd8, 0xc6),
  RampStop(-45, 0x3a, 0xd6, 0xc3),
  RampStop(-46, 0x2d, 0xd4, 0xbf), // teal
  RampStop(-47, 0x2b, 0xd3, 0xb8),
  RampStop(-48, 0x2a, 0xd2, 0xb0),
  RampStop(-49, 0x29, 0xd1, 0xa9),
  RampStop(-50, 0x27, 0xcf, 0xa1),
  RampStop(-51, 0x26, 0xce, 0x99),
  RampStop(-52, 0x25, 0xcd, 0x92),
  RampStop(-53, 0x24, 0xcc, 0x8a),
  RampStop(-54, 0x24, 0xca, 0x81),
  RampStop(-55, 0x23, 0xc9, 0x79),
  RampStop(-56, 0x22, 0xc8, 0x70),
  RampStop(-57, 0x22, 0xc6, 0x67),
  RampStop(-58, 0x22, 0xc5, 0x5e), // green (the good colour)
  RampStop(-59, 0x3a, 0xc3, 0x5a),
  RampStop(-60, 0x49, 0xc1, 0x56),
  RampStop(-61, 0x56, 0xbf, 0x52),
  RampStop(-62, 0x61, 0xbd, 0x4e),
  RampStop(-63, 0x6a, 0xbb, 0x49),
  RampStop(-64, 0x73, 0xb9, 0x45),
  RampStop(-65, 0x7b, 0xb7, 0x40),
  RampStop(-66, 0x82, 0xb4, 0x3b),
  RampStop(-67, 0x89, 0xb2, 0x35),
  RampStop(-68, 0x8f, 0xb0, 0x2f), // olive
  RampStop(-69, 0x9e, 0xb2, 0x2e),
  RampStop(-70, 0xac, 0xb4, 0x2d),
  RampStop(-71, 0xb9, 0xb6, 0x2c),
  RampStop(-72, 0xc7, 0xb8, 0x2b),
  RampStop(-73, 0xd4, 0xba, 0x2a),
  RampStop(-74, 0xe1, 0xbc, 0x28),
  RampStop(-75, 0xee, 0xbe, 0x26),
  RampStop(-76, 0xfb, 0xbf, 0x24), // amber (the weak colour)
  RampStop(-77, 0xfb, 0xb9, 0x36),
  RampStop(-78, 0xfc, 0xb3, 0x44),
  RampStop(-79, 0xfc, 0xad, 0x4e),
  RampStop(-80, 0xfc, 0xa7, 0x57),
  RampStop(-81, 0xfc, 0xa1, 0x5f),
  RampStop(-82, 0xfc, 0x9b, 0x66),
  RampStop(-83, 0xfc, 0x94, 0x6c),
  RampStop(-84, 0xfc, 0x8d, 0x72),
  RampStop(-85, 0xfc, 0x87, 0x77),
  RampStop(-86, 0xfc, 0x80, 0x7c),
  RampStop(-87, 0xfb, 0x79, 0x81),
  RampStop(-88, 0xfb, 0x71, 0x85), // rose (the dead colour)
  RampStop(-89, 0xf6, 0x6b, 0x7f),
  RampStop(-90, 0xf1, 0x64, 0x79),
  RampStop(-91, 0xec, 0x5d, 0x72),
  RampStop(-92, 0xe7, 0x57, 0x6c),
  RampStop(-93, 0xe2, 0x50, 0x66),
  RampStop(-94, 0xdd, 0x49, 0x60),
  RampStop(-95, 0xd8, 0x42, 0x5a),
  RampStop(-96, 0xd3, 0x3a, 0x54),
  RampStop(-97, 0xcd, 0x32, 0x4e),
  RampStop(-98, 0xc8, 0x29, 0x48),
  RampStop(-99, 0xc3, 0x1f, 0x42),
  RampStop(-100, 0xbe, 0x12, 0x3c), // deep rose: nothing usable
];

const int rampStrongDbm = -30;
const int rampWeakDbm = -100;

/// Ticks on the legend bar, weak on the left. -80 and -67 are the default
/// dead and good limits.
const List<int> legendTicks = [-100, -90, -80, -67, -50, -30];

const int defaultContourStepDb = 5;
const int defaultUpsample = 6;
const int maxImageSide = 2048;

/// The picture has one blank cell all around the grid, so the edge can fade.
const int padCells = 1;

/// Contour lines are only drawn where the picture is at least this solid.
const double contourMinCoverage = 0.5;

/// [r, g, b] (0-255) of a signal strength in dBm, on the ramp.
List<int> rampColor(double dbm) {
  final first = rampStops.first;
  final last = rampStops.last;
  if (!(dbm < first.dbm)) return [first.r, first.g, first.b];
  if (dbm <= last.dbm) return [last.r, last.g, last.b];
  for (var i = 0; i < rampStops.length - 1; i++) {
    final hi = rampStops[i];
    final lo = rampStops[i + 1];
    if (dbm <= hi.dbm && dbm >= lo.dbm) {
      final t = (hi.dbm - dbm) / (hi.dbm - lo.dbm);
      int mix(int a, int b) => (a + (b - a) * t).round();
      return [mix(hi.r, lo.r), mix(hi.g, lo.g), mix(hi.b, lo.b)];
    }
  }
  return [last.r, last.g, last.b];
}

/// Position of a dBm value along the legend bar: 0 = weakest end (left),
/// 1 = strongest.
double rampFraction(double dbm) =>
    ((dbm - rampWeakDbm) / (rampStrongDbm - rampWeakDbm)).clamp(0.0, 1.0);

double smoothstep(double x) {
  final t = x.clamp(0.0, 1.0);
  return t * t * (3 - 2 * t);
}

/// The upsampling factor actually used: as asked, but the picture stays
/// within [maxSide] pixels on its longest side.
int chooseFactor(
  int cols,
  int rows, {
  int requested = defaultUpsample,
  int maxSide = maxImageSide,
}) {
  final longest = math.max(cols, rows) + 2 * padCells;
  return math.max(1, math.min(requested, maxSide ~/ longest));
}

/// A grid of dBm values: row-major, row 0 = the south row, null = no data.
/// [confidence] (0..1 per cell) may be null, which means full confidence.
class HeatGrid {
  const HeatGrid({
    required this.cols,
    required this.rows,
    required this.values,
    this.confidence,
  });

  final int cols;
  final int rows;
  final List<double?> values;
  final List<double?>? confidence;

  double? at(int col, int row) => values[row * cols + col];
  double confidenceAt(int col, int row) =>
      confidenceOf(confidence?[row * cols + col]);
}

/// A grid turned into a picture (see [upsampleGrid]). Row 0 is the north row.
class HeatField {
  HeatField({
    required this.width,
    required this.height,
    required this.factor,
    required this.value,
    required this.coverage,
    required this.confidence,
  });

  final int width;
  final int height;
  final int factor;

  /// dBm at each pixel, NaN where nothing is near.
  final Float32List value;

  /// 0..1: the share of the four nearest cell centres that have data. It falls
  /// to 0 about one cell away from the data.
  final Float32List coverage;

  /// 0..1, from the confidence of the cells that count.
  final Float32List confidence;
}

/// Bilinear upsampling of [grid] into a picture that covers the grid plus one
/// blank cell on every side: (cols + 2) * factor wide, (rows + 2) * factor
/// tall. Empty cells are left out of the blend (weights are renormalised), so
/// colours never bleed into empty areas and the value never drifts towards
/// zero. The picture's soft edge comes from [HeatField.coverage].
HeatField upsampleGrid(
  HeatGrid grid, {
  int factor = defaultUpsample,
  int maxSide = maxImageSide,
}) {
  final cols = grid.cols, rows = grid.rows;
  final f = chooseFactor(cols, rows, requested: factor, maxSide: maxSide);
  final width = (cols + 2 * padCells) * f;
  final height = (rows + 2 * padCells) * f;
  final value = Float32List(width * height)
    ..fillRange(0, width * height, double.nan);
  final coverage = Float32List(width * height);
  final conf = Float32List(width * height);
  final raw = grid.values;
  for (var py = 0; py < height; py++) {
    final ys = (height - py - 0.5) / f - 0.5; // padded row index, south = 0
    final y0 = ys.floor();
    final ty = ys - y0;
    for (var px = 0; px < width; px++) {
      final xs = (px + 0.5) / f - 0.5;
      final x0 = xs.floor();
      final tx = xs - x0;
      var wsum = 0.0, vsum = 0.0, csum = 0.0;
      for (var dy = 0; dy < 2; dy++) {
        final row = y0 + dy - padCells;
        if (row < 0 || row >= rows) continue;
        final wy = dy == 0 ? 1 - ty : ty;
        for (var dx = 0; dx < 2; dx++) {
          final col = x0 + dx - padCells;
          if (col < 0 || col >= cols) continue;
          final index = row * cols + col;
          final v = raw[index];
          if (v == null || v.isNaN) continue;
          final w = wy * (dx == 0 ? 1 - tx : tx);
          wsum += w;
          vsum += w * v;
          csum += w * confidenceOf(grid.confidence?[index]);
        }
      }
      if (wsum > 1e-6) {
        final i = py * width + px;
        value[i] = vsum / wsum;
        coverage[i] = math.min(1.0, wsum);
        conf[i] = csum / wsum;
      }
    }
  }
  return HeatField(
    width: width,
    height: height,
    factor: f,
    value: value,
    coverage: coverage,
    confidence: conf,
  );
}

/// RGBA bytes of the picture (straight alpha). A pixel is transparent where
/// there is no data or the value is below [minRssi]. Elsewhere its colour is
/// the ramp colour of the value and its opacity is edge softness (coverage,
/// smoothed) x confidence fade x [opacity].
Uint8List renderHeatRgba(
  HeatField field, {
  double minRssi = -100,
  double opacity = 1,
}) {
  final out = Uint8List(field.width * field.height * 4);
  final total = field.width * field.height;
  for (var i = 0; i < total; i++) {
    final v = field.value[i];
    final cover = field.coverage[i];
    if (cover <= 0 || v.isNaN || v < minRssi) continue;
    final share =
        minConfidenceShare + (1 - minConfidenceShare) * field.confidence[i];
    final alpha = smoothstep(cover.toDouble()) * share * opacity;
    final c = rampColor(v);
    out[i * 4] = c[0];
    out[i * 4 + 1] = c[1];
    out[i * 4 + 2] = c[2];
    out[i * 4 + 3] = (255 * alpha.clamp(0.0, 1.0)).round();
  }
  return out;
}

// Marching squares. A cell has corners TL, TR, BR, BL (bits 0..3, set when the
// corner is at or above the level) and edges top=0, right=1, bottom=2,
// left=3. Each case lists the edge pairs a line joins; the two saddles are
// null and settled by the cell's average.
const List<List<List<int>>?> _segments = [
  [],
  [
    [3, 0],
  ],
  [
    [0, 1],
  ],
  [
    [3, 1],
  ],
  [
    [1, 2],
  ],
  null,
  [
    [0, 2],
  ],
  [
    [3, 2],
  ],
  [
    [2, 3],
  ],
  [
    [0, 2],
  ],
  null,
  [
    [1, 2],
  ],
  [
    [3, 1],
  ],
  [
    [0, 1],
  ],
  [
    [3, 0],
  ],
  [],
];

/// Contour lines of the picture at every [step] dB (multiples of the step, so
/// -50, -55 ...). Returns a flat list [x0, y0, x1, y1, ...] in pixel units,
/// y down, where pixel (i, j) has its centre at (i + 0.5, j + 0.5). Lines are
/// only made between pixels that have data, are at least
/// [contourMinCoverage] solid and are not below [minRssi], so there are none
/// in the fade-out or in empty areas.
Float32List contourSegments(
  HeatField field, {
  int step = defaultContourStepDb,
  double minRssi = -100,
}) {
  if (step <= 0) return Float32List(0);
  final width = field.width, height = field.height;
  final value = field.value, coverage = field.coverage;
  bool ok(int i) =>
      coverage[i] >= contourMinCoverage &&
      !value[i].isNaN &&
      value[i] >= minRssi;
  final out = <double>[];
  (double, double) point(
    int edge,
    int x,
    int y,
    double level,
    double vtl,
    double vtr,
    double vbr,
    double vbl,
  ) => switch (edge) {
    0 => (x + 0.5 + (level - vtl) / (vtr - vtl), y + 0.5),
    1 => (x + 1.5, y + 0.5 + (level - vtr) / (vbr - vtr)),
    2 => (x + 0.5 + (level - vbl) / (vbr - vbl), y + 1.5),
    _ => (x + 0.5, y + 0.5 + (level - vtl) / (vbl - vtl)),
  };
  for (var y = 0; y < height - 1; y++) {
    for (var x = 0; x < width - 1; x++) {
      final itl = y * width + x;
      final ibl = itl + width;
      if (!(ok(itl) && ok(itl + 1) && ok(ibl) && ok(ibl + 1))) continue;
      final vtl = value[itl].toDouble();
      final vtr = value[itl + 1].toDouble();
      final vbl = value[ibl].toDouble();
      final vbr = value[ibl + 1].toDouble();
      final lo = math.min(math.min(vtl, vtr), math.min(vbl, vbr));
      final hi = math.max(math.max(vtl, vtr), math.max(vbl, vbr));
      for (
        var level = (lo / step).ceil() * step.toDouble();
        level < hi;
        level += step
      ) {
        if (level <= lo) continue; // a level at the very bottom has no line
        final index =
            (vtl >= level ? 1 : 0) |
            (vtr >= level ? 2 : 0) |
            (vbr >= level ? 4 : 0) |
            (vbl >= level ? 8 : 0);
        var pairs = _segments[index];
        if (pairs == null) {
          final centreHigh = (vtl + vtr + vbr + vbl) / 4 >= level;
          pairs = index == 5
              ? (centreHigh
                    ? const [
                        [0, 1],
                        [3, 2],
                      ]
                    : const [
                        [3, 0],
                        [1, 2],
                      ])
              : (centreHigh
                    ? const [
                        [3, 0],
                        [1, 2],
                      ]
                    : const [
                        [0, 1],
                        [3, 2],
                      ]);
        }
        for (final pair in pairs) {
          final p = point(pair[0], x, y, level, vtl, vtr, vbr, vbl);
          final q = point(pair[1], x, y, level, vtl, vtr, vbr, vbl);
          out.addAll([p.$1, p.$2, q.$1, q.$2]);
        }
      }
    }
  }
  return Float32List.fromList(out);
}

/// Draws [segments] (see [contourSegments]) into [rgba] as thin dark lines,
/// about [lineWidth] pixels wide with soft edges, at [alpha] (0..1).
void drawContours(
  Uint8List rgba,
  int width,
  int height,
  Float32List segments, {
  double lineWidth = 1.2,
  double alpha = 0.8,
}) {
  final half = lineWidth / 2;
  for (var s = 0; s + 3 < segments.length; s += 4) {
    final x0 = segments[s], y0 = segments[s + 1];
    final x1 = segments[s + 2], y1 = segments[s + 3];
    final minX = math.max(0, (math.min(x0, x1) - half - 1).floor());
    final maxX = math.min(width - 1, (math.max(x0, x1) + half + 1).ceil());
    final minY = math.max(0, (math.min(y0, y1) - half - 1).floor());
    final maxY = math.min(height - 1, (math.max(y0, y1) + half + 1).ceil());
    final dx = x1 - x0, dy = y1 - y0;
    final len2 = dx * dx + dy * dy;
    for (var y = minY; y <= maxY; y++) {
      for (var x = minX; x <= maxX; x++) {
        final px = x + 0.5, py = y + 0.5;
        var t = len2 == 0 ? 0.0 : ((px - x0) * dx + (py - y0) * dy) / len2;
        t = t.clamp(0.0, 1.0);
        final cx = x0 + dx * t, cy = y0 + dy * t;
        final dist = math.sqrt((px - cx) * (px - cx) + (py - cy) * (py - cy));
        final cover = (half + 0.5 - dist).clamp(0.0, 1.0);
        if (cover <= 0) continue;
        // Source-over of black at [alpha] x cover onto the pixel.
        final a = alpha * cover;
        final i = (y * width + x) * 4;
        final dstA = rgba[i + 3] / 255;
        final outA = a + dstA * (1 - a);
        if (outA <= 0) continue;
        for (var k = 0; k < 3; k++) {
          rgba[i + k] = (rgba[i + k] * dstA * (1 - a) / outA).round();
        }
        rgba[i + 3] = (outA * 255).round();
      }
    }
  }
}

/// What to draw: a grid and how.
class HeatRequest {
  const HeatRequest({
    required this.grid,
    this.minRssi = -100,
    this.contours = true,
    this.contourStepDb = defaultContourStepDb,
    this.upsample = defaultUpsample,
    this.maxSide = maxImageSide,
  });

  final HeatGrid grid;

  /// Values below this are transparent.
  final double minRssi;
  final bool contours;
  final int contourStepDb;
  final int upsample;
  final int maxSide;
}

/// A finished picture as PNG bytes. The picture covers [HeatGrid] plus
/// [padCells] blank cells on every side.
class HeatImage {
  const HeatImage({
    required this.png,
    required this.width,
    required this.height,
  });

  final Uint8List png;
  final int width;
  final int height;
}

/// Raw RGBA of the picture, contours included. Opacity is not applied: the
/// caller sets that on the widget so a slider does not redraw anything.
({Uint8List rgba, int width, int height}) renderHeatPicture(HeatRequest r) {
  final field = upsampleGrid(r.grid, factor: r.upsample, maxSide: r.maxSide);
  final rgba = renderHeatRgba(field, minRssi: r.minRssi);
  if (r.contours) {
    drawContours(
      rgba,
      field.width,
      field.height,
      contourSegments(field, step: r.contourStepDb, minRssi: r.minRssi),
      lineWidth: math.max(1.2, field.factor * 0.25),
    );
  }
  return (rgba: rgba, width: field.width, height: field.height);
}

/// [renderHeatPicture] encoded as a PNG. A top-level function so it can run
/// in an isolate with `compute`.
HeatImage renderHeatPng(HeatRequest request) {
  final p = renderHeatPicture(request);
  return HeatImage(
    png: encodePng(p.rgba, p.width, p.height),
    width: p.width,
    height: p.height,
  );
}

/// The cell nearest to a point given as fractions of the padded picture
/// (u west to east, v south to north, both 0..1). Points in the blank border
/// give the nearest cell.
({int col, int row}) cellAtPadded(double u, double v, int cols, int rows) => (
  col: ((u * (cols + 2 * padCells)).floor() - padCells).clamp(0, cols - 1),
  row: ((v * (rows + 2 * padCells)).floor() - padCells).clamp(0, rows - 1),
);
