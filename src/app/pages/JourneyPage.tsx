import { useEffect } from "react";
import WaterTown from "../town/WaterTown";

export function JourneyPage() {
  useEffect(() => {
    document.title = "溪谷推理工坊 · AI Infra";
  }, []);
  return <WaterTown />;
}
