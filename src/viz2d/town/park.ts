import { markers } from "../../sim/town/markers";
import { plots } from "../../sim/town/park";
import { cape } from "./cape";
import { workshopArt } from "./crafts";
import { Device } from "./device";
import { foundry } from "./foundry";
import { headwaters } from "./headwaters";
import { stands } from "./markers";
import { moorings } from "./moorings";
import type { Kit } from "./scene";
import { strait } from "./strait";

export function park(k: Kit, sheet: HTMLImageElement) {
  k.zone("docks", () => moorings(k));
  const place = workshopArt(k, sheet);
  stands(k, place, markers);
  for (const plot of plots)
    k.zone(plot.n, () => {
      const d = new Device(k, plot, place);
      if (plot.n < 17) headwaters(d);
      else if (plot.n < 30) foundry(d);
      else if (plot.n < 36) strait(d);
      else cape(d);
    });
}
