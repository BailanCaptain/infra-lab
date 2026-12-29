import { describe, expect, it } from "vitest";
import type { WikiPage } from "./pages";
import { configuredPins, configuredRefs } from "./repo-roots";
import { SIMULATED_WAVE3_REGISTRY } from "./version-registry.fixture";
import {
  activeVersionWindow,
  compareRange,
  crossCheck,
  resolveCompanionVllmRef,
  resolveVersionSha,
  retiredWindowRegex,
  VERSION_REGISTRY,
  versionRegistrySchema,
  withVerified,
} from "./versions";

const lines = (s: string) => s.split("\n");

describe("compareRange", () => {
  const from = lines("a\nb\ndef f():\n    return 128\nz");

  it("同一位置逐行相同 → same", () => {
    expect(compareRange(from, 3, 4, lines("x\ny\ndef f():\n    return 128\nw"))).toEqual({ verdict: "same" });
  });

  it("内容没变、行号挪了 → moved，并给出新起始行", () => {
    expect(compareRange(from, 3, 4, lines("x\ny\nnew\nnew2\ndef f():\n    return 128"))).toEqual({
      verdict: "moved",
      at: 5,
    });
  });

  it("行尾空白与 CRLF 不算改动", () => {
    expect(compareRange(from, 3, 4, lines("x\ny\ndef f():  \r\n    return 128\r"))).toEqual({
      verdict: "same",
    });
  });

  it("所引的那几行在目标版本里找不到 → changed", () => {
    expect(compareRange(from, 3, 4, lines("x\ny\ndef f():\n    return 64"))).toEqual({ verdict: "changed" });
  });

  it("目标版本没有这个文件 → gone", () => {
    expect(compareRange(from, 3, 4, null)).toEqual({ verdict: "gone" });
  });

  it("所引范围全是空行时不拿去全文搜（到处都能匹配上）", () => {
    expect(compareRange(lines("a\n\n\nb"), 2, 3, lines("q\nr\ns\n\n\nt"))).toEqual({ verdict: "changed" });
  });
});

function page(id: string, sources: string[], verified?: string[]): WikiPage {
  return { file: `concepts/${id}.md`, body: "", fm: { id, sources, verified } } as unknown as WikiPage;
}

describe("crossCheck", () => {
  const files: Record<string, string> = {
    "ascend@aaaaaaa1:f.py": "one\ntwo\nthree",
    "ascend@bbbbbbb2:f.py": "zero\none\ntwo\nthree",
    "ascend@aaaaaaa1:g.py": "keep\nme",
    "ascend@bbbbbbb2:g.py": "keep\nchanged",
  };
  const read = (repo: string, commit: string, path: string) =>
    files[`${repo}@${commit}:${path}`]?.split("\n") ?? null;
  const pairs = [{ repo: "ascend", from: "aaaaaaa1", to: "bbbbbbb2", toRef: "releases/v2" }];

  it("只比钉在 from 提交上的来源；main 的来源、URL 不参与", () => {
    const [r] = crossCheck(
      [page("p", ["ascend@aaaaaaa1:f.py#L1-L2", "ascend@ccccccc3:f.py#L1-L2", "https://example.com/doc"])],
      pairs,
      read,
    );
    expect(r?.items).toEqual([{ source: "ascend@aaaaaaa1:f.py#L1-L2", verdict: "moved", at: 2 }]);
    expect(r?.holds).toBe(true);
  });

  it("有一条 changed 或 gone，这页就不算在目标版本上成立", () => {
    const [r] = crossCheck(
      [page("p", ["ascend@aaaaaaa1:f.py#L1-L2", "ascend@aaaaaaa1:g.py#L1-L2"])],
      pairs,
      read,
    );
    expect(r?.items.map((i) => i.verdict)).toEqual(["moved", "changed"]);
    expect(r?.holds).toBe(false);
  });

  it("一条 from 来源都没有的页不出现在结果里", () => {
    expect(crossCheck([page("p", ["ascend@ccccccc3:f.py#L1"])], pairs, read)).toEqual([]);
  });
});

describe("withVerified", () => {
  const text = '---\nid: p\nsources:\n  - a@b:c#L1\nevidence: "C"\nupdated: "2026-09-21"\n---\n\n正文\n';

  it("没有 verified 时加在 evidence 前面", () => {
    expect(withVerified(text, ["main", "releases/v2"])).toContain(
      'verified: ["main", "releases/v2"]\nevidence: "C"',
    );
  });

  it("已有 verified 时合并去重，保持原有顺序", () => {
    const once = withVerified(text, ["main"]);
    expect(withVerified(once, ["releases/v2", "main"])).toContain('verified: ["main", "releases/v2"]\n');
    expect(withVerified(once, ["main"])).toBe(once);
  });

  it("保留 CRLF", () => {
    const crlf = text.replace(/\n/g, "\r\n");
    expect(withVerified(crlf, ["main"])).toContain('verified: ["main"]\r\nevidence');
  });

  it("A1.3: 支持多行 block YAML verified 列表并保留缩进、前后字段与换行符", () => {
    const block = [
      "---",
      "id: p",
      "verified:",
      "  - releases/v0.34.0",
      'evidence: "C"',
      'updated: "2026-10-01"',
      "---",
      "",
      "正文",
      "",
    ].join("\n");
    const updated = withVerified(block, ["releases/v0.34.0", "main"]);
    expect(updated).toContain('verified:\n  - releases/v0.34.0\n  - main\nevidence: "C"');
    expect(withVerified(updated, ["main"])).toBe(updated);

    const blockCrlf = block.replace(/\n/g, "\r\n");
    expect(withVerified(blockCrlf, ["main"])).toContain(
      "verified:\r\n  - releases/v0.34.0\r\n  - main\r\nevidence",
    );
  });
});

describe("wiki/versions.json single version registry", () => {
  it("stays in 100% SHA parity with wiki/seeds/vllm-ascend*.yaml active refs & exception pins", () => {
    const refs = configuredRefs(process.cwd());
    const pins = configuredPins(process.cwd());

    // The live seeds and registry move together during Wave 3. Keep validating both before and after that merge.
    const window = activeVersionWindow();
    expect(VERSION_REGISTRY.baseline).toBe(window[0]);
    expect(window).toEqual(
      VERSION_REGISTRY.baseline === "releases/v0.30.0"
        ? ["releases/v0.30.0", "releases/v0.32.0rc", "releases/v0.34.0", "main"]
        : ["releases/v0.34.0", "main"],
    );
    expect(Object.keys(VERSION_REGISTRY.versions).sort()).toEqual([...window].sort());
    const retired = retiredWindowRegex();
    for (const ref of window) {
      expect(retired.test(ref), ref).toBe(false);
      for (const sha of Object.values(VERSION_REGISTRY.versions[ref]!.repos)) {
        expect(retired.test(sha), sha).toBe(false);
      }
    }
    if (VERSION_REGISTRY.baseline === "releases/v0.34.0") {
      expect(VERSION_REGISTRY.exceptions["ascend-910b3-measured"]).toBeDefined();
      for (const { ref, versionPattern } of SIMULATED_WAVE3_REGISTRY.retired) {
        expect(VERSION_REGISTRY.retired).toContainEqual(expect.objectContaining({ ref, versionPattern }));
      }
    }

    for (const ref of VERSION_REGISTRY.activeWindow) {
      const entry = VERSION_REGISTRY.versions[ref]!;
      expect(entry.repos["vllm-ascend"]).toBe(refs["vllm-ascend"]?.[ref]);
      expect(entry.repos.vllm).toBe(refs.vllm?.[entry.vllmRef]);
      expect(resolveVersionSha("vllm-ascend", ref)).toBe(entry.repos["vllm-ascend"]);
      expect(resolveVersionSha("vllm", entry.vllmRef)).toBe(entry.repos.vllm);
      expect(resolveCompanionVllmRef(ref)).toBe(entry.vllmRef);
    }

    expect(VERSION_REGISTRY.exceptions.rfork.repos["vllm-ascend"]).toBe(
      pins["vllm-ascend"]?.["main-baseline"],
    );
    expect(VERSION_REGISTRY.exceptions["glm-5-3-flash"].repos["vllm-ascend"]).toBe(
      pins["vllm-ascend"]?.["glm-5-3-flash"],
    );
    expect(VERSION_REGISTRY.exceptions["glm-5-3-flash"].repos.vllm).toBe(pins.vllm?.["glm-5-3-flash-vllm"]);
  });

  it("derives retiredWindowRegex matching retired tags/SHAs while never retiring active versions or Exception B", () => {
    const reg = versionRegistrySchema.parse(SIMULATED_WAVE3_REGISTRY);
    expect(reg.baseline).toBe("releases/v0.34.0");
    expect(activeVersionWindow(reg)).toEqual(["releases/v0.34.0", "main"]);
    expect(reg.exceptions["ascend-910b3-measured"]?.allowedShas).toEqual([
      "c09d3e20",
      "ced6857a",
      "8d6180e2",
    ]);
    const re = retiredWindowRegex(reg);
    for (const sample of [
      "v0.30",
      "v0.30.0",
      "v0.32",
      "v0.32.0rc",
      "v0.32.0rc3",
      "c09d3e20",
      "ced6857a",
      "8b228fa5",
      "5df63a72",
      "v0.23.0",
      "0.26.0rc",
      "v0.30.0rc2",
      "2c59ff10",
      "2c59ff10abcdef0123456789abcdef0123456789",
      "2ed6cbba",
      "7d825229",
      "568afb3a",
    ]) {
      expect(re.test(sample), sample).toBe(true);
    }
    for (const active of [
      "0.30",
      "0.32",
      "0.30.0",
      "0.32.0rc",
      "v0.34.0",
      "main",
      "4fdaeb39",
      "0fc695fc",
      "db701c1f",
    ]) {
      expect(re.test(active), active).toBe(false);
    }
  });

  it("withVerified handles inline comments on verified: and quoted following YAML keys", () => {
    const raw = [
      "---",
      "id: demo",
      "verified: # tracked active window",
      "  - releases/v0.34.0",
      '"evidence": C',
      "---",
      "body",
    ].join("\n");
    const updated = withVerified(raw, ["main"]);
    expect(updated).toBe(
      [
        "---",
        "id: demo",
        "verified:",
        "  - releases/v0.34.0",
        "  - main",
        '"evidence": C',
        "---",
        "body",
      ].join("\n"),
    );

    const quotedKeyRaw = [
      "---",
      "id: demo",
      '"verified": ["releases/v0.34.0"]',
      "evidence: C",
      "---",
      "body",
    ].join("\n");
    const quotedUpdated = withVerified(quotedKeyRaw, ["main"]);
    expect(quotedUpdated.match(/verified/g)).toHaveLength(1);
    expect(quotedUpdated).toContain('verified: ["releases/v0.34.0", "main"]');
  });
});
