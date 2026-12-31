import {
  sanitizeDiagnosticConnectorLabel,
  sanitizeDiagnosticTextFast,
} from "../../sim/shared/fastCredentialRedactor";

/** Preserve identifiers already supplied in a URL. Never copy an unknown label out of a local script. */
export function safeUrlConnector(raw: string): string {
  const name = raw.trim();
  if (/^[a-z][a-z0-9._-]{0,63}$/i.test(name) && !sanitizeDiagnosticTextFast(name).redactionCount) return name;
  return sanitizeDiagnosticConnectorLabel(name);
}
