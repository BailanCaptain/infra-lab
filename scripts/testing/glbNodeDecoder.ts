import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export interface GltfAccessor {
  readonly bufferView?: number | undefined;
  readonly byteOffset?: number | undefined;
  readonly componentType: number;
  readonly count: number;
  readonly type?: string | undefined;
}

export interface GltfBufferView {
  readonly byteOffset?: number | undefined;
  readonly byteLength: number;
  readonly byteStride?: number | undefined;
}

export interface GltfDracoExtension {
  readonly bufferView: number;
  readonly attributes: Readonly<Record<string, number>>;
}

export interface GltfPrimitive {
  readonly attributes: Readonly<Record<string, number>>;
  readonly indices?: number | undefined;
  readonly material?: number | undefined;
  readonly extensions?:
    | {
        readonly KHR_draco_mesh_compression?: GltfDracoExtension | undefined;
      }
    | undefined;
}

export interface GltfRoot {
  readonly scenes?: ReadonlyArray<{ readonly nodes?: readonly number[] | undefined }> | undefined;
  readonly nodes?:
    | ReadonlyArray<{
        readonly name?: string | undefined;
        readonly mesh?: number | undefined;
        readonly rotation?: readonly [number, number, number, number] | undefined;
        readonly translation?: readonly [number, number, number] | undefined;
        readonly children?: readonly number[] | undefined;
        readonly extras?: Readonly<Record<string, unknown>> | undefined;
      }>
    | undefined;
  readonly meshes?:
    | ReadonlyArray<{
        readonly primitives: readonly GltfPrimitive[];
      }>
    | undefined;
  readonly materials?: ReadonlyArray<{ readonly name?: string | undefined }> | undefined;
  readonly accessors?: readonly GltfAccessor[] | undefined;
  readonly bufferViews?: readonly GltfBufferView[] | undefined;
  readonly extensionsUsed?: readonly string[] | undefined;
}

export interface DecodedGlbPrimitive {
  readonly positions: Float32Array;
  readonly normals: Float32Array | null;
  readonly indices: Uint32Array;
}

interface DracoStatus {
  ok(): boolean;
  error_msg(): string;
}

interface DracoMesh {
  readonly ptr: number;
  num_points(): number;
  num_faces(): number;
}

interface DracoAttribute {
  readonly ptr: number;
  num_components(): number;
}

interface DracoDecoderInstance {
  DecodeArrayToMesh(data: Int8Array, byteLength: number, outMesh: DracoMesh): DracoStatus;
  GetAttributeByUniqueId(mesh: DracoMesh, uniqueId: number): DracoAttribute | null;
  GetAttributeDataArrayForAllPoints(
    mesh: DracoMesh,
    attribute: DracoAttribute,
    dataType: number,
    byteLength: number,
    outPtr: number,
  ): boolean;
  GetTrianglesUInt32Array(mesh: DracoMesh, byteLength: number, outPtr: number): boolean;
}

export interface NodeDracoModule {
  readonly DT_FLOAT32: number;
  readonly HEAPF32: Float32Array;
  readonly HEAPU32: Uint32Array;
  Decoder: new () => DracoDecoderInstance;
  Mesh: new () => DracoMesh;
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  destroy(obj: unknown): void;
}

type DracoFactory = (config: {
  wasmBinary: Uint8Array;
  onModuleLoaded?: (mod: NodeDracoModule) => void;
}) => unknown;

let cachedDracoModulePromise: Promise<NodeDracoModule> | null = null;

/**
 * Load and cache the shipped glTF Draco WASM decoder from `public/draco/` inside Node/Vitest.
 * Uses the exact same binary artifact shipped to browsers, with zero extra runtime dependencies.
 */
export function getNodeDracoModule(rootDir = process.cwd()): Promise<NodeDracoModule> {
  if (!cachedDracoModulePromise) {
    cachedDracoModulePromise = new Promise<NodeDracoModule>((resolve, reject) => {
      try {
        const dracoDir = path.resolve(rootDir, "public/draco");
        const wrapperPath = path.join(dracoDir, "draco_wasm_wrapper.js");
        const wasmPath = path.join(dracoDir, "draco_decoder.wasm");
        const wrapperSource = fs.readFileSync(wrapperPath, "utf8");
        const wasmBinary = fs.readFileSync(wasmPath);
        const cjsRequire = createRequire(wrapperPath);
        const cjsModule: { exports: unknown } = { exports: {} };
        // Evaluate the UMD wrapper explicitly in CJS scope so root package.json `"type": "module"`
        // does not cause Node 22+ `require(esm)` to return an empty namespace object.
        const evaluateWrapper = new Function(
          "module",
          "exports",
          "require",
          "__filename",
          "__dirname",
          wrapperSource,
        ) as (
          mod: { exports: unknown },
          exp: unknown,
          req: NodeRequire,
          filename: string,
          dirname: string,
        ) => void;
        evaluateWrapper(cjsModule, cjsModule.exports, cjsRequire, wrapperPath, dracoDir);
        const factory = cjsModule.exports as DracoFactory;
        if (typeof factory !== "function") {
          throw new Error(
            "Failed to resolve DracoDecoderModule factory from public/draco/draco_wasm_wrapper.js",
          );
        }
        factory({
          wasmBinary,
          onModuleLoaded: (mod) => {
            resolve(mod);
          },
        });
      } catch (err) {
        cachedDracoModulePromise = null;
        reject(err);
      }
    });
  }
  return cachedDracoModulePromise;
}

/** Parse a binary glTF 2.0 (`.glb`) buffer into its JSON descriptor and BIN chunk view. */
export function parseGlbChunks<T extends GltfRoot = GltfRoot>(
  buf: Buffer,
): { readonly json: T; readonly bin: Uint8Array } {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67 || buf.readUInt32LE(4) !== 2) {
    throw new Error("Invalid GLB 2.0 header");
  }
  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) {
    throw new Error("Missing GLB JSON chunk");
  }
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8")) as T;
  const binChunkStart = 20 + jsonLen;
  if (binChunkStart + 8 > buf.length) {
    return { json, bin: new Uint8Array(0) };
  }
  const binLen = buf.readUInt32LE(binChunkStart);
  const binStart = binChunkStart + 8;
  const bin = new Uint8Array(buf.buffer, buf.byteOffset + binStart, Math.min(binLen, buf.length - binStart));
  return { json, bin };
}

function readFloatVec3Accessor(gltf: GltfRoot, bin: Uint8Array, accessorIndex: number): Float32Array {
  const acc = gltf.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined) {
    throw new Error(`Accessor ${accessorIndex} has no uncompressed bufferView`);
  }
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) {
    throw new Error(`Missing bufferView ${acc.bufferView}`);
  }
  const baseOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride && bv.byteStride > 0 ? bv.byteStride : 12;
  const out = new Float32Array(acc.count * 3);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    const off = baseOffset + i * stride;
    out[i * 3] = view.getFloat32(off, true);
    out[i * 3 + 1] = view.getFloat32(off + 4, true);
    out[i * 3 + 2] = view.getFloat32(off + 8, true);
  }
  return out;
}

function readIndexAccessor(gltf: GltfRoot, bin: Uint8Array, accessorIndex: number): Uint32Array {
  const acc = gltf.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined) {
    throw new Error(`Index accessor ${accessorIndex} has no uncompressed bufferView`);
  }
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) {
    throw new Error(`Missing index bufferView ${acc.bufferView}`);
  }
  const baseOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Uint32Array(acc.count);
  if (acc.componentType === 5121) {
    for (let i = 0; i < acc.count; i++) out[i] = view.getUint8(baseOffset + i);
  } else if (acc.componentType === 5123) {
    for (let i = 0; i < acc.count; i++) out[i] = view.getUint16(baseOffset + i * 2, true);
  } else if (acc.componentType === 5125) {
    for (let i = 0; i < acc.count; i++) out[i] = view.getUint32(baseOffset + i * 4, true);
  } else {
    throw new Error(`Unsupported index componentType: ${acc.componentType}`);
  }
  return out;
}

function extractDracoFloatVec3(
  dracoMod: NodeDracoModule,
  decoder: DracoDecoderInstance,
  mesh: DracoMesh,
  uniqueId: number,
): Float32Array {
  const attr = decoder.GetAttributeByUniqueId(mesh, uniqueId);
  if (!attr || attr.ptr === 0) {
    throw new Error(`Draco attribute uniqueId=${uniqueId} not found`);
  }
  const numPoints = mesh.num_points();
  const components = attr.num_components();
  const byteLength = numPoints * components * 4;
  const ptr = dracoMod._malloc(byteLength);
  try {
    decoder.GetAttributeDataArrayForAllPoints(mesh, attr, dracoMod.DT_FLOAT32, byteLength, ptr);
    return new Float32Array(dracoMod.HEAPF32.buffer, ptr, numPoints * components).slice();
  } finally {
    dracoMod._free(ptr);
  }
}

/**
 * Decode a glTF primitive's `POSITION`, optional `NORMAL`, and triangle `indices`.
 * Transparently supports both `KHR_draco_mesh_compression` and raw uncompressed bufferViews.
 */
export function decodeGlbPrimitive(
  dracoMod: NodeDracoModule | null,
  gltf: GltfRoot,
  bin: Uint8Array,
  prim: GltfPrimitive,
): DecodedGlbPrimitive {
  const dracoExt = prim.extensions?.KHR_draco_mesh_compression;
  if (dracoExt) {
    if (!dracoMod) {
      throw new Error("Primitive uses KHR_draco_mesh_compression but NodeDracoModule was not provided");
    }
    const bv = gltf.bufferViews?.[dracoExt.bufferView];
    if (!bv) {
      throw new Error(`Missing Draco bufferView ${dracoExt.bufferView}`);
    }
    const offset = bv.byteOffset ?? 0;
    const encoded = new Int8Array(bin.buffer, bin.byteOffset + offset, bv.byteLength);
    const decoder = new dracoMod.Decoder();
    const mesh = new dracoMod.Mesh();
    try {
      const status = decoder.DecodeArrayToMesh(encoded, encoded.byteLength, mesh);
      if (!status.ok() || mesh.ptr === 0) {
        throw new Error(`Draco decode failed: ${status.error_msg()}`);
      }
      const posUniqueId = dracoExt.attributes.POSITION;
      if (posUniqueId === undefined) {
        throw new Error("Draco primitive missing POSITION uniqueId");
      }
      const positions = extractDracoFloatVec3(dracoMod, decoder, mesh, posUniqueId);
      const normUniqueId = dracoExt.attributes.NORMAL;
      const normals =
        normUniqueId !== undefined ? extractDracoFloatVec3(dracoMod, decoder, mesh, normUniqueId) : null;

      const numIndices = mesh.num_faces() * 3;
      const idxBytes = numIndices * 4;
      const idxPtr = dracoMod._malloc(idxBytes);
      let indices: Uint32Array;
      try {
        decoder.GetTrianglesUInt32Array(mesh, idxBytes, idxPtr);
        indices = new Uint32Array(dracoMod.HEAPU32.buffer, idxPtr, numIndices).slice();
      } finally {
        dracoMod._free(idxPtr);
      }
      return { positions, normals, indices };
    } finally {
      dracoMod.destroy(mesh);
      dracoMod.destroy(decoder);
    }
  }

  const posAccIdx = prim.attributes.POSITION;
  if (posAccIdx === undefined) {
    throw new Error("Primitive missing POSITION attribute");
  }
  const positions = readFloatVec3Accessor(gltf, bin, posAccIdx);
  const normAccIdx = prim.attributes.NORMAL;
  const normals = normAccIdx !== undefined ? readFloatVec3Accessor(gltf, bin, normAccIdx) : null;
  let indices: Uint32Array;
  if (prim.indices !== undefined) {
    indices = readIndexAccessor(gltf, bin, prim.indices);
  } else {
    const vertexCount = positions.length / 3;
    indices = new Uint32Array(vertexCount);
    for (let i = 0; i < vertexCount; i++) indices[i] = i;
  }
  return { positions, normals, indices };
}
