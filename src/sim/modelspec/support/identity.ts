/** Map only known repositories to upstream matrix rows. A quantized fork,
 * local rename or an unrelated checkpoint with the same short name cannot
 * inherit a support mark. Discovery uses the very same mapping. */
const groups: Readonly<Record<string, readonly string[]>> = {
  "Qwen3-Dense": ["0.6", "1.7", "4", "8", "14", "32"].map((n) => `Qwen/Qwen3-${n}B`),
  "Qwen3.5-Dense": ["2", "4", "9"].map((n) => `Qwen/Qwen3.5-${n}B`),
  "Qwen3.5-27B/Qwen3.6-27B": ["Qwen/Qwen3.5-27B", "Qwen/Qwen3.6-27B"],
  "Qwen3-Coder-30B-A3B": ["Qwen/Qwen3-Coder-30B-A3B-Instruct"],
  "Qwen3-Next": ["Qwen/Qwen3-Next-80B-A3B-Instruct", "Qwen/Qwen3-Next-80B-A3B-Thinking"],
  "Qwen3-VL": ["Qwen/Qwen3-VL-8B-Instruct"],
  "Qwen3-VL-30B-A3B": ["Qwen/Qwen3-VL-30B-A3B-Instruct"],
  "Qwen3-VL-235B-A22B": ["Qwen/Qwen3-VL-235B-A22B-Instruct"],
  "DeepSeek-V3/3.1": ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-V3.1"],
  "MiniMax-M2.5/2.7": ["MiniMaxAI/MiniMax-M2.5", "MiniMaxAI/MiniMax-M2.7"],
  Hy4: ["tencent/HY4"],
  "Hy4-Flash": ["tencent/Hy4-flash"],
};
export function matrixRepos(label: string): readonly string[] {
  const name = label
    .replace(/\s*\(Experimental\)\s*$/i, "")
    .replaceAll(/\s*\/\s*/g, "/")
    .trim();
  if (Object.hasOwn(groups, name)) return groups[name]!;
  if (/^Qwen[34](?:\.\d+)?-(?:[\d.]+[BT](?:-A\d+B)?|Flash-Next)$/.test(name)) return [`Qwen/${name}`];
  if (/^DeepSeek-(?:V3(?:\.\d+)?|V4(?:\.1)?-(?:Flash|Pro)|R1)$/.test(name)) return [`deepseek-ai/${name}`];
  if (/^GLM-5(?:\.\d+)?(?:-Flash)?$/.test(name)) return [`zai-org/${name}`];
  if (/^Kimi-K(?:2-Thinking|2\.[56]|3|3\.1-Pro)$/.test(name)) return [`moonshotai/${name}`];
  if (/^MiniMax-M3(?:\.1-Flash)?$/.test(name)) return [`MiniMaxAI/${name}`];
  return [];
}
