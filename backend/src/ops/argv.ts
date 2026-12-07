/** Minimal argv parser for the ops CLIs (zero-dep).
 *
 * Supports `--key value`, `--key=value`, and boolean `--flag`. The first
 * positional-looking token is ignored (node passes the script path in
 * argv[1]; callers pass process.argv.slice(2)).
 */
export function parseArgv(argv: string[]): Map<string, string | true> {
  const out = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--") || a.length === 2) continue;
    const eq = a.indexOf("=");
    if (eq > 2) {
      out.set(a.slice(2, eq), a.slice(eq + 1));
      continue;
    }
    const name = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      out.set(name, true);
    } else {
      out.set(name, next);
      i++;
    }
  }
  return out;
}

export function hasFlag(m: Map<string, string | true>, ...names: string[]): boolean {
  return names.some((n) => m.get(n) === true);
}

export function strOpt(
  m: Map<string, string | true>,
  name: string,
  opts: { env?: string[]; dflt?: string } = {},
): string {
  const v = m.get(name);
  if (typeof v === "string") return v;
  for (const e of opts.env ?? []) {
    const ev = process.env[e];
    if (ev !== undefined && ev !== "") return ev;
  }
  return opts.dflt ?? "";
}

export function required(m: Map<string, string | true>, name: string, hint: string): string {
  const v = m.get(name);
  if (typeof v === "string" && v !== "") return v;
  throw new Error(`missing --${name} (${hint})`);
}

export function numOpt(m: Map<string, string | true>, name: string, dflt: number): number {
  const v = m.get(name);
  if (typeof v !== "string") return dflt;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number, got ${v}`);
  return n;
}

export function usageError(msg: string): never {
  throw new Error(msg);
}
