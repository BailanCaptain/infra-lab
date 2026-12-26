import { expect, it } from "vitest";
import { parseDocLinks } from "./corpus";
import { GithubClient } from "./github";

it.each([
  [401, {}, "auth"],
  [403, { "x-ratelimit-remaining": "0" }, "rate-limit"],
  [429, {}, "rate-limit"],
  [404, {}, "not-found"],
] as const)("classifies %s without leaking credentials or response text", async (status, headers, kind) => {
  const client = new GithubClient("SECRET", async () => new Response("SECRET", { status, headers }));
  await expect(client.get("/repos/o/r/issues")).rejects.toMatchObject({ kind });
  await expect(client.get("/repos/o/r/issues")).rejects.not.toThrow(/SECRET/);
});

it("classifies network failures and rejects credential redirects", async () => {
  const client = new GithubClient("SECRET", async (_url, init) => {
    expect(init?.redirect).toBe("error");
    throw new Error("SECRET");
  });
  await expect(client.get("/repos/o/r/issues")).rejects.toMatchObject({ kind: "network" });
});

it("parses versioned documentation links without accepting traversal", () => {
  expect(
    parseDocLinks("See https://docs.vllm.ai/projects/ascend/en/v0.9.1/user_guide/configuration.html#foo"),
  ).toEqual([
    {
      url: "https://docs.vllm.ai/projects/ascend/en/v0.9.1/user_guide/configuration.html#foo",
      version: "v0.9.1",
      path: "user_guide/configuration.html",
    },
  ]);
  expect(parseDocLinks("https://docs.vllm.ai/projects/ascend/en/latest/%2e%2e/secrets.html")).toEqual([]);
});
