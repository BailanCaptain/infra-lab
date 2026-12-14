import { useEffect, useState } from "react";
import {
  formatMathNumber,
  getMonographPalette,
  type MatrixRole,
  type MonographPalette,
} from "../scene-engine/monographPalette";

export { formatMathNumber, getMonographPalette, type MatrixRole, type MonographPalette };

function readIsBasalt(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.getAttribute("data-theme") === "basalt";
}

/** Live reactive hook tracking Porcelain Day vs Anodized Basalt Night (`data-theme="basalt"`). */
export function useMonographPalette(): MonographPalette {
  const [isBasalt, setIsBasalt] = useState<boolean>(readIsBasalt);

  useEffect(() => {
    const sync = () => setIsBasalt(readIsBasalt());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  return getMonographPalette(isBasalt);
}
