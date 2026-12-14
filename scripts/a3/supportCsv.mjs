// The same Vite ?raw imports used by the deployment workbench in the
// browser. Limit the Node loader to the three pinned support tables.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const support = new Set(
  ["models", "versions", "weights"].map(
    (name) => new URL("../../src/sim/modelspec/support/" + name + ".csv?raw", import.meta.url).href,
  ),
);
registerHooks({
  load(url, context, next) {
    if (!support.has(url)) return next(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")),
    };
  },
});
