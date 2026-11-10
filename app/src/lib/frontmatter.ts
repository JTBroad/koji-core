// Split "---\nkey: value\n---\nbody" into its key/value lines and the body. Text without frontmatter is all body.
// `value` cleans each raw value (default: trim).
export function frontmatter(text: string, value: (raw: string) => string = (v) => v.trim()): { fm: Record<string, string>; body: string } {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const fm: Record<string, string> = {};
  for (const line of (m?.[1] ?? '').split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (kv) fm[kv[1]] = value(kv[2]);
  }
  return { fm, body: m ? text.slice(m[0].length) : text };
}
