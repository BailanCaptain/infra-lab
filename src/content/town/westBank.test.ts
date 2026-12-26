import { expect, it } from "vitest";
import { PRIMARY_READING_PATH, PRIMARY_READING_STOPS } from "../wiki/reading-paths";
import registry from "../wiki/registry.json";
import { courts } from "./westBank";

it("西岸六院与第五幕的章节顺序、ID 和知识库标题严格一致", () => {
  const fifth = PRIMARY_READING_PATH.acts.find((a) => a.number === 5)!;
  expect(courts.map((c) => c.id)).toEqual([17, 18, 19, 20, 21, 22]);
  expect(courts.map((c) => c.chapterId)).toEqual(fifth.stops.map((s) => s.id));
  for (const { id, chapterId, title } of courts) {
    expect(PRIMARY_READING_STOPS[id - 1]?.id).toBe(chapterId);
    expect(registry.pages.find((p) => p.id === chapterId)?.title).toBe(title);
  }
});
