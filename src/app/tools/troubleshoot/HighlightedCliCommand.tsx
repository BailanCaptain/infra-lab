const CLI_TOKEN_RE =
  /(\b[A-Z][A-Z0-9_]{2,}=[^\s'"]+|\B--[a-zA-Z0-9][a-zA-Z0-9._-]*(?:=[^\s'"]+)?|\b(?:EI|EZ|EH|EC)\d{4}\b|\|\s*grep\b|\|\s*awk\b|\|\s*tail\b|\|\s*head\b)/g;

export function HighlightedCliCommand({ command }: { command: string }) {
  const parts: Array<{ offset: number; text: string; kind: "plain" | "env" | "flag" | "err" | "pipe" }> = [];
  let lastIndex = 0;
  CLI_TOKEN_RE.lastIndex = 0;
  let match = CLI_TOKEN_RE.exec(command);
  while (match !== null) {
    if (match.index > lastIndex) {
      parts.push({ offset: lastIndex, text: command.slice(lastIndex, match.index), kind: "plain" });
    }
    const token = match[0];
    const kind = token.startsWith("--")
      ? "flag"
      : token.startsWith("|")
        ? "pipe"
        : /^(?:EI|EZ|EH|EC)\d{4}$/.test(token)
          ? "err"
          : "env";
    parts.push({ offset: match.index, text: token, kind });
    lastIndex = match.index + token.length;
    match = CLI_TOKEN_RE.exec(command);
  }
  if (lastIndex < command.length) {
    parts.push({ offset: lastIndex, text: command.slice(lastIndex), kind: "plain" });
  }
  return (
    <code className="wt-ts-cmd-block" data-testid="troubleshoot-cli-highlight">
      {parts.map((part) =>
        part.kind === "plain" ? (
          part.text
        ) : (
          <span key={`${part.offset}-${part.kind}`} className={`wt-cli-tok is-${part.kind}`}>
            {part.text}
          </span>
        ),
      )}
    </code>
  );
}
