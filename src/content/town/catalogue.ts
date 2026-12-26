import { markers } from "../../sim/town/markers";
import { parkLandings, point } from "../../sim/town/world";
import { instrument, landmarks, type Probe } from "../../viz2d/town/probe";
import { pageDisplayTitle } from "../wiki/param-display";
import type { RegistryEntry } from "../wiki/schema";
import { binding } from "./binding";
import { chapterAt, chapters } from "./course";
import { courtName } from "./courts";

export const signs = {
  court: "顺读主院",
  wiki_lectern: "延伸水台",
  param_valve: "参数阀",
  archive_board: "档案屏",
};
export type Sign = keyof typeof signs;
const stops = chapters.map(({ id, num }) => ({
  id,
  kind: "court" as const,
  chapter: num,
  landing: parkLandings[num]!,
  probe: { kind: "court" as const, chapter: num, index: 0, position: instrument(num) },
}));
const waysides = markers.map((m) => ({
  id: binding[m.key],
  kind: m.kind,
  chapter: m.chapter,
  landing: point(...m.landing),
  probe: landmarks[m.index]!,
}));
export const sites = [...stops, ...waysides];
export type Site = (typeof sites)[number];
const byId = new Map(sites.map((site) => [site.id, site]));
export const siteAt = (id: string) => byId.get(id);
export const siteOf = (pin: Probe) =>
  pin.kind === "anchor" ? waysides[pin.index]! : stops[pin.chapter - 1]!;
export const mainSite = (chapter: number) => stops[chapter - 1]!;
export function catalogue(pages: readonly RegistryEntry[]) {
  const byId = new Map(pages.map((p) => [p.id, p]));
  return sites.flatMap((site) => {
    const page = byId.get(site.id);
    if (!page) return [];
    const title = pageDisplayTitle(page);
    const court = chapterAt(site.chapter);
    const tokens = [
      site.id,
      title,
      site.chapter,
      courtName(site.chapter),
      court.title,
      page.title,
      ...page.aliases,
      ...(page.legacyIds ?? []),
    ]
      .join(" ")
      .toLowerCase();
    return [{ site, title, page, tokens }];
  });
}
export function matches(text: string, tokens: string) {
  return text
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((t) => tokens.includes(t));
}
