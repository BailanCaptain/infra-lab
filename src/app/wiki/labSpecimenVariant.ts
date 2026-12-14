export type LabSpecimenVariant = "kv-memory" | "roofline" | "device-memory" | "tensor-parallel";

export function resolveLabSpecimenVariant(pageId: string): LabSpecimenVariant | null {
  if (pageId === "kv-cache-memory-profiling") return "kv-memory";
  if (pageId === "roofline-and-metrics") return "roofline";
  if (pageId === "device-memory") return "device-memory";
  if (pageId === "tensor-parallel") return "tensor-parallel";
  return null;
}
