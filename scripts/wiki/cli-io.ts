export interface CliIo {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
  readonly warn?: ((line: string) => void) | undefined;
}

export interface CliResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export const DEFAULT_CLI_IO: CliIo = {
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  warn: (line) => console.warn(line),
};

export function createCliChannel(io?: CliIo): {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
  readonly warn: (line: string) => void;
  readonly result: (status: number) => CliResult;
} {
  const out: string[] = [];
  const err: string[] = [];
  const emitOut = io?.stdout;
  const emitErr = io?.stderr;
  const emitWarn = io?.warn ?? io?.stderr;
  return {
    stdout(line: string) {
      out.push(`${line}\n`);
      emitOut?.(line);
    },
    stderr(line: string) {
      err.push(`${line}\n`);
      emitErr?.(line);
    },
    warn(line: string) {
      err.push(`${line}\n`);
      emitWarn?.(line);
    },
    result(status: number): CliResult {
      return { status, stdout: out.join(""), stderr: err.join("") };
    },
  };
}
