import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from "@gltf-transform/extensions";
import { dedup, draco, prune, weld } from "@gltf-transform/functions";

interface Draco3dGltfModule {
  createEncoderModule(): Promise<unknown>;
  createDecoderModule(): Promise<unknown>;
}

const DEFAULT_ASSETS_DIR = path.resolve(process.cwd(), "public/experiences/whole/assets");

function parseCliFlags(argv: readonly string[]): {
  readonly force: boolean;
  readonly normalBits: number;
  readonly dir: string;
} {
  let force = false;
  let normalBits = 14;
  let dir = DEFAULT_ASSETS_DIR;
  for (const arg of argv) {
    if (arg === "--force") {
      force = true;
    } else if (arg.startsWith("--normal-bits=")) {
      const parsed = Number(arg.slice("--normal-bits=".length));
      if (!Number.isInteger(parsed) || parsed < 8 || parsed > 16) {
        throw new Error(`Invalid --normal-bits value: ${arg} (expected integer 8..16)`);
      }
      normalBits = parsed;
    } else if (arg.startsWith("--dir=")) {
      dir = path.resolve(process.cwd(), arg.slice("--dir=".length));
    }
  }
  return { force, normalBits, dir };
}

async function main(): Promise<void> {
  const { force, normalBits, dir } = parseCliFlags(process.argv.slice(2));
  const require = createRequire(import.meta.url);
  const draco3d = require("draco3dgltf") as Draco3dGltfModule;

  const [encoderModule, decoderModule] = await Promise.all([
    draco3d.createEncoderModule(),
    draco3d.createDecoderModule(),
  ]);

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    "draco3d.encoder": encoderModule,
    "draco3d.decoder": decoderModule,
  });

  const files = fs
    .readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith(".glb"))
    .sort();

  if (files.length === 0) {
    throw new Error(`No .glb files found in ${dir}`);
  }

  let totalBefore = 0;
  let totalAfter = 0;

  for (const name of files) {
    const filePath = path.join(dir, name);
    const beforeBytes = fs.statSync(filePath).size;
    totalBefore += beforeBytes;

    const doc = await io.read(filePath);
    const alreadyCompressed = doc
      .getRoot()
      .listExtensionsUsed()
      .some((ext) => ext.extensionName === KHRDracoMeshCompression.EXTENSION_NAME);

    if (alreadyCompressed && !force) {
      totalAfter += beforeBytes;
      console.log(
        `skip  ${name.padEnd(22)} ${(beforeBytes / 1024).toFixed(2).padStart(8)} KB (already Draco)`,
      );
      continue;
    }

    await doc.transform(
      dedup(),
      // Keep semantic empty parent/leaf nodes and custom extras (`kind`, `explodeY`, `explodeZ`).
      prune({ keepExtras: true, keepLeaves: true }),
      weld(),
      draco({
        method: "edgebreaker",
        encodeSpeed: 3,
        decodeSpeed: 7,
        quantizationVolume: "mesh",
        quantizePosition: 16,
        quantizeNormal: normalBits,
        quantizeTexcoord: 12,
        quantizeColor: 8,
        quantizeGeneric: 12,
      }),
    );

    const outBinary = await io.writeBinary(doc);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, outBinary);
    fs.renameSync(tmpPath, filePath);

    const afterBytes = outBinary.byteLength;
    totalAfter += afterBytes;
    const savedPct = ((1 - afterBytes / beforeBytes) * 100).toFixed(1);
    console.log(
      `draco ${name.padEnd(22)} ${(beforeBytes / 1024).toFixed(2).padStart(8)} KB -> ${(afterBytes / 1024).toFixed(2).padStart(7)} KB (-${savedPct}%)`,
    );
  }

  const savedBytes = totalBefore - totalAfter;
  console.log(
    `TOTAL (${files.length} files, pos=16 norm=${normalBits}): ${(totalBefore / (1024 * 1024)).toFixed(2)} MiB (${(totalBefore / 1e6).toFixed(2)} MB) -> ${(totalAfter / (1024 * 1024)).toFixed(2)} MiB (${(totalAfter / 1e6).toFixed(2)} MB), saved ${(savedBytes / (1024 * 1024)).toFixed(2)} MiB (${(savedBytes / 1e6).toFixed(2)} MB, -${((savedBytes / totalBefore) * 100).toFixed(1)}%)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
