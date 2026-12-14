import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { rename as renameAsync } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { saveRawSnapshot } from "../scripts/wiki/raw";
import { handbookFixture, wikiFixture } from "../scripts/wiki/test-fixture";
import {
  materializeSnapshot,
  readKnowledgeSnapshot,
  readReaderSnapshot,
  verifySnapshotAsync,
  watchSandboxTurn,
} from "./snapshot";

const fixtures: ReturnType<typeof wikiFixture>[] = [];
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});
vi.mock("node:fs/promises", async (original) => {
  const fsp = await original<typeof import("node:fs/promises")>();
  return { ...fsp, rename: vi.fn(fsp.rename) };
});
const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
const fsp = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
afterEach(() => {
  vi.mocked(renameSync).mockImplementation(fs.renameSync);
  vi.mocked(renameAsync).mockImplementation(fsp.rename);
  for (const f of fixtures.splice(0)) f.cleanup();
});
it("publishes a complete snapshot even when Windows refuses all directory renames", async () => {
  const f = wikiFixture();
  fixtures.push(f);
  f.write("wiki/HANDBOOK.md", handbookFixture());
  const snapshot = await readKnowledgeSnapshot(f.root);
  vi.mocked(renameSync).mockImplementation((from, to) => {
    if (statSync(from).isDirectory())
      throw Object.assign(new Error("directory rename denied"), { code: "EPERM" });
    fs.renameSync(from, to);
  });
  vi.mocked(renameAsync).mockImplementation(async (from, to) => {
    if (statSync(from).isDirectory())
      throw Object.assign(new Error("directory rename denied"), { code: "EPERM" });
    await fsp.rename(from, to);
  });
  const [location, concurrent] = await Promise.all([
    materializeSnapshot(f.root, snapshot),
    materializeSnapshot(f.root, snapshot),
  ]);
  expect(concurrent).toBe(location);
  expect(await materializeSnapshot(f.root, snapshot)).toBe(location);
  expect(readFileSync(join(location, "HANDBOOK.md"), "utf8")).toContain("fixture");
});
it("a failed ready pointer publishes nothing, and a tampered pointer is refused", async () => {
  const f = wikiFixture();
  fixtures.push(f);
  f.write("wiki/HANDBOOK.md", handbookFixture());
  const snapshot = await readKnowledgeSnapshot(f.root);
  const pointer = join(f.root, "tools/wiki-runtime/knowledge", `${snapshot.revision}.json`);
  vi.mocked(renameSync).mockImplementation((from, to) => {
    if (to === pointer) throw Object.assign(new Error("permission denied"), { code: "EPERM" });
    fs.renameSync(from, to);
  });
  vi.mocked(renameAsync).mockImplementation(async (from, to) => {
    if (to === pointer) throw Object.assign(new Error("permission denied"), { code: "EPERM" });
    await fsp.rename(from, to);
  });
  await expect(materializeSnapshot(f.root, snapshot)).rejects.toThrow("permission denied");
  expect(existsSync(pointer)).toBe(false);
  vi.mocked(renameSync).mockImplementation(fs.renameSync);
  vi.mocked(renameAsync).mockImplementation(fsp.rename);
  await materializeSnapshot(f.root, snapshot);
  writeFileSync(pointer, JSON.stringify("../outside"));
  await expect(materializeSnapshot(f.root, snapshot)).rejects.toThrow(/快照/);
});
it("uses one content revision for metadata, body, rules and archived evidence", async () => {
  const f = wikiFixture();
  fixtures.push(f);
  f.write("wiki/HANDBOOK.md", handbookFixture());
  const raw = saveRawSnapshot(join(f.root, "wiki"), "默认值为 1。\n");
  const page = `---\nid: a\ntitle: A\ntype: source\nsummary: 默认值为 1\nsources: [raw:${raw.slice(4)}#L1]\nevidence: I\nupdated: '2026-09-15'\n---\n## 一句话\n默认值为 1。\n`;
  f.write("wiki/sources/a.md", page);
  const first = await readKnowledgeSnapshot(f.root);
  expect(await readKnowledgeSnapshot(f.root)).toBe(first);
  const reader = await readReaderSnapshot(f.root);
  expect(await readReaderSnapshot(f.root)).toBe(reader);
  expect(first.revision).toMatch(/^[a-f0-9]{64}$/);
  const location = await materializeSnapshot(f.root, first);
  expect(location).not.toBe(join(f.root, "wiki"));
  f.write("wiki/sources/a.md", page.replaceAll("默认值为 1", "默认值为 2"));
  expect(readFileSync(join(location, "sources/a.md"), "utf8")).toBe(page);
  expect(readFileSync(join(location, raw), "utf8")).toBe("默认值为 1。\n");
  const second = await readKnowledgeSnapshot(f.root);
  expect(second.revision).not.toBe(first.revision);
  expect((await readReaderSnapshot(f.root)).revision).toBe(second.revision);
  expect((await readKnowledgeSnapshot(f.root)).revision).toBe(second.revision);
  expect(await materializeSnapshot(f.root, first)).toBe(location);
  writeFileSync(join(location, "sources/a.md"), "tampered");
  await expect(materializeSnapshot(f.root, first)).rejects.toThrow(/快照/);
});

it("verifySnapshotAsync validates FileStamp + readFiles asynchronously, honors WIKI_STRICT_SANDBOX_VERIFY, and releases turn watchers cleanly", async () => {
  const f = wikiFixture();
  fixtures.push(f);
  f.write("wiki/HANDBOOK.md", handbookFixture());
  const raw = saveRawSnapshot(join(f.root, "wiki"), "沙盒校验原文。\n");
  f.write(
    "wiki/sources/a.md",
    `---\nid: a\ntitle: A\ntype: source\nsummary: 沙盒校验\nsources: [raw:${raw.slice(4)}#L1]\nevidence: I\nupdated: '2026-09-15'\n---\n## 一句话\n沙盒校验。\n`,
  );
  const snapshot = await readKnowledgeSnapshot(f.root);
  const location = await materializeSnapshot(f.root, snapshot);

  const turn = watchSandboxTurn(location);
  try {
    await verifySnapshotAsync(f.root, location, snapshot, { readFiles: new Set(["sources/a.md"]) });
    const prevStrict = process.env.WIKI_STRICT_SANDBOX_VERIFY;
    process.env.WIKI_STRICT_SANDBOX_VERIFY = "1";
    try {
      await verifySnapshotAsync(f.root, location, snapshot);
    } finally {
      if (prevStrict === undefined) delete process.env.WIKI_STRICT_SANDBOX_VERIFY;
      else process.env.WIKI_STRICT_SANDBOX_VERIFY = prevStrict;
    }
    writeFileSync(join(location, "sources/a.md"), "tampered-async");
    await expect(
      verifySnapshotAsync(f.root, location, snapshot, { readFiles: new Set(["sources/a.md"]) }),
    ).rejects.toThrow(/快照被修改或含额外文件/);
  } finally {
    turn.release();
  }

  // Restore clean file, run forced verify inside an active turn -> release -> next turn must keep a live watcher and still detect tampering.
  const originalPage = snapshot.files.find((x) => x.file === "sources/a.md")!.text;
  writeFileSync(join(location, "sources/a.md"), originalPage);
  const turnA = watchSandboxTurn(location);
  try {
    await verifySnapshotAsync(f.root, location, snapshot, { forceFullBytes: true });
  } finally {
    turnA.release();
  }
  const turnB = watchSandboxTurn(location);
  try {
    expect(turnB.isClean()).toBe(true);
    writeFileSync(join(location, "sources/a.md"), "tampered-next-turn");
    await new Promise((r) => setTimeout(r, 60));
    expect(turnB.dirtyChanged()).toBe(true);
    expect(turnB.isClean()).toBe(false);
    await expect(
      verifySnapshotAsync(f.root, location, snapshot, { forceFullBytes: !turnB.isClean() }),
    ).rejects.toThrow(/快照被修改或含额外文件/);
  } finally {
    turnB.release();
  }
});
