import { redactSensitiveText } from "../../../server/tool-evidence";
import {
  type KernelRow,
  MAX_KERNELS,
  MAX_NAME_LENGTH,
  normalizeTraceSummary,
} from "../../../src/sim/pareto/a3/traceSummary";

const invalid = () =>
  new Error("Invalid trace JSON. Expected a traceEvents array or an array of complete events.");
export const OUTPUT_LIMIT = 500_000;

type Frame = {
  kind: "root" | "object" | "array";
  next: "first" | "key" | "colon" | "value" | "separator";
  key?: string;
  events?: boolean;
  event?: Record<string, unknown>;
};

// Streaming JSON recognizer. Only the four direct fields of one event survive tokenization.
// No assumptions about line breaks, escaped quotes, args nesting or metadata field order.
async function readEvents(stream: AsyncIterable<string>, visit: (event: Record<string, unknown>) => void) {
  const stack: Frame[] = [{ kind: "root", next: "value" }];
  let found = false;
  function accept(token: string) {
    const frame = stack[stack.length - 1];
    if (token === "]" || token === "}") {
      if (
        frame.kind !== (token === "]" ? "array" : "object") ||
        (frame.next !== "first" && frame.next !== "separator")
      )
        throw invalid();
      stack.pop();
      if (frame.event) visit(frame.event);
      return;
    }
    if (frame.next === "separator") {
      if (token !== "," || frame.kind === "root") throw invalid();
      frame.next = frame.kind === "object" ? "key" : "value";
      return;
    }
    if (frame.next === "colon") {
      if (token !== ":") throw invalid();
      frame.next = "value";
      return;
    }
    if (frame.kind === "object" && frame.next !== "value") {
      if (!token.startsWith('"')) throw invalid();
      frame.key = JSON.parse(token);
      frame.next = "colon";
      return;
    }
    frame.next = "separator";
    const wrapper = stack.length === 2 && frame.kind === "object" && frame.key === "traceEvents";
    const events = wrapper || (frame.kind === "root" && token === "[");
    if (events) {
      if (found || token !== "[") throw invalid();
      found = true;
    }
    if (frame.events && token !== "{") throw invalid();
    if (token === "{" || token === "[") {
      if (stack.length > 256) throw invalid();
      // Record non-primitive values on recognized event fields so malformed fields (e.g. ph: [] / ph: {}) are never treated as omitted.
      if (frame.event && frame.key && ["ph", "name", "dur", "cat"].includes(frame.key)) {
        frame.event[frame.key] = Symbol.for("invalid-trace-field");
      }
      stack.push({
        kind: token === "{" ? "object" : "array",
        next: "first",
        events,
        event: frame.events ? {} : undefined,
      });
      return;
    }
    const value: unknown = JSON.parse(token);
    if (frame.event && frame.key && ["ph", "name", "dur", "cat"].includes(frame.key))
      frame.event[frame.key] = value;
  }

  let token = "";
  let quoted = false;
  let escaped = false;
  let start = true;
  try {
    for await (const chunk of stream) {
      for (let i = 0; i < chunk.length; i++) {
        const c = chunk[i];
        if (start) {
          start = false;
          if (c === "\uFEFF") continue;
        }
        if (token.length > 8 * 1024 * 1024) throw new Error("Trace token exceeds 8 MiB.");
        if (quoted) {
          token += c;
          if (escaped) escaped = false;
          else if (c === "\\") escaped = true;
          else if (c === '"') {
            accept(token);
            token = "";
            quoted = false;
          }
        } else if (c === '"') {
          if (token) throw invalid();
          token = c;
          quoted = true;
        } else if (" \r\n\t,:{}[]".includes(c)) {
          if (token) accept(token);
          token = "";
          if (",:{}[]".includes(c)) accept(c);
        } else token += c;
      }
    }
  } catch (error) {
    if (error instanceof SyntaxError) throw invalid();
    throw error;
  }
  if (token || !found || stack.length !== 1) throw invalid();
}

export async function summarizeTrace(stream: AsyncIterable<string>): Promise<string> {
  const totals = new Map<string, KernelRow>();
  const labels = new Set<string>();
  await readEvents(stream, ({ ph, name, dur, cat }) => {
    // Chrome trace X durations are microseconds. Ignore host annotations and non-duration metadata.
    if (ph !== undefined && ph !== "X") return;
    // Some Ascend exporters quote decimal durations.
    if (typeof dur === "string" && /^\d+(?:\.\d+)?$/.test(dur)) dur = Number(dur);
    if (
      typeof cat === "string" &&
      /^(cpu_op|user_annotation|python_function|cuda_runtime|cuda_driver|ascendcl|cann)$/i.test(cat)
    )
      return;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof dur !== "number" ||
      !Number.isFinite(dur) ||
      dur < 0
    )
      return;
    const label = name.trim();
    if (label.length > 8192) throw new Error("Event name exceeds 8192 characters.");
    let row = totals.get(label);
    if (!row) {
      if (totals.size >= 100_000)
        throw new Error("More than 100,000 distinct events. Split the trace by rank or time window.");
      const safe = redactSensitiveText(label);
      // Long template names and credential redaction can yield identical labels.
      let display = safe;
      let index = totals.size;
      while (display.length > MAX_NAME_LENGTH || labels.has(display)) {
        display = `${safe.slice(0, MAX_NAME_LENGTH - 16)}…#${++index}`;
      }
      labels.add(display);
      row = { name: display, count: 0, totalUs: 0 };
      totals.set(label, row);
    }
    row.count++;
    row.totalUs += dur;
    if (!Number.isFinite(row.totalUs)) throw new Error("Duration sum overflow.");
  });
  if (!totals.size) throw new Error("No complete events with a name and finite, non-negative dur (µs).");
  const sorted = [...totals.values()].sort((a, b) => b.totalUs - a.totalUs);
  const topKernels: KernelRow[] = [];
  // Reserve header, omitted count, closing delimiters and stdout newline, including JSON escaping.
  let bytes = 128;
  for (const row of sorted) {
    bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes >= OUTPUT_LIMIT || topKernels.length === MAX_KERNELS) break;
    topKernels.push(row);
  }
  const output = JSON.stringify(
    normalizeTraceSummary({ version: 1, topKernels, omittedKernels: sorted.length - topKernels.length }),
  );
  if (Buffer.byteLength(output) + 1 >= OUTPUT_LIMIT) throw new Error("Summary exceeds output budget.");
  return output;
}
