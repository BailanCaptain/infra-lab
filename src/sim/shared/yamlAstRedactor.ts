/**
 * Lazy-loaded full YAML 1.2 AST + deep diagnostic credential redactor entry point.
 * Dynamically imported by `QuickSearch` when the modal opens or when an input contains
 * multi-document/mapping YAML syntax so the `yaml` AST parser stays out of the cold Ctrl+K closure.
 */
export { sanitizeDiagnosticText } from "./diagnosticSanitizer";
export { redactDiagnosticCredentials, redactYamlCredentials } from "./yamlRedactor";
