import { describe, expect, it } from "vitest";
import { sanitizeDiagnosticText } from "./diagnosticSanitizer";
import { needsYamlAstRedaction, sanitizeDiagnosticTextFast } from "./fastCredentialRedactor";

describe("fastCredentialRedactor & needsYamlAstRedaction", () => {
  it("synchronously redacts CLI flags, env vars, URLs, headers, inline JSON, PEMs, tokens, and IPs without yaml AST", () => {
    const cli =
      "HF_TOKEN=hf_SecretToken9999999999 vllm serve Qwen/Qwen3-8B --api-key SECRET -tp 2 --host 10.20.30.40";
    expect(needsYamlAstRedaction(cli)).toBe(false);
    const cliRes = sanitizeDiagnosticTextFast(cli);
    expect(cliRes.sanitized).not.toContain("hf_SecretToken9999999999");
    expect(cliRes.sanitized).not.toContain("SECRET");
    expect(cliRes.sanitized).not.toContain("10.20.30.40");
    expect(cliRes.sanitized).toContain("--api-key [REDACTED]");
    expect(cliRes.sanitized).toContain("HF_TOKEN=[REDACTED_KEY]");
    expect(cliRes.sanitized).toContain("<REDACTED_IP>");

    const url = "https://alice:SuperSecretPass@internal.example.com:8443/v1/chat?api_key=abc123&model=qwen";
    expect(needsYamlAstRedaction(url)).toBe(false);
    const urlRes = sanitizeDiagnosticTextFast(url);
    expect(urlRes.sanitized).not.toContain("SuperSecretPass");
    expect(urlRes.sanitized).not.toContain("abc123");
    expect(urlRes.sanitized).toContain("[REDACTED_AUTH]@internal.example.com");
    expect(urlRes.sanitized).toContain("api_key=[REDACTED_KEY]");
    expect(urlRes.sanitized).toContain("model=qwen");

    const auth =
      'curl -H "Authorization: Bearer sk-live1234567890abcdef" -H "X-Api-Key: topkey" https://api.test';
    expect(needsYamlAstRedaction(auth)).toBe(false);
    const authRes = sanitizeDiagnosticTextFast(auth);
    expect(authRes.sanitized).not.toContain("sk-live1234567890abcdef");
    expect(authRes.sanitized).not.toContain("topkey");
    expect(authRes.sanitized).toContain("[REDACTED_TOKEN]");
    expect(authRes.sanitized).toContain("[REDACTED_KEY]");

    const jsonLine = '{"api_key": "my-secret-val", "max_num_batched_tokens": 8192, "eos_token_id": 151645}';
    expect(needsYamlAstRedaction(jsonLine)).toBe(false);
    const jsonRes = sanitizeDiagnosticTextFast(jsonLine);
    expect(jsonRes.sanitized).not.toContain("my-secret-val");
    expect(jsonRes.sanitized).toContain('"api_key": "[REDACTED_KEY]"');
    expect(jsonRes.sanitized).toContain('"max_num_batched_tokens": 8192');
    expect(jsonRes.sanitized).toContain('"eos_token_id": 151645');

    const versionAndPwd = "PWD=/workspace/app CANN version 8.0.0.1 --max-num-batched-tokens 4096";
    expect(needsYamlAstRedaction(versionAndPwd)).toBe(false);
    const benignRes = sanitizeDiagnosticTextFast(versionAndPwd);
    expect(benignRes.sanitized).toBe(versionAndPwd);
    expect(benignRes.redactionCount).toBe(0);

    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart123";
    expect(needsYamlAstRedaction(jwt)).toBe(false);
    expect(sanitizeDiagnosticTextFast(jwt).sanitized).toBe("[REDACTED_KEY]");

    const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEAtoken\n-----END RSA PRIVATE KEY-----";
    expect(sanitizeDiagnosticTextFast(pem).sanitized).toBe("[REDACTED_PRIVATE_KEY]");
  });

  it("flags multi-document YAML, key-newline mappings, indented blocks, anchors, flow YAML, collections, and order-independent K8s env pairs for full AST redaction", () => {
    // P1 #1 regression: boolean CLI flag (--trust-remote-code) must NEVER swallow subsequent --api-key
    const boolFlagCmd = "vllm serve Qwen/Qwen3-8B --trust-remote-code --api-key DEMO_VALUE --enforce-eager";
    expect(needsYamlAstRedaction(boolFlagCmd)).toBe(false);
    const boolFlagRes = sanitizeDiagnosticTextFast(boolFlagCmd);
    expect(boolFlagRes.sanitized).not.toContain("DEMO_VALUE");
    expect(boolFlagRes.sanitized).toContain("--trust-remote-code --api-key [REDACTED] --enforce-eager");

    // P1 #2 regressions: collection credential values & reversed value/name order MUST trigger AST redaction
    // AND fast redactor also scrubs inline array credentials as defense-in-depth.
    expect(needsYamlAstRedaction('{"api_key":["DEMO_VALUE"]}')).toBe(true);
    expect(sanitizeDiagnosticTextFast('{"api_key":["DEMO_VALUE"]}').sanitized).not.toContain("DEMO_VALUE");
    expect(needsYamlAstRedaction('{"value":"DEMO_VALUE","name":"HF_TOKEN"}')).toBe(true);

    const yamlSamples = [
      "---\nauth:\n  api_key: super-secret-123",
      "password:\n  hidden-yaml-secret",
      "api_key: |\n  multiline-secret-block",
      'defaults: &s "anchor-secret"\npassword: *s',
      "env:\n  - name: HF_TOKEN\n    value: hf_secret123456",
      "{auth: {password: flow-secret}}",
      '{"name": "HF_TOKEN", "value": "k8s-json-secret"}',
      '{"value": "k8s-reversed-secret", "name": "HF_TOKEN"}',
      '{"api_key": ["array-secret-val"]}',
      'curl -d "{\\"password\\":\\"escaped-secret\\"}" https://api.local',
    ];
    for (const sample of yamlSamples) {
      expect(needsYamlAstRedaction(sample), sample).toBe(true);
      const full = sanitizeDiagnosticText(sample);
      expect(full.sanitized).not.toMatch(
        /super-secret-123|hidden-yaml-secret|multiline-secret-block|anchor-secret|hf_secret123456|flow-secret|k8s-json-secret|k8s-reversed-secret|array-secret-val|escaped-secret/,
      );
    }
  });
});
