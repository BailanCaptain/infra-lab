import { validateBenchmarks } from "./benchmarks";
import raw from "./public.json";

// Shared pinned data for the studio, paired historical comparisons and CLI.
export const corpus = validateBenchmarks(raw);
