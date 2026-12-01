import {
  buildAllChunkGeometriesRaw,
  type ChunkGeometryBuildInput,
  type ChunkGeometryBuildOutput,
  type RawIndexedBuffers,
} from '../shared/terrainGeometryBuilder.ts';

export interface WorkerGeometryRequest {
  jobId: number;
  key: string;
  input: ChunkGeometryBuildInput;
}

export interface WorkerGeometryResponse {
  jobId: number;
  key: string;
  output: ChunkGeometryBuildOutput;
}

function collectTransferables(
  bufs: RawIndexedBuffers | null,
  seen: Set<ArrayBufferLike>,
  list: Transferable[]
) {
  if (!bufs) return;
  const candidates: ArrayBufferLike[] = [
    bufs.pos.buffer,
    bufs.norm.buffer,
    bufs.col.buffer,
    bufs.index.buffer,
  ];
  if (bufs.uv) candidates.push(bufs.uv.buffer);
  for (const buf of candidates) {
    if (buf instanceof ArrayBuffer && !seen.has(buf)) {
      seen.add(buf);
      list.push(buf);
    }
  }
}

self.onmessage = (e: MessageEvent<WorkerGeometryRequest>) => {
  const { jobId, key, input } = e.data;
  const output = buildAllChunkGeometriesRaw(input);
  const seen = new Set<ArrayBufferLike>();
  const transferables: Transferable[] = [];
  collectTransferables(output.stdGeo, seen, transferables);
  collectTransferables(output.towerGeo, seen, transferables);
  collectTransferables(output.roadsGeo, seen, transferables);
  collectTransferables(output.waterGeo, seen, transferables);

  const response: WorkerGeometryResponse = { jobId, key, output };
  (self as unknown as { postMessage: (msg: unknown, transfer: Transferable[]) => void }).postMessage(
    response,
    transferables
  );
};
