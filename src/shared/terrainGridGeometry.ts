export interface TerrainSurfaceBuffers {
  pos: Float32Array;
  norm: Float32Array;
  uv: Float32Array;
  index: Uint16Array | Uint32Array;
  vertexCount: number;
  baseVertexCount: number;
}

/**
 * Rounds an elevation array in-place (or returns a rounded copy) to 0.1 m precision
 * to shrink network JSON, IndexedDB records, and worker serialization with zero visual impact.
 */
export function quantizeElevationsToDecimeter(elevationsM: ReadonlyArray<number>): number[] {
  const out = new Array<number>(elevationsM.length);
  for (let i = 0; i < elevationsM.length; i++) {
    const v = elevationsM[i];
    out[i] = Number.isFinite(v) ? Math.round(v * 10) / 10 : 0;
  }
  return out;
}

/**
 * Recomputes smooth analytical central-difference normals for the base (rows x cols) terrain
 * surface vertices in-place inside `norm` without touching perimeter skirt normals.
 */
export function recomputeTerrainSurfaceNormals(
  pos: Float32Array,
  norm: Float32Array,
  rows: number,
  cols: number,
  width: number,
  depth: number
): void {
  if (rows < 2 || cols < 2) return;
  const stepX = width / (cols - 1);
  const stepZ = depth / (rows - 1);

  for (let r = 0; r < rows; r++) {
    const rU = r > 0 ? r - 1 : 0;
    const rD = r < rows - 1 ? r + 1 : rows - 1;
    const invDzSpan = 1 / Math.max(1e-6, (rD - rU) * stepZ);

    for (let c = 0; c < cols; c++) {
      const cL = c > 0 ? c - 1 : 0;
      const cR = c < cols - 1 ? c + 1 : cols - 1;
      const invDxSpan = 1 / Math.max(1e-6, (cR - cL) * stepX);

      const yL = pos[(r * cols + cL) * 3 + 1];
      const yR = pos[(r * cols + cR) * 3 + 1];
      const yU = pos[(rU * cols + c) * 3 + 1];
      const yD = pos[(rD * cols + c) * 3 + 1];

      const nx = -(yR - yL) * invDxSpan;
      const ny = 1;
      const nz = -(yD - yU) * invDzSpan;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const p = (r * cols + c) * 3;
      norm[p] = nx * invLen;
      norm[p + 1] = ny * invLen;
      norm[p + 2] = nz * invLen;
    }
  }
}

/**
 * Builds indexed TypedArray geometry buffers directly for a terrain chunk + outward-facing
 * downward perimeter skirts, eliminating transient PlaneGeometry and JS array allocations.
 * Uses Uint16Array whenever total vertex count <= 65,535 to halve GPU index memory.
 */
export function buildTerrainSurfaceBuffers(opts: {
  rows: number;
  cols: number;
  elevationsM: ReadonlyArray<number>;
  width: number;
  depth: number;
  metersToSceneY: number;
  exaggeration: number;
  baseElevM: number;
  skirtDepth: number;
}): TerrainSurfaceBuffers {
  const {
    rows,
    cols,
    elevationsM,
    width,
    depth,
    metersToSceneY,
    exaggeration,
    baseElevM,
    skirtDepth,
  } = opts;

  const baseVerts = rows * cols;
  const hasSkirt = skirtDepth > 0 && rows >= 2 && cols >= 2;
  const perimCount = hasSkirt ? 2 * cols + 2 * rows : 0;
  const totalVerts = baseVerts + perimCount * 2;

  const segX = Math.max(1, cols - 1);
  const segZ = Math.max(1, rows - 1);
  const baseIndicesCount = segX * segZ * 6;
  const skirtIndicesCount = hasSkirt ? (2 * (cols - 1) + 2 * (rows - 1)) * 6 : 0;
  const totalIndices = baseIndicesCount + skirtIndicesCount;

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const index =
    totalVerts <= 65535 ? new Uint16Array(totalIndices) : new Uint32Array(totalIndices);

  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  const scaleY = metersToSceneY * exaggeration;

  for (let r = 0; r < rows; r++) {
    const vFrac = r / segZ;
    const z = -halfD + vFrac * depth;
    const uvV = 1 - vFrac;
    for (let c = 0; c < cols; c++) {
      const uFrac = c / segX;
      const x = -halfW + uFrac * width;
      const idx = r * cols + c;
      const elev = elevationsM[idx] ?? baseElevM;
      const y = (elev - baseElevM) * scaleY;

      const p3 = idx * 3;
      pos[p3] = x;
      pos[p3 + 1] = y;
      pos[p3 + 2] = z;

      const p2 = idx * 2;
      uv[p2] = uFrac;
      uv[p2 + 1] = uvV;
    }
  }

  recomputeTerrainSurfaceNormals(pos, norm, rows, cols, width, depth);

  let iCursor = 0;
  for (let r = 0; r < rows - 1; r++) {
    const rowTop = r * cols;
    const rowBot = (r + 1) * cols;
    for (let c = 0; c < cols - 1; c++) {
      const a = rowTop + c;
      const b = rowTop + c + 1;
      const cIdx = rowBot + c;
      const d = rowBot + c + 1;

      index[iCursor++] = a;
      index[iCursor++] = cIdx;
      index[iCursor++] = b;
      index[iCursor++] = cIdx;
      index[iCursor++] = d;
      index[iCursor++] = b;
    }
  }

  if (hasSkirt) {
    let vCursor = baseVerts;

    const emitSkirtPair = (vi: number, nx: number, nz: number) => {
      const x = pos[vi * 3];
      const y = pos[vi * 3 + 1];
      const z = pos[vi * 3 + 2];
      const u = uv[vi * 2];
      const v = uv[vi * 2 + 1];

      const pTop3 = vCursor * 3;
      pos[pTop3] = x;
      pos[pTop3 + 1] = y;
      pos[pTop3 + 2] = z;
      norm[pTop3] = nx;
      norm[pTop3 + 1] = 0;
      norm[pTop3 + 2] = nz;
      const pTop2 = vCursor * 2;
      uv[pTop2] = u;
      uv[pTop2 + 1] = v;
      vCursor++;

      const pBot3 = vCursor * 3;
      pos[pBot3] = x;
      pos[pBot3 + 1] = y - skirtDepth;
      pos[pBot3 + 2] = z;
      norm[pBot3] = nx;
      norm[pBot3 + 1] = 0;
      norm[pBot3 + 2] = nz;
      const pBot2 = vCursor * 2;
      uv[pBot2] = u;
      uv[pBot2 + 1] = v;
      vCursor++;
    };

    const emitSkirtQuad = (startV: number, edgeIndex: number) => {
      const t0 = startV + edgeIndex * 2;
      const b0 = t0 + 1;
      const t1 = t0 + 2;
      const b1 = t0 + 3;
      index[iCursor++] = t0;
      index[iCursor++] = b1;
      index[iCursor++] = b0;
      index[iCursor++] = t0;
      index[iCursor++] = t1;
      index[iCursor++] = b1;
    };

    // North edge: c = 0 .. cols - 1 at r = 0
    const northStart = vCursor;
    for (let c = 0; c < cols; c++) emitSkirtPair(c, 0, -1);
    for (let i = 0; i < cols - 1; i++) emitSkirtQuad(northStart, i);

    // South edge: c = cols - 1 .. 0 at r = rows - 1
    const southStart = vCursor;
    const southRow = (rows - 1) * cols;
    for (let c = cols - 1; c >= 0; c--) emitSkirtPair(southRow + c, 0, 1);
    for (let i = 0; i < cols - 1; i++) emitSkirtQuad(southStart, i);

    // West edge: r = rows - 1 .. 0 at c = 0
    const westStart = vCursor;
    for (let r = rows - 1; r >= 0; r--) emitSkirtPair(r * cols, -1, 0);
    for (let i = 0; i < rows - 1; i++) emitSkirtQuad(westStart, i);

    // East edge: r = 0 .. rows - 1 at c = cols - 1
    const eastStart = vCursor;
    for (let r = 0; r < rows; r++) emitSkirtPair(r * cols + (cols - 1), 1, 0);
    for (let i = 0; i < rows - 1; i++) emitSkirtQuad(eastStart, i);
  }

  return {
    pos,
    norm,
    uv,
    index,
    vertexCount: totalVerts,
    baseVertexCount: baseVerts,
  };
}

/**
 * Updates terrain vertex heights & skirt bottoms in-place when exaggeration changes,
 * keeping buffers allocated and recomputing surface normals.
 */
export function updateTerrainSurfaceHeights(opts: {
  pos: Float32Array;
  norm: Float32Array;
  rows: number;
  cols: number;
  elevationsM: ReadonlyArray<number>;
  width: number;
  depth: number;
  metersToSceneY: number;
  exaggeration: number;
  baseElevM: number;
  skirtDepth: number;
}): void {
  const { pos, norm, rows, cols, elevationsM, width, depth, metersToSceneY, exaggeration, baseElevM, skirtDepth } =
    opts;
  const baseCount = rows * cols;
  const scaleY = metersToSceneY * exaggeration;

  for (let i = 0; i < baseCount; i++) {
    const elev = elevationsM[i] ?? baseElevM;
    pos[i * 3 + 1] = (elev - baseElevM) * scaleY;
  }

  recomputeTerrainSurfaceNormals(pos, norm, rows, cols, width, depth);

  const expectedTotal = baseCount + (2 * cols + 2 * rows) * 2;
  if (skirtDepth > 0 && pos.length >= expectedTotal * 3) {
    let cursor = baseCount;
    const syncVert = (vi: number) => {
      const y = pos[vi * 3 + 1];
      pos[cursor * 3 + 1] = y;
      cursor++;
      pos[cursor * 3 + 1] = y - skirtDepth;
      cursor++;
    };
    for (let c = 0; c < cols; c++) syncVert(c);
    const southRow = (rows - 1) * cols;
    for (let c = cols - 1; c >= 0; c--) syncVert(southRow + c);
    for (let r = rows - 1; r >= 0; r--) syncVert(r * cols);
    for (let r = 0; r < rows; r++) syncVert(r * cols + (cols - 1));
  }
}

/**
 * Harmonizes shared boundary vertices between two adjacent same-resolution terrain chunks
 * (A is west or north of B) to the exact decimeter midpoint so chunk seams seal with zero cliff cracks.
 * Returns { changedA, changedB } indicating which elevation arrays were modified.
 */
export function stitchTerrainEdgePair(opts: {
  elevA: number[];
  elevB: number[];
  rows: number;
  cols: number;
  direction: 'east-west' | 'north-south';
}): { changedA: boolean; changedB: boolean } {
  const { elevA, elevB, rows, cols, direction } = opts;
  if (rows < 2 || cols < 2 || elevA.length < rows * cols || elevB.length < rows * cols) {
    return { changedA: false, changedB: false };
  }

  let changedA = false;
  let changedB = false;

  if (direction === 'east-west') {
    for (let r = 0; r < rows; r++) {
      const idxA = r * cols + (cols - 1);
      const idxB = r * cols;
      const eA = elevA[idxA] ?? 0;
      const eB = elevB[idxB] ?? 0;
      if (Math.abs(eA - eB) > 0.01) {
        const avg = Math.round(((eA + eB) * 0.5) * 10) / 10;
        if (avg !== eA) {
          elevA[idxA] = avg;
          changedA = true;
        }
        if (avg !== eB) {
          elevB[idxB] = avg;
          changedB = true;
        }
      }
    }
  } else {
    const southRowOffset = (rows - 1) * cols;
    for (let c = 0; c < cols; c++) {
      const idxA = southRowOffset + c;
      const idxB = c;
      const eA = elevA[idxA] ?? 0;
      const eB = elevB[idxB] ?? 0;
      if (Math.abs(eA - eB) > 0.01) {
        const avg = Math.round(((eA + eB) * 0.5) * 10) / 10;
        if (avg !== eA) {
          elevA[idxA] = avg;
          changedA = true;
        }
        if (avg !== eB) {
          elevB[idxB] = avg;
          changedB = true;
        }
      }
    }
  }

  return { changedA, changedB };
}
