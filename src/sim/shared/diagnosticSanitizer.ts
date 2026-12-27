import {
  DIAGNOSTIC_C0_C1_CONTROL_RE,
  DIAGNOSTIC_INVISIBLE_FORMAT_RE,
  getUtf8ByteLength,
  measureMaxCharOrUtf8Bytes,
  measurePostNeutralizationLength,
  neutralizeDiagnosticPromptTokens,
  stripBoundedHtmlComments,
  stripDiagnosticControlAndInvisibleChars,
  WORKBENCH_REDACTION_MASKS,
} from "./redactorCore";
import { redactDiagnosticCredentials } from "./yamlRedactor";

export {
  DIAGNOSTIC_C0_C1_CONTROL_RE,
  DIAGNOSTIC_INVISIBLE_FORMAT_RE,
  getUtf8ByteLength,
  measureMaxCharOrUtf8Bytes,
  measurePostNeutralizationLength,
  neutralizeDiagnosticPromptTokens,
  stripBoundedHtmlComments,
  stripDiagnosticControlAndInvisibleChars,
  WORKBENCH_REDACTION_MASKS,
};

export function sanitizeDiagnosticText(raw: string): { sanitized: string; redactionCount: number } {
  const pass1 = redactDiagnosticCredentials(raw, WORKBENCH_REDACTION_MASKS);
  const stripped = stripDiagnosticControlAndInvisibleChars(pass1.text);
  if (stripped === pass1.text) {
    return { sanitized: stripped, redactionCount: pass1.count };
  }
  const pass2 = redactDiagnosticCredentials(stripped, WORKBENCH_REDACTION_MASKS);
  return { sanitized: pass2.text, redactionCount: pass1.count + pass2.count };
}
