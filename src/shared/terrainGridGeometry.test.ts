import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTerrainSurfaceBuffers,
  quantizeElevationsToDecimeter,
  stitchTerrainEdgePair,
  updateTerrainSurfaceHeights,
} from './terrainGridGeometry.ts';

test('quantizeElevationsToDecimeter rounds to 0.1m precision cleanly', () => {
  const res = quantizeElevationsToDecimeter([12.349, -4.56, 0, Number.NaN]);
  assert.equal(res[0], 12.3);
  assert.equal(res[1], -4.6);
  assert.equal(res[2], 0);
  assert.equal(res[3], 0);
});

test('buildTerrainSurfaceBuffers produces exact Uint16 buffers, upward normals, and sealed skirts', () => {
  const rows = 5;
  const cols = 5;
  const elevationsM = new Array<number>(rows * cols).fill(100);
  const res = buildTerrainSurfaceBuffers({
    rows,
    cols,
    elevationsM,
    width: 48,
    depth: 48,
    metersToSceneY: 0.02,
    exaggeration: 1.5,
    baseElevM: 90,
    skirtDepth: 4.5,
  });

  // 25 base verts + (10 + 10)*2 skirt verts = 65 verts
  assert.equal(res.baseVertexCount, 25);
  assert.equal(res.vertexCount, 65);
  assert.ok(res.index instanceof Uint16Array);
  // 16 base quads * 6 + (4+4+4+4) skirt quads * 6 = 96 + 96 = 192
  assert.equal(res.index.length, 192);

  // Base surface Y = (100 - 90) * 0.02 * 1.5 = 0.3
  assert.ok(Math.abs(res.pos[1] - 0.3) < 1e-5);
  // Flat grid normal points straight up (+Y)
  assert.ok(Math.abs(res.norm[0]) < 1e-5);
  assert.ok(Math.abs(res.norm[1] - 1) < 1e-5);
  assert.ok(Math.abs(res.norm[2]) < 1e-5);

  // First skirt top matches surface Y, bottom drops by skirtDepth (4.5)
  const skirtTopY = res.pos[res.baseVertexCount * 3 + 1];
  const skirtBotY = res.pos[(res.baseVertexCount + 1) * 3 + 1];
  assert.ok(Math.abs(skirtTopY - 0.3) < 1e-5);
  assert.ok(Math.abs(skirtBotY - (0.3 - 4.5)) < 1e-5);
});

test('updateTerrainSurfaceHeights updates surface, skirt, and sloped normals in-place', () => {
  const rows = 3;
  const cols = 3;
  // Ramp rising to the east
  const elevationsM = [
    0, 50, 100,
    0, 50, 100,
    0, 50, 100,
  ];
  const res = buildTerrainSurfaceBuffers({
    rows,
    cols,
    elevationsM,
    width: 48,
    depth: 48,
    metersToSceneY: 0.02,
    exaggeration: 1.0,
    baseElevM: 0,
    skirtDepth: 3.0,
  });

  updateTerrainSurfaceHeights({
    pos: res.pos,
    norm: res.norm,
    rows,
    cols,
    elevationsM,
    width: 48,
    depth: 48,
    metersToSceneY: 0.02,
    exaggeration: 2.0,
    baseElevM: 0,
    skirtDepth: 3.0,
  });

  // East edge (col=2, elev=100) now at 100 * 0.02 * 2 = 4.0
  assert.ok(Math.abs(res.pos[2 * 3 + 1] - 4.0) < 1e-5);
  // Normal tilts west (nx < 0, ny > 0, nz == 0)
  const centerIdx = (1 * 3 + 1) * 3;
  assert.ok(res.norm[centerIdx] < -0.05);
  assert.ok(res.norm[centerIdx + 1] > 0.9);
  assert.ok(Math.abs(res.norm[centerIdx + 2]) < 1e-5);
});

test('stitchTerrainEdgePair harmonizes east-west and north-south chunk boundaries to exact decimeter midpoints', () => {
  const elevWest = [
    10, 14, 22.4,
    12, 16, 19.4,
    15, 18, 21.4,
  ];
  const elevEast = [
    11.5, 13, 15,
    18.5, 17, 16,
    21.4, 22, 23,
  ];
  const resEW = stitchTerrainEdgePair({
    elevA: elevWest,
    elevB: elevEast,
    rows: 3,
    cols: 3,
    direction: 'east-west',
  });
  assert.equal(resEW.changedA, true);
  assert.equal(resEW.changedB, true);
  for (let r = 0; r < 3; r++) {
    assert.equal(elevWest[r * 3 + 2], elevEast[r * 3 + 0]);
  }
  assert.equal(elevWest[0 * 3 + 2], 17); // (22.4 + 11.5) / 2 = 16.95 -> 17.0

  const elevNorth = [
    10, 12, 14,
    20, 22, 24,
    30, 40, 50,
  ];
  const elevSouth = [
    26, 40, 44,
    22, 35, 40,
    20, 30, 35,
  ];
  const resNS = stitchTerrainEdgePair({
    elevA: elevNorth,
    elevB: elevSouth,
    rows: 3,
    cols: 3,
    direction: 'north-south',
  });
  assert.equal(resNS.changedA, true);
  assert.equal(resNS.changedB, true);
  for (let c = 0; c < 3; c++) {
    assert.equal(elevNorth[2 * 3 + c], elevSouth[0 * 3 + c]);
  }
  assert.equal(elevNorth[2 * 3 + 0], 28);
  assert.equal(elevNorth[2 * 3 + 1], 40);
  assert.equal(elevNorth[2 * 3 + 2], 47);
});
