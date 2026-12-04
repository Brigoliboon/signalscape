// SignalScape 3D coverage page (FR-16, FR-17, FR-18).
//
// Opened in the app's WebView at /api/viewer/#survey=<id>&token=<jwt>, or started
// with window.signalscapeViewer.start({ surveyId, token }). It reads the finished
// survey from the normal API (summary, coverage, access points, networks, trail) with that
// bearer token and draws the floors stacked, each with its heatmap.
//
// All text from the API (SSIDs and so on) is written with textContent or drawn on a
// canvas, never as HTML.

import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import {
  CONFIDENCE_NOTE,
  apConfidenceText,
  isPositionDetermined,
  POSITION_NOT_DETERMINED,
  LEGEND_STORAGE_KEY,
  LEVEL_COLORS,
  LEVEL_NAMES,
  NARROW_MAX_PX,
  dataExtent,
  fadedColor,
  floorElevation,
  formatDbm,
  isLowConfidence,
  isUuid,
  legendStartsOpen,
  levelFor,
  ZONE_PIXELS_PER_CELL,
  zoneLegendEntries,
  zonePixels,
  FOOTPRINT_PIXELS_PER_CELL,
  LINK_COLORS,
  footprintPixels,
  linkText,
  routerColor,
  routerTitle,
  routerRoleText,
  extendedNetworks,
  networkNamed,
  networkFloorOf,
  uniqueNetworkRouters,
  networkLabel,
  parseFragment,
  toLocal,
} from './levels.mjs';
import {
  DEFAULT_CONTOUR_STEP_DB,
  LEGEND_TICKS,
  PAD_CELLS,
  RAMP_STOPS,
  RAMP_STRONG_DBM,
  RAMP_WEAK_DBM,
  cellAtPadded,
  contourSegments,
  dbmText,
  rampFraction,
  renderPixels,
  upsampleGrid,
} from './heat.mjs';

const PAGE_SIZE = 100;
const MAX_PAGES = 10;
// Access points are coloured by placement confidence (FR-25), never with the
// green, amber or red of signal levels: solid blue when confident, a 40% wireframe
// with a "?" badge when not.
const AP_COLOR = '#60A5FA';
const AP_LOW_OPACITY = 0.55;
const TRAIL_COLOR = '#C4B5FD';
const START_COLOR = '#38BDF8';
const END_COLOR = '#EAF1FB';
// The strong band of the ramp (teal). Only the 3D legend names it; the 2D map is classes only.
const STRONG_DBM = -50;
const STRONG_COLOR = '#2DD4BF';
// Just above the heatmap, which sits at 0.05.
const TRAIL_Y = 0.25;
const TAP_MOVE_PX = 8;

const $ = (id) => document.getElementById(id);
const els = {
  canvas: $('scene'),
  status: $('status'),
  info: $('info'),
  legend: $('legend-list'),
  layersToggle: $('layers-toggle'),
  layersClose: $('layers-close'),
  legendToggle: $('legend-toggle'),
  legendPanel: $('legend-panel'),
  rampMini: $('ramp-mini'),
  layers: $('layers'),
  network: $('network'),
  floorList: $('floor-list'),
  showAps: $('show-aps'),
  showTrail: $('show-trail'),
  zonesToggle: $('zones-toggle'),
  showHeat: $('show-heat'),
  opacity: $('heat-opacity'),
  opacityText: $('heat-opacity-text'),
  minRssi: $('heat-min-rssi'),
  minRssiText: $('heat-min-rssi-text'),
  contours: $('heat-contours'),
  rampBar: $('ramp-bar'),
  rampTicks: $('ramp-ticks'),
  modeCoverage: $('mode-coverage'),
  modeRouters: $('mode-routers'),
  routerSet: $('router-set'),
  routerCount: $('router-count'),
  networkExtended: $('network-extended'),
  routerList: $('router-list'),
  chainList: $('chain-list'),
  showGaps: $('show-gaps'),
};

const state = {
  token: null,
  surveyId: null,
  survey: null,
  thresholds: null,
  floors: [], // top floor first
  accessPoints: [],
  trail: null,
  bssid: '',
  generation: 0,
  // How the heatmap is drawn. Opacity only changes the material; the minimum signal
  // and the contour lines redraw the picture.
  heat: { opacity: 0.9, minRssi: RAMP_WEAK_DBM, contours: true },
  // The dead and weak zone layer (FR-26). On by default, as the v1.0 dead-zone
  // blocks were.
  zones: true,
  // Router coverage mode (FR-27 to FR-29): a separate mode, read on first use.
  mode: 'coverage',
  routers: null,
  selectedSsid: '',
};

let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let root = null;
let groundGrid = null;
let renderQueued = false;
const raycaster = new THREE.Raycaster();

// --- API ---------------------------------------------------------------------

class ApiError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function api(path) {
  const response = await fetch(`/api${path}`, {
    headers: { Authorization: `Bearer ${state.token}`, Accept: 'application/json' },
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw new ApiError(response.status);
  return response.json();
}

async function allPages(path) {
  const joiner = path.includes('?') ? '&' : '?';
  const items = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = await api(`${path}${joiner}page=${page}&page_size=${PAGE_SIZE}`);
    items.push(...data.items);
    if (items.length >= data.total || data.items.length === 0) break;
  }
  return items;
}

function errorText(error) {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Your session has expired. Close this view and open it again.';
    if (error.status === 404) return "This survey was not found, or it isn't shared with you.";
    if (error.status === 409) return "This survey hasn't been processed yet. Complete it and process it first.";
    return `Could not load the coverage (error ${error.status}).`;
  }
  if (error instanceof TypeError) return 'Could not reach the server. Check your connection.';
  return 'Something went wrong while drawing the coverage.';
}

/** The grid of one floor for the chosen network, or null if there is none. */
async function loadGrid(floor, bssid) {
  if (floor.info.cleaned_reading_count === 0) return null;
  const query = bssid ? `&bssid=${encodeURIComponent(bssid)}` : '';
  try {
    return await api(`/surveys/${state.surveyId}/coverage?floor_id=${floor.info.floor_id}${query}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

// --- messages ----------------------------------------------------------------

function showStatus(text, isError = false) {
  els.status.textContent = text;
  els.status.classList.toggle('error', isError);
  els.status.hidden = false;
}

function hideStatus() {
  els.status.hidden = true;
}

function showInfo(text) {
  els.info.textContent = text;
  els.info.hidden = false;
}

// --- three.js scene ----------------------------------------------------------

function ensureRenderer() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x08090b, 1);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5000);
  scene.add(new THREE.AmbientLight(0xffffff, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(30, 80, 40);
  scene.add(sun);
  root = new THREE.Group();
  scene.add(root);

  controls = new OrbitControls(camera, els.canvas);
  controls.screenSpacePanning = true;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.addEventListener('change', requestRender);

  new ResizeObserver(resize).observe(els.canvas);
  window.addEventListener('resize', resize);
  watchTaps();
  resize();
}

function resize() {
  if (!renderer) return;
  const width = Math.max(1, els.canvas.clientWidth);
  const height = Math.max(1, els.canvas.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  // Shift the picture up a little so the layers sheet leaves more of it in view.
  camera.setViewOffset(width, height, 0, height * 0.1, width, height);
  camera.updateProjectionMatrix();
  requestRender();
}

function requestRender() {
  if (renderQueued || !renderer) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    controls.update();
    camera.updateMatrixWorld();
    declutterLabels();
    renderer.render(scene, camera);
  });
}

function disposeGroup(group) {
  group.traverse((object) => {
    if (object.geometry) object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      if (material.map) material.map.dispose();
      material.dispose();
    }
  });
  group.clear();
}

function makeLabel(text, color = '#EAF1FB') {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const font = '600 40px system-ui, sans-serif';
  context.font = font;
  const width = Math.ceil(context.measureText(text).width) + 56;
  canvas.width = width;
  canvas.height = 72;
  context.font = font;
  const r = 20;
  context.beginPath();
  context.roundRect(2, 2, width - 4, 68, r);
  context.fillStyle = 'rgba(15, 17, 20, 0.95)';
  context.fill();
  context.lineWidth = 3;
  context.strokeStyle = '#3a414b';
  context.stroke();
  context.beginPath();
  context.arc(28, 36, 9, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
  context.fillStyle = '#ECEFF3';
  context.textBaseline = 'middle';
  context.fillText(text, 46, 38);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true, fog: false }),
  );
  sprite.userData.aspect = canvas.width / canvas.height;
  sprite.renderOrder = 10;
  return sprite;
}

function gridLayout(grid) {
  const origin = toLocal(grid.origin_lat, grid.origin_lng, state.survey.origin_lat, state.survey.origin_lng);
  const cell = grid.cell_size_m;
  const width = grid.cols * cell;
  const depth = grid.rows * cell;
  return {
    cell,
    width,
    depth,
    west: origin.x,
    south: origin.y,
    centerX: origin.x + width / 2,
    centerZ: -(origin.y + depth / 2), // north is -z
  };
}

function worldUnit() {
  let extent = 20;
  for (const floor of state.floors) {
    const area = floorExtent(floor);
    if (area) extent = Math.max(extent, area.width, area.depth);
  }
  return Math.min(3, Math.max(0.5, extent / 60));
}

/** The block of the floor that holds data, in metres: { west, south, width, depth }. */
function floorExtent(floor) {
  const { layout, baseGrid } = floor;
  if (!layout) return null;
  const block = baseGrid ? dataExtent(baseGrid.values, baseGrid.cols) : null;
  if (!block) return layout;
  const { cell } = layout;
  return {
    west: layout.west + block.col0 * cell,
    south: layout.south + block.row0 * cell,
    width: (block.col1 - block.col0 + 1) * cell,
    depth: (block.row1 - block.row0 + 1) * cell,
  };
}

/** A faint footprint of the cells that have data, instead of a solid rectangle. */
function addFootprint(floor) {
  const { layout, baseGrid } = floor;
  const cells = [];
  baseGrid.values.forEach((value, index) => {
    if (value !== null && value !== undefined) cells.push(index);
  });
  if (cells.length === 0) return;
  const geometry = new THREE.PlaneGeometry(layout.cell, layout.cell);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(
    geometry,
    new THREE.MeshBasicMaterial({ color: 0x161a1f, transparent: true, opacity: 0.94, side: THREE.DoubleSide }),
    cells.length,
  );
  const matrix = new THREE.Matrix4();
  cells.forEach((index, i) => {
    const col = index % baseGrid.cols;
    const row = Math.floor(index / baseGrid.cols);
    matrix.makeTranslation(
      layout.west + (col + 0.5) * layout.cell,
      0,
      -(layout.south + (row + 0.5) * layout.cell),
    );
    mesh.setMatrixAt(i, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.renderOrder = -1;
  floor.group.add(mesh);
  floor.slab = mesh;
}

/** Rebuild everything drawn for one floor: footprint, heatmap, zones, markers. */
function buildFloor(floor) {
  disposeGroup(floor.group);
  floor.heat = null;
  floor.field = null;
  floor.slab = null;
  floor.zoneMesh = null;
  floor.apMeshes = [];
  floor.labels = [];
  floor.trailMeshes = [];
  floor.routerMeshes = null;
  floor.group.position.y = floorElevation(floor.info.floor_level, floor.info.floor_height_m);
  const unit = worldUnit();

  const { layout } = floor;
  if (layout) {
    if (floor.baseGrid) addFootprint(floor);
    const extent = floorExtent(floor);
    const label = makeLabel(`${floor.info.floor_label} (level ${floor.info.floor_level})`);
    const labelHeight = unit * 3;
    label.scale.set(labelHeight * label.userData.aspect, labelHeight, 1);
    label.position.set(
      extent.west + (labelHeight * label.userData.aspect) / 2,
      unit * 1.5,
      -extent.south + labelHeight / 2,
    );
    floor.group.add(label);
    addLabel(floor, label, LABEL_PRIORITY.floor);

    if (floor.grid) addHeatmap(floor, floor.grid);
    addAccessPoints(floor, unit);
  }
  if (state.routers) addRouters(floor, unit);
  addTrail(floor, unit);
  applyVisibility(floor);
}

/**
 * The picture of one floor: the grid upsampled into a smooth field, coloured with the
 * rainbow ramp, with contour lines every few dB drawn on top. It is a canvas texture
 * with linear filtering. Cells without data stay transparent and the edge fades out.
 */
function makeHeatTexture(floor) {
  const grid = floor.grid;
  // The upsampled field depends only on the grid, so it is kept across slider moves.
  if (!floor.field) {
    floor.field = upsampleGrid({
      values: grid.values,
      confidence: grid.confidence,
      cols: grid.cols,
      rows: grid.rows,
    });
  }
  const field = floor.field;
  const canvas = document.createElement('canvas');
  canvas.width = field.width;
  canvas.height = field.height;
  const context = canvas.getContext('2d');
  const { minRssi, contours } = state.heat;
  context.putImageData(new ImageData(renderPixels(field, { minRssi }), field.width, field.height), 0, 0);
  if (contours) {
    const lines = contourSegments(field, { step: DEFAULT_CONTOUR_STEP_DB, minRssi });
    context.strokeStyle = 'rgba(8, 9, 11, 0.40)';
    context.lineWidth = Math.max(1.2, field.factor * 0.25);
    context.lineCap = 'round';
    context.beginPath();
    for (let i = 0; i < lines.length; i += 4) {
      context.moveTo(lines[i], lines[i + 1]);
      context.lineTo(lines[i + 2], lines[i + 3]);
    }
    context.stroke();
  }
  // The two limits that decide good / weak / dead get their own light line, always on.
  if (state.thresholds) {
    const t = state.thresholds;
    const edges = contourSegments(field, { levels: [t.good_dbm, t.dead_dbm], minRssi: -200 });
    const w = Math.max(1.6, field.factor * 0.42);
    for (const [style, width] of [['rgba(8, 9, 11, 0.55)', w + 2], ['rgba(236, 239, 243, 0.95)', w]]) {
      context.strokeStyle = style;
      context.lineWidth = width;
      context.lineCap = 'round';
      context.beginPath();
      for (let i = 0; i < edges.length; i += 4) {
        context.moveTo(edges[i], edges[i + 1]);
        context.lineTo(edges[i + 2], edges[i + 3]);
      }
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Redraw the heat pictures after the minimum signal or the contour toggle changed. */
function refreshCoverageHeat(floor) {
  const mesh = floor.routerMeshes && floor.routerMeshes.coverage;
  if (!mesh) return;
  const savedGrid = floor.grid;
  const savedField = floor.field;
  const savedHeat = floor.heat;
  floor.grid = mesh.userData.coverageGrid;
  floor.field = null;
  floor.heat = null;
  const old = mesh.material.map;
  mesh.material.map = makeHeatTexture(floor);
  mesh.material.needsUpdate = true;
  if (old) old.dispose();
  floor.grid = savedGrid;
  floor.field = savedField;
  floor.heat = savedHeat;
}

function refreshHeat() {
  for (const floor of state.floors) {
    if (floor.heat) {
      const old = floor.heat.material.map;
      floor.heat.material.map = makeHeatTexture(floor);
      floor.heat.material.needsUpdate = true;
      if (old) old.dispose();
    }
    refreshCoverageHeat(floor);
  }
  requestRender();
}

function addHeatmap(floor, grid) {
  const layout = gridLayout(grid);
  // The picture has a blank cell all around, so it is a little larger than the grid.
  const pad = PAD_CELLS * layout.cell;
  const heat = new THREE.Mesh(
    new THREE.PlaneGeometry(layout.width + 2 * pad, layout.depth + 2 * pad),
    new THREE.MeshBasicMaterial({
      map: makeHeatTexture(floor),
      transparent: true,
      opacity: state.heat.opacity,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      side: THREE.DoubleSide,
    }),
  );
  heat.rotation.x = -Math.PI / 2;
  heat.position.set(layout.centerX, 0.05, layout.centerZ);
  heat.renderOrder = 1;
  heat.userData.layout = layout;
  floor.group.add(heat);
  floor.heat = heat;

  addZones(floor, grid, layout);
}

/**
 * The dead and weak zone layer (FR-26): weak cells amber, dead cells red and
 * hatched, at 35%, as a flat picture just above the heatmap. It can be shown with
 * the heatmap or instead of it.
 */
function addZones(floor, grid, layout) {
  const longest = Math.max(grid.cols, grid.rows);
  const scale = Math.max(1, Math.min(ZONE_PIXELS_PER_CELL, Math.floor(2048 / longest)));
  const pixels = zonePixels(grid.values, grid.cols, grid.rows, state.thresholds, scale);
  if (!pixels.data.some((v, i) => i % 4 === 3 && v > 0)) return;
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  canvas.getContext('2d').putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(layout.width, layout.depth),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(layout.centerX, 0.08, layout.centerZ);
  mesh.renderOrder = 1;
  floor.group.add(mesh);
  floor.zoneMesh = mesh;
}

/** A flat picture of an API grid (origin, cell size, cols, rows) at height y. */
function gridPlane(grid, pixels, y) {
  const layout = gridLayout(grid);
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  canvas.getContext('2d').putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(layout.width, layout.depth),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(layout.centerX, y, layout.centerZ);
  mesh.renderOrder = 1;
  return mesh;
}

function pictureScale(grid, most) {
  return Math.max(1, Math.min(most, Math.floor(2048 / Math.max(grid.cols, grid.rows))));
}

/**
 * Router coverage mode of one floor: the selected extended network's heatmap,
 * its likely main and extenders as markers, the MST links coloured by the
 * worst gap on them, and the weak and dead gaps along those links. Reach
 * comes from the heatmap, not per-router footprints.
 */
function selectedNetwork() {
  return networkNamed(state.routers, state.selectedSsid) || extendedNetworks(state.routers)[0] || null;
}

function disposeObject(object, group) {
  if (!object) return;
  group.remove(object);
  object.geometry?.dispose?.();
  const materials = object.material
    ? Array.isArray(object.material)
      ? object.material
      : [object.material]
    : [];
  for (const material of materials) {
    material.map?.dispose?.();
    material.dispose?.();
  }
}

function clearRouters(floor) {
  const meshes = floor.routerMeshes;
  if (!meshes) return;
  for (const item of meshes.footprints || []) disposeObject(item.mesh, floor.group);
  disposeObject(meshes.coverage, floor.group);
  for (const mesh of meshes.gaps || []) disposeObject(mesh, floor.group);
  for (const line of meshes.links || []) disposeObject(line, floor.group);
  for (const marker of meshes.markers || []) disposeObject(marker, floor.group);
  floor.routerMeshes = null;
}

/** The network's coverage heatmap, drawn with the same ramp as coverage mode. */
function addNetworkHeat(floor, grid) {
  const savedGrid = floor.grid;
  const savedField = floor.field;
  const savedHeat = floor.heat;
  floor.grid = grid;
  floor.field = null;
  floor.heat = null;
  const layout = gridLayout(grid);
  const pad = PAD_CELLS * layout.cell;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(layout.width + 2 * pad, layout.depth + 2 * pad),
    new THREE.MeshBasicMaterial({
      map: makeHeatTexture(floor),
      transparent: true,
      opacity: state.heat.opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(layout.centerX, 0.055, layout.centerZ);
  mesh.userData.coverageGrid = grid;
  mesh.userData.layout = layout;
  floor.grid = savedGrid;
  floor.field = savedField;
  floor.heat = savedHeat;
  return mesh;
}

function addRouters(floor, unit) {
  clearRouters(floor);
  const network = selectedNetwork();
  const data = networkFloorOf(network, floor.info.floor_id);
  const meshes = { footprints: [], coverage: null, gaps: [], links: [], markers: [], bodies: [] };
  if (!data) {
    floor.routerMeshes = meshes;
    return;
  }
  const local = (r) => toLocal(r.lat, r.lng, state.survey.origin_lat, state.survey.origin_lng);
  if (data.coverage) {
    const mesh = addNetworkHeat(floor, data.coverage);
    floor.group.add(mesh);
    meshes.coverage = mesh;
  }
  if (data.gaps) {
    const g = data.gaps;
    const mesh = gridPlane(
      g,
      zonePixels(g.values, g.cols, g.rows, state.thresholds, pictureScale(g, ZONE_PIXELS_PER_CELL)),
      0.1,
    );
    floor.group.add(mesh);
    meshes.gaps.push(mesh);
  }
  const byId = new Map((data.routers || []).map((r) => [r.router_id, r]));
  for (const link of data.links || []) {
    const a = byId.get(link.from_router);
    const b = byId.get(link.to_router);
    if (!a || !b || !isPositionDetermined(a) || !isPositionDetermined(b)) continue;
    const pa = local(a);
    const pb = local(b);
    const y = TRAIL_Y + 0.1;
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(pa.x, y, -pa.y),
        new THREE.Vector3(pb.x, y, -pb.y),
      ]),
      link.status === 'covered'
        ? new THREE.LineBasicMaterial({ color: LINK_COLORS.covered })
        : new THREE.LineDashedMaterial({
            color: LINK_COLORS[link.status] || LINK_COLORS.no_data,
            dashSize: unit * 1.2,
            gapSize: unit * 0.7,
          }),
    );
    line.computeLineDistances();
    floor.group.add(line);
    meshes.links.push(line);
  }
  for (const router of data.routers || []) {
    if (!isPositionDetermined(router)) continue;
    const color = routerColor(router.number);
    const at = local(router);
    const low = isLowConfidence(router);
    const marker = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.SphereGeometry(unit * 1.1, 16, 12),
      low
        ? new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: AP_LOW_OPACITY })
        : new THREE.MeshLambertMaterial({ color }),
    );
    body.position.y = unit * 3;
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(unit * 0.08, unit * 0.08, unit * 3, 6),
      new THREE.MeshBasicMaterial({ color }),
    );
    pole.position.y = unit * 1.5;
    const name = makeLabel(low ? `${router.label} ?` : router.label, color);
    const nameHeight = unit * 2.6;
    name.scale.set(nameHeight * name.userData.aspect, nameHeight, 1);
    name.position.y = unit * 5.6;
    marker.add(body, pole, name);
    marker.position.set(at.x, 0, -at.y);
    body.userData.router = router;
    floor.group.add(marker);
    meshes.markers.push(marker);
    meshes.bodies.push(body);
  }
  floor.routerMeshes = meshes;
}

// Access points closer than this are drawn as one marker (one router, several BSSIDs).
const CLUSTER_M = 3;

/** Group access points that sit within CLUSTER_M of each other (same router, several BSSIDs). */
function clusterAccessPoints(list) {
  const clusters = [];
  for (const ap of list) {
    const local = toLocal(ap.lat, ap.lng, state.survey.origin_lat, state.survey.origin_lng);
    const hit = clusters.find((c) => Math.hypot(c.x - local.x, c.y - local.y) <= CLUSTER_M);
    if (hit) {
      hit.members.push(ap);
      hit.x = (hit.x * (hit.members.length - 1) + local.x) / hit.members.length;
      hit.y = (hit.y * (hit.members.length - 1) + local.y) / hit.members.length;
    } else {
      clusters.push({ x: local.x, y: local.y, members: [ap] });
    }
  }
  return clusters;
}

function addAccessPoints(floor, unit) {
  const list = state.accessPoints.filter((ap) => ap.floor_id === floor.info.floor_id && isPositionDetermined(ap));
  for (const cluster of clusterAccessPoints(list)) {
    const members = cluster.members.slice().sort((a, b) => b.max_rssi_dbm - a.max_rssi_dbm);
    const ap = members[0];
    ap.cluster = members;
    const low = members.every((m) => isLowConfidence(m));
    const marker = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.OctahedronGeometry(unit * 1.3),
      low
        ? new THREE.MeshBasicMaterial({ color: AP_COLOR, wireframe: true, transparent: true, opacity: AP_LOW_OPACITY })
        : new THREE.MeshLambertMaterial({ color: AP_COLOR, emissive: AP_COLOR, emissiveIntensity: 0.35 }),
    );
    body.position.y = unit * 3;
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(unit * 0.08, unit * 0.08, unit * 3, 6),
      new THREE.MeshBasicMaterial({ color: AP_COLOR, transparent: low, opacity: low ? AP_LOW_OPACITY : 1 }),
    );
    pole.position.y = unit * 1.5;
    const first = ap.ssid && ap.ssid.length > 0 ? ap.ssid : '(hidden)';
    const text = members.length > 1 ? `${first} +${members.length - 1}` : first;
    const name = makeLabel(low ? `${text} ?` : text, AP_COLOR);
    const nameHeight = unit * 2.2;
    name.scale.set(nameHeight * name.userData.aspect, nameHeight, 1);
    name.position.y = unit * 5.8;
    marker.add(body, pole, name);
    marker.position.set(cluster.x, 0, -cluster.y);
    body.userData.accessPoint = ap;
    floor.group.add(marker);
    floor.apMeshes.push({ marker, body, ap });
    // Confident, busy and strong access points keep their label first.
    addLabel(floor, name, (low ? 0 : 100) + members.length * 10 + (ap.max_rssi_dbm + 100) / 10, true);
  }
}

// Labels are sprites that always face the camera, so they can sit on top of each
// other. Before each frame they are placed greedily, highest priority first, and a
// label that would overlap one already placed is hidden. The walk's Start and End
// come first, then floor names, then access points (at most MAX_AP_LABELS of them).
const LABEL_PAD_PX = 8;
const MAX_AP_LABELS = 8;
const LABEL_PRIORITY = Object.freeze({ endpoint: 1000, floor: 500 });

function addLabel(floor, sprite, priority, capped = false) {
  floor.labels.push({ sprite, priority, capped });
}

/** True when the object and every parent above it is visible. */
function shownInScene(object) {
  for (let node = object; node; node = node.parent) if (!node.visible) return false;
  return true;
}

function declutterLabels() {
  const size = renderer.getSize(new THREE.Vector2());
  const at = new THREE.Vector3();
  const pxPerUnit = size.y / (2 * Math.tan((camera.fov * Math.PI) / 360));
  const items = [];
  for (const floor of state.floors) {
    for (const label of floor.labels || []) {
      if (!label.sprite.parent || !shownInScene(label.sprite.parent)) continue;
      label.sprite.getWorldPosition(at);
      const scale = pxPerUnit / Math.max(at.distanceTo(camera.position), 1e-6);
      const w = label.sprite.scale.x * scale;
      const h = label.sprite.scale.y * scale;
      at.project(camera);
      items.push({
        label,
        x: (at.x * 0.5 + 0.5) * size.x,
        y: (-at.y * 0.5 + 0.5) * size.y,
        w,
        h,
        behind: at.z > 1,
      });
    }
  }
  items.sort((a, b) => b.label.priority - a.label.priority);
  const placed = [];
  let apShown = 0;
  for (const item of items) {
    const box = {
      x0: item.x - item.w / 2 - LABEL_PAD_PX,
      x1: item.x + item.w / 2 + LABEL_PAD_PX,
      y0: item.y - item.h / 2 - LABEL_PAD_PX,
      y1: item.y + item.h / 2 + LABEL_PAD_PX,
    };
    const clash = placed.some((o) => box.x0 < o.x1 && box.x1 > o.x0 && box.y0 < o.y1 && box.y1 > o.y0);
    const show = !item.behind && !clash && (!item.label.capped || apShown < MAX_AP_LABELS);
    item.label.sprite.visible = show;
    if (show) {
      placed.push(box);
      if (item.label.capped) apShown += 1;
    }
  }
}

/** A marker on a pole with a label: the start or the end of the walk. */
function addEndMarker(floor, point, text, color, shape, unit) {
  const marker = new THREE.Group();
  const material = new THREE.MeshLambertMaterial({ color });
  const body = new THREE.Mesh(
    shape === 'cone' ? new THREE.ConeGeometry(unit * 1.1, unit * 2.2, 16) : new THREE.SphereGeometry(unit * 1.1, 16, 12),
    material,
  );
  body.position.y = unit * 3.2;
  if (shape === 'cone') body.rotation.x = Math.PI; // point down at the spot
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(unit * 0.08, unit * 0.08, unit * 3, 6),
    new THREE.MeshBasicMaterial({ color }),
  );
  pole.position.y = unit * 1.5;
  const name = makeLabel(text, color);
  const nameHeight = unit * 2.6;
  name.scale.set(nameHeight * name.userData.aspect, nameHeight, 1);
  name.position.y = unit * 6;
  marker.add(body, pole, name);
  addLabel(floor, name, LABEL_PRIORITY.endpoint);
  marker.position.set(point.x, TRAIL_Y, point.z);
  floor.group.add(marker);
  floor.trailMeshes.push(marker);
}

/** The walked path of one floor: a line, a dot at every scan, a start and an end. */
function addTrail(floor, unit) {
  const points = floor.trailPoints;
  if (!points || points.length === 0) return;
  const dots = points.filter((p) => p.kind !== 'start');
  if (points.length > 1) {
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(p.x, TRAIL_Y, p.z))),
      new THREE.LineBasicMaterial({ color: TRAIL_COLOR }),
    );
    floor.group.add(line);
    floor.trailMeshes.push(line);
  }
  if (dots.length > 0) {
    const mesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(unit * 0.4, 8, 6),
      new THREE.MeshBasicMaterial({ color: TRAIL_COLOR }),
      dots.length,
    );
    const matrix = new THREE.Matrix4();
    dots.forEach((p, i) => {
      matrix.makeTranslation(p.x, TRAIL_Y, p.z);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    floor.group.add(mesh);
    floor.trailMeshes.push(mesh);
  }
  const { start, end } = state.trail;
  if (start && start.floor_id === floor.info.floor_id) {
    addEndMarker(floor, points[0], 'Start', START_COLOR, 'sphere', unit);
  }
  if (end && end.floor_id === floor.info.floor_id) {
    addEndMarker(floor, points[points.length - 1], 'End', END_COLOR, 'cone', unit);
  }
}

/** Trail points of a floor as scene positions (x east, z south). */
function trailPointsOf(floor) {
  const trailFloor = state.trail && state.trail.floors.find((f) => f.floor_id === floor.info.floor_id);
  if (!trailFloor) return [];
  return trailFloor.points.map((p) => {
    const local = toLocal(p.lat, p.lng, state.survey.origin_lat, state.survey.origin_lng);
    return { x: local.x, z: -local.y, kind: p.kind };
  });
}

function applyVisibility(floor) {
  const routerMode = state.mode === 'routers';
  for (const object of floor.trailMeshes || []) object.visible = els.showTrail.checked;
  floor.group.visible = floor.visible;
  if (floor.zoneMesh) floor.zoneMesh.visible = state.zones && !routerMode;
  if (floor.heat) floor.heat.visible = els.showHeat.checked && !routerMode;
  for (const item of floor.apMeshes) {
    item.marker.visible =
      !routerMode && els.showAps.checked && (!state.bssid || item.ap.bssid === state.bssid);
  }
  const routers = floor.routerMeshes;
  if (routers) {
    for (const item of routers.footprints || []) item.mesh.visible = false;
    if (routers.coverage) routers.coverage.visible = routerMode;
    for (const mesh of routers.gaps) mesh.visible = routerMode && els.showGaps.checked;
    for (const line of routers.links) line.visible = routerMode;
    for (const marker of routers.markers) marker.visible = routerMode;
  }
}

function applyAllVisibility() {
  state.floors.forEach(applyVisibility);
  requestRender();
}

function frameScene() {
  const box = new THREE.Box3();
  for (const floor of state.floors) {
    const y = floor.group.position.y;
    const extent = floorExtent(floor);
    if (extent) {
      const { west, south, width, depth } = extent;
      box.expandByPoint(new THREE.Vector3(west, y, -(south + depth)));
      box.expandByPoint(new THREE.Vector3(west + width, y + 4, -south));
    }
    for (const p of floor.trailPoints || []) box.expandByPoint(new THREE.Vector3(p.x, y, p.z));
  }
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 5);
  const vfov = (camera.fov * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const distance = (radius / Math.tan(Math.min(vfov, hfov) / 2)) * 1.2;
  const direction = new THREE.Vector3(0.7, 0.8, 1.1).normalize();
  camera.position.copy(center).addScaledVector(direction, distance);
  camera.far = distance * 10;
  scene.fog = new THREE.Fog(0x08090b, distance * 1.4, distance * 3.6);
  camera.updateProjectionMatrix();
  // A faint ground grid under the floors, sized to the scene, for a sense of scale.
  if (groundGrid) {
    scene.remove(groundGrid);
    groundGrid.geometry.dispose();
    groundGrid.material.dispose();
  }
  const gridSize = Math.ceil((radius * 5) / 10) * 10;
  groundGrid = new THREE.GridHelper(gridSize, gridSize / 5, 0x2a3038, 0x15181d);
  groundGrid.position.set(center.x, -0.4, center.z);
  groundGrid.material.transparent = true;
  groundGrid.material.opacity = 0.7;
  scene.add(groundGrid);
  controls.target.copy(center);
  controls.minDistance = radius * 0.3;
  controls.maxDistance = distance * 3;
  controls.update();
}

// --- tapping a cell or an access point ----------------------------------------

function watchTaps() {
  let down = null;
  els.canvas.addEventListener('pointerdown', (event) => {
    down = { x: event.clientX, y: event.clientY, id: event.pointerId };
  });
  els.canvas.addEventListener('pointerup', (event) => {
    if (!down || down.id !== event.pointerId) return;
    const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
    down = null;
    if (moved <= TAP_MOVE_PX) pick(event);
  });
  els.canvas.addEventListener('pointercancel', () => {
    down = null;
  });
}

function pick(event) {
  const rect = els.canvas.getBoundingClientRect();
  raycaster.setFromCamera(
    new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    ),
    camera,
  );
  const targets = [];
  for (const floor of state.floors) {
    if (!floor.visible) continue;
    if (state.mode === 'routers') {
      if (floor.routerMeshes) {
        targets.push(...(floor.routerMeshes.bodies || []));
        if (floor.routerMeshes.coverage) targets.push(floor.routerMeshes.coverage);
      }
      continue;
    }
    const surface = floor.heat || floor.slab;
    if (surface) targets.push(surface);
    for (const item of floor.apMeshes) {
      if (item.marker.visible) targets.push(item.body);
    }
  }
  const hit = raycaster.intersectObjects(targets, false)[0];
  if (!hit) {
    els.info.hidden = true;
    return;
  }
  const router = hit.object.userData.router;
  const ap = hit.object.userData.accessPoint;
  if (router) {
    const confidence = isLowConfidence(router) ? ' · low confidence placement' : '';
    const area =
      router.area_m2 === null || router.area_m2 === undefined
        ? ''
        : ` · ${Math.round(router.area_m2)} m² at or above ${state.thresholds.dead_dbm} dBm`;
    const strongest =
      router.max_rssi_dbm === null || router.max_rssi_dbm === undefined
        ? ''
        : ` · strongest ${formatDbm(router.max_rssi_dbm)}`;
    showInfo(`${router.label} · ${routerRoleText(router)}${confidence}${strongest}${area}`);
  } else if (ap) {
    const name = ap.ssid && ap.ssid.length > 0 ? ap.ssid : '(hidden network)';
    if (!isPositionDetermined(ap)) {
      showInfo(`Estimated access point: ${name} · ${ap.bssid} · ${POSITION_NOT_DETERMINED}`);
    } else {
      showInfo(
        `Estimated access point: ${name} · ${ap.bssid} · ${apConfidenceText(ap)} · ` +
          `strongest reading ${formatDbm(ap.max_rssi_dbm)}` +
          (ap.cluster && ap.cluster.length > 1 ? ` · also: ${ap.cluster.slice(1).map((m) => m.ssid || '(hidden)').join(', ')}` : ''),
      );
    }
  } else {
    describeCell(hit);
  }
  requestRender();
}

function describeCell(hit) {
  const coverage = state.floors.find((f) => f.routerMeshes && f.routerMeshes.coverage === hit.object);
  const floor = coverage || state.floors.find((f) => f.heat === hit.object || f.slab === hit.object);
  if (!floor) return;
  const grid = coverage
    ? floor.routerMeshes.coverage.userData.coverageGrid
    : floor.heat === hit.object
      ? floor.grid
      : null;
  if (!grid) {
    showInfo(`${floor.info.floor_label}: no readings of this network on this floor`);
    return;
  }
  // The nearest grid cell: the picture is smooth, the numbers are the cells' own.
  const { index } = cellAtPadded(hit.uv.x, hit.uv.y, grid.cols, grid.rows);
  const value = grid.values[index];
  if (value === null || value === undefined) {
    showInfo(`${floor.info.floor_label}: no data here (no reading within 5 m)`);
    return;
  }
  const level = levelFor(value, state.thresholds.good_dbm, state.thresholds.dead_dbm);
  showInfo(`${floor.info.floor_label}: ${formatDbm(value)} · ${LEVEL_NAMES[level]}`);
}

// --- controls ----------------------------------------------------------------

/** The ramp as a gradient bar (strong on the left) with dBm ticks under it. */
function paintRamp(canvas) {
  const context = canvas.getContext('2d');
  const gradient = context.createLinearGradient(0, 0, canvas.width, 0);
  for (const stop of RAMP_STOPS) gradient.addColorStop(rampFraction(stop.dbm), stop.color);
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);
}

function buildRampBar() {
  paintRamp(els.rampBar);
  paintRamp(els.rampMini); // the collapsed legend keeps a small bar
  els.rampTicks.replaceChildren();
  for (const dbm of LEGEND_TICKS) {
    const tick = document.createElement('span');
    tick.textContent = String(dbm);
    tick.style.left = `${rampFraction(dbm) * 100}%`;
    els.rampTicks.append(tick);
  }
}

function routerLegendRows() {
  const rows = [];
  const network = selectedNetwork();
  for (const router of uniqueNetworkRouters(network)) {
    rows.push({
      text: `${router.label}: ${routerRoleText(router)}`,
      color: routerColor(router.number),
      router: true,
    });
  }
  if (els.showGaps.checked) {
    for (const entry of zoneLegendEntries(state.thresholds)) {
      rows.push({ text: `${entry.text.replace(':', ' gap:')}`, color: null, zone: entry.level });
    }
  }
  rows.push({ text: 'Link: dead gap on it', color: LINK_COLORS.dead, link: true });
  rows.push({ text: 'Link: weak gap on it', color: LINK_COLORS.weak, link: true });
  rows.push({ text: 'Link: covered', color: '#6b7280', link: true });
  rows.push({ text: 'Router, low confidence (?)', color: null, ap: 'low' });
  return rows;
}

function buildLegend() {
  buildRampBar();
  els.legend.replaceChildren();
  // Router mode also uses the signal ramp: reach is the network heatmap.
  els.rampBar.parentElement.hidden = false;
  if (state.mode === 'routers' && state.routers) {
    renderLegendRows(routerLegendRows());
    return;
  }
  // One scale: a continuous bar for reading values, four steps for reading classes.
  const t = state.thresholds;
  const steps = [
    { name: 'Dead', range: `< ${t.dead_dbm}`, color: LEVEL_COLORS.dead, hatch: true },
    { name: 'Weak', range: `${t.dead_dbm} to ${t.good_dbm}`, color: LEVEL_COLORS.fair },
    { name: 'Good', range: `${t.good_dbm} to ${STRONG_DBM}`, color: LEVEL_COLORS.good },
    { name: 'Strong', range: `\u2265 ${STRONG_DBM}`, color: STRONG_COLOR },
  ];
  const holder = document.getElementById('step-legend');
  holder.replaceChildren();
  for (const step of steps) {
    const li = document.createElement('li');
    const swatch = document.createElement('span');
    swatch.className = `step-swatch${step.hatch ? ' hatch' : ''}`;
    swatch.style.setProperty('--c', step.color);
    swatch.setAttribute('aria-hidden', 'true');
    const name = document.createElement('strong');
    name.textContent = step.name;
    const range = document.createElement('span');
    range.className = 'range';
    range.textContent = `${step.range} dBm`;
    li.append(swatch, name, range);
    holder.append(li);
  }
  const rows = [];
  rows.push({
    text: `White lines: ${t.good_dbm} and ${t.dead_dbm} dBm limits. Faint lines every ${DEFAULT_CONTOUR_STEP_DB} dBm. Hatched = dead.`,
    color: null,
  });
  rows.push({ text: CONFIDENCE_NOTE, color: fadedColor(LEVEL_COLORS.good) });
  rows.push({ text: 'Estimated access point (+n = more networks)', color: AP_COLOR, ap: 'solid' });
  rows.push({ text: 'Access point, low confidence (?)', color: null, ap: 'low' });
  if (state.trail && state.trail.start) {
    rows.push({ text: 'Walked path', color: TRAIL_COLOR });
    rows.push({ text: 'Start', color: START_COLOR });
    rows.push({ text: 'End', color: END_COLOR });
  }
  renderLegendRows(rows);
}

function renderLegendRows(rows) {
  for (const row of rows) {
    const item = document.createElement('li');
    const swatch = document.createElement('span');
    swatch.className = row.ap ? `swatch ap${row.ap === 'low' ? ' low' : ''}` : 'swatch';
    if (row.router) swatch.classList.add('router');
    if (row.link) swatch.classList.add('link');
    if (row.zone) swatch.classList.add(row.zone === 'dead' ? 'zone-dead' : 'zone-weak');
    else if (row.color) swatch.style.background = row.color;
    else if (!row.ap) swatch.classList.add('none');
    swatch.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = row.text;
    item.append(swatch, text);
    els.legend.append(item);
  }
}

/** The router and chain lists of the Layers sheet (router mode). */
function buildRouterList() {
  const data = state.routers;
  const networks = extendedNetworks(data);
  els.routerList.replaceChildren();
  els.chainList.replaceChildren();
  els.networkExtended.replaceChildren();
  const routers = data.router_count === 1 ? '1 router' : `${data.router_count} routers`;
  if (networks.length === 0) {
    els.routerCount.textContent =
      `${routers} in the survey, from ${data.bssid_count} BSSIDs. A network is extended when two or more routers broadcast the same name. This survey has none to trace.`;
    els.networkExtended.hidden = true;
    const item = document.createElement('li');
    item.textContent = 'No extended networks to show.';
    els.chainList.append(item);
    return;
  }
  els.networkExtended.hidden = false;
  const network = selectedNetwork();
  els.routerCount.textContent =
    `${network.name || network.ssid}: ${network.router_count} ${network.router_count === 1 ? 'router' : 'routers'} in this network · ${routers} in the survey, from ${data.bssid_count} BSSIDs. Likely main is an estimate: Wi-Fi scans do not say which device is the main router or an extender. Reach is the heatmap.`;
  if (data.main_heuristic) {
    const note = document.createElement('small');
    note.textContent = data.main_heuristic;
    // keep it on the note paragraph via title as well
    els.routerCount.title = data.main_heuristic;
  }
  for (const item of networks) {
    const option = document.createElement('option');
    option.value = item.ssid;
    option.textContent = item.ssid || '(hidden network)';
    option.selected = item.ssid === (network && network.ssid);
    els.networkExtended.append(option);
  }
  for (const router of uniqueNetworkRouters(network)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'router-row';
    const swatch = document.createElement('span');
    swatch.className = 'swatch router';
    swatch.style.background = routerColor(router.number);
    swatch.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = router.label;
    const small = document.createElement('small');
    small.textContent = `${routerRoleText(router)} · strongest ${router.max_rssi_dbm} dBm`;
    text.append(small);
    button.append(swatch, text);
    button.addEventListener('click', () => {
      const confidence = isLowConfidence(router) && isPositionDetermined(router)
        ? ' · low confidence placement'
        : '';
      showInfo(`${router.label} · ${routerRoleText(router)}${confidence} · strongest ${formatDbm(router.max_rssi_dbm)}`);
    });
    els.routerList.append(button);
  }
  const nameOf = (id, floor) => {
    const found = (floor.routers || []).find((r) => r.router_id === id);
    return found ? found.label : id;
  };
  for (const floor of network.floors || []) {
    const item = document.createElement('li');
    item.textContent = `${floor.floor_label}: ${(floor.routers || []).map((r) => r.label).join(', ')}`;
    const lines = (floor.links || []).map((link) => linkText(link, nameOf(link.from_router, floor), nameOf(link.to_router, floor)));
    if ((floor.links || []).length === 0) {
      lines.push('Fewer than two of these routers are placed on this floor.');
    } else if ((floor.weak_cells || 0) + (floor.dead_cells || 0) === 0) {
      lines.push('No weak or dead gap between them.');
    }
    for (const line of lines) {
      const small = document.createElement('small');
      small.textContent = line;
      item.append(small);
    }
    els.chainList.append(item);
  }
}

function pickExtendedNetwork(ssid) {
  if (!ssid || ssid === state.selectedSsid) return;
  state.selectedSsid = ssid;
  for (const floor of state.floors) addRouters(floor, worldUnit());
  buildRouterList();
  buildLegend();
  applyAllVisibility();
}

async function setMode(mode) {
  if (mode === state.mode || !state.survey) return;
  if (mode === 'routers' && !state.routers) {
    const generation = state.generation;
    showStatus('Loading routers…');
    try {
      const data = await api(`/surveys/${state.surveyId}/routers`);
      if (generation !== state.generation) return;
      state.routers = data;
      state.selectedSsid = extendedNetworks(data)[0]?.ssid || '';
      hideStatus();
    } catch (error) {
      showStatus(errorText(error), true);
      return;
    }
    for (const floor of state.floors) addRouters(floor, worldUnit());
    buildRouterList();
  }
  state.mode = mode;
  els.modeCoverage.setAttribute('aria-pressed', String(mode === 'coverage'));
  els.modeRouters.setAttribute('aria-pressed', String(mode === 'routers'));
  els.routerSet.hidden = mode !== 'routers';
  for (const set of document.querySelectorAll('.coverage-only')) set.hidden = mode === 'routers';
  els.info.hidden = true;
  buildLegend();
  applyAllVisibility();
}
els.modeCoverage.addEventListener('click', () => setMode('coverage'));
els.modeRouters.addEventListener('click', () => setMode('routers'));
els.showGaps.addEventListener('change', () => {
  buildLegend();
  applyAllVisibility();
});
els.networkExtended.addEventListener('change', () => pickExtendedNetwork(els.networkExtended.value));

function floorSummaryText(floor) {
  if (!floor.layout) return 'No usable readings';
  if (!floor.grid) return 'No readings of this network';
  return `Dead zone: ${Math.round(floor.grid.dead_pct)}% of the covered area`;
}

function buildFloorList() {
  els.floorList.replaceChildren();
  for (const floor of state.floors) {
    const label = document.createElement('label');
    label.className = 'check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = floor.visible;
    box.addEventListener('change', () => {
      floor.visible = box.checked;
      applyVisibility(floor);
      requestRender();
    });
    const text = document.createElement('span');
    text.textContent = `${floor.info.floor_label} (level ${floor.info.floor_level})`;
    const small = document.createElement('small');
    floor.summaryEl = small;
    small.textContent = floorSummaryText(floor);
    text.append(small);
    label.append(box, text);
    els.floorList.append(label);
  }
}

function buildNetworkList(networks) {
  els.network.replaceChildren();
  const all = document.createElement('option');
  all.value = '';
  all.textContent = 'All networks (strongest signal)';
  els.network.append(all);
  const seen = new Set();
  for (const network of networks) {
    if (seen.has(network.bssid)) continue;
    seen.add(network.bssid);
    const option = document.createElement('option');
    option.value = network.bssid;
    option.textContent = networkLabel(network);
    els.network.append(option);
  }
}

async function changeNetwork() {
  const generation = state.generation;
  state.bssid = els.network.value;
  els.network.disabled = true;
  showStatus('Loading network…');
  try {
    const grids = await Promise.all(state.floors.map((floor) => loadGrid(floor, state.bssid)));
    if (generation !== state.generation) return;
    state.floors.forEach((floor, i) => {
      floor.grid = grids[i];
      buildFloor(floor);
      if (floor.summaryEl) floor.summaryEl.textContent = floorSummaryText(floor);
    });
    hideStatus();
    const picked = state.bssid
      ? state.accessPoints.find((ap) => ap.bssid === state.bssid && !isPositionDetermined(ap))
      : null;
    if (picked) {
      const name = picked.ssid && picked.ssid.length > 0 ? picked.ssid : '(hidden network)';
      showInfo(`Estimated access point: ${name} · ${picked.bssid} · ${POSITION_NOT_DETERMINED}`);
    } else {
      els.info.hidden = true;
    }
    requestRender();
  } catch (error) {
    showStatus(errorText(error), true);
  } finally {
    els.network.disabled = false;
  }
}

els.network.addEventListener('change', changeNetwork);
els.showAps.addEventListener('change', applyAllVisibility);
els.showTrail.addEventListener('change', applyAllVisibility);
els.showHeat.addEventListener('change', applyAllVisibility);

function setZones(on) {
  state.zones = on;
  els.zonesToggle.setAttribute('aria-pressed', String(on));
  if (state.thresholds) buildLegend();
  applyAllVisibility();
}
els.zonesToggle.addEventListener('click', () => setZones(!state.zones));

function showHeatSettings() {
  els.opacityText.textContent = `${state.heat.opacity * 100}%`;
  els.minRssiText.textContent = dbmText(state.heat.minRssi);
}

els.opacity.addEventListener('input', () => {
  state.heat.opacity = Number(els.opacity.value) / 100;
  for (const floor of state.floors) {
    if (floor.heat) floor.heat.material.opacity = state.heat.opacity;
    if (floor.routerMeshes && floor.routerMeshes.coverage) {
      floor.routerMeshes.coverage.material.opacity = state.heat.opacity;
    }
  }
  showHeatSettings();
  requestRender();
});
// The picture is made again at most once per pause: dragging the slider on a big floor
// would otherwise redraw a multi-megapixel texture on every tick.
let heatTimer = null;
function scheduleHeat(delayMs) {
  if (heatTimer !== null) clearTimeout(heatTimer);
  heatTimer = setTimeout(() => {
    heatTimer = null;
    refreshHeat();
  }, delayMs);
}
els.minRssi.addEventListener('input', () => {
  state.heat.minRssi = Number(els.minRssi.value);
  showHeatSettings(); // the number follows the thumb at once
  scheduleHeat(150);
});
els.minRssi.addEventListener('change', () => scheduleHeat(0));
els.contours.addEventListener('change', () => {
  state.heat.contours = els.contours.checked;
  refreshHeat();
});
els.opacity.value = String(Math.round(state.heat.opacity * 100));
els.minRssi.min = String(RAMP_WEAK_DBM);
els.minRssi.max = String(RAMP_STRONG_DBM);
els.minRssi.value = String(state.heat.minRssi);
els.contours.checked = state.heat.contours;
showHeatSettings();

// --- layout: legend and Layers --------------------------------------------------

function setLegend(open, remember = true) {
  els.legendPanel.hidden = !open;
  els.legendToggle.setAttribute('aria-expanded', String(open));
  if (!remember) return;
  try {
    window.sessionStorage.setItem(LEGEND_STORAGE_KEY, open ? '1' : '0');
  } catch {
    // Storage can be blocked in a WebView; the legend still works.
  }
}

function setLayers(open) {
  els.layers.hidden = !open;
  els.layersToggle.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('sheet-open', open);
  // On a phone the sheet and the legend would compete for the same screen.
  if (open && window.innerWidth <= NARROW_MAX_PX) setLegend(false, false);
}

let storedLegend = null;
try {
  storedLegend = window.sessionStorage.getItem(LEGEND_STORAGE_KEY);
} catch {
  storedLegend = null;
}
setLegend(legendStartsOpen(storedLegend, window.innerWidth), false);
els.legendToggle.addEventListener('click', () => setLegend(els.legendPanel.hidden));
els.layersToggle.addEventListener('click', () => setLayers(els.layers.hidden));
els.layersClose.addEventListener('click', () => setLayers(false));

// --- start -------------------------------------------------------------------

async function start({ surveyId, token }) {
  if (!isUuid(surveyId) || !token) {
    showStatus('This view needs a survey and a sign-in from the app.', true);
    return;
  }
  state.generation += 1;
  const generation = state.generation;
  Object.assign(state, {
    token,
    surveyId,
    bssid: '',
    survey: null,
    accessPoints: [],
    trail: null,
    floors: [],
    mode: 'coverage',
    routers: null,
    selectedSsid: '',
  });
  els.modeCoverage.setAttribute('aria-pressed', 'true');
  els.modeRouters.setAttribute('aria-pressed', 'false');
  els.routerSet.hidden = true;
  for (const set of document.querySelectorAll('.coverage-only')) set.hidden = false;
  els.info.hidden = true;
  showStatus('Loading coverage…');
  try {
    const [survey, summary] = await Promise.all([
      api(`/surveys/${surveyId}`),
      api(`/surveys/${surveyId}/summary`),
    ]);
    const [networks, accessPoints, trail] = await Promise.all([
      allPages(`/surveys/${surveyId}/networks?sort=-reading_count`),
      allPages(`/surveys/${surveyId}/access-points`),
      // The coverage still shows if the walk cannot be loaded.
      api(`/surveys/${surveyId}/trail`).catch(() => null),
    ]);
    const floors = [...summary.floors]
      .sort((a, b) => b.floor_level - a.floor_level)
      .map((info) => ({
        info,
        visible: true,
        grid: null,
        baseGrid: null,
        layout: null,
        trailPoints: [],
        group: new THREE.Group(),
      }));
    state.survey = survey;
    await Promise.all(
      floors.map(async (floor) => {
        floor.grid = await loadGrid(floor, null);
        floor.baseGrid = floor.grid;
        floor.layout = floor.grid ? gridLayout(floor.grid) : null;
      }),
    );
    if (generation !== state.generation) return;
    const withData = floors.find((floor) => floor.grid);
    state.thresholds = withData
      ? withData.grid.thresholds
      : summary.floors.map((f) => f.thresholds).find(Boolean);
    if (!state.thresholds) {
      showStatus('This survey has no usable readings to show.', true);
      return;
    }
    state.floors = floors;
    state.accessPoints = accessPoints;
    state.trail = trail;
    for (const floor of floors) floor.trailPoints = trailPointsOf(floor);

    ensureRenderer();
    root.children.slice().forEach((child) => {
      disposeGroup(child);
      root.remove(child);
    });
    buildLegend();
    buildNetworkList(networks);
    buildFloorList();
    for (const floor of floors) {
      root.add(floor.group);
      buildFloor(floor);
    }
    resize();
    frameScene();
    hideStatus();
    requestRender();
  } catch (error) {
    if (generation === state.generation) showStatus(errorText(error), true);
  }
}

window.signalscapeViewer = { start };

const config = parseFragment(window.location.hash);
if (config) {
  // Drop the token from the address bar and history as soon as it is read.
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  start(config);
}
