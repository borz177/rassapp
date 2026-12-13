export type AIMessageBlock = { kind: 'text'; text: string } | { kind: 'heading'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; headers: string[]; rows: string[][]; right: boolean[] };
const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(v => v.trim().replace(/\\\|/g, '|'));
const separator = (line: string) => line.includes('|') && cells(line).every(v => /^:?-{3,}:?$/.test(v));
export const hasReportTable = (text: string) => text.split('\n').some((line, i, lines) => i > 0 && separator(line) && lines[i - 1].includes('|'));
export const aiMessageBlocks = (text: string): AIMessageBlock[] => {
  const lines = String(text || '').split('\n'), out: AIMessageBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.includes('|') && i + 1 < lines.length && separator(lines[i + 1])) {
      const headers = cells(line), alignment = cells(lines[++i]);
      if (headers.length < 2 || headers.length !== alignment.length) { out.push({ kind: 'text', text: line }); continue; }
      const rows: string[][] = [];
      while (i + 1 < lines.length && lines[i + 1].trim().includes('|') && lines[i + 1].trim()) {
        const row = cells(lines[++i]);
        rows.push(headers.map((_, n) => row[n] || ''));
      }
      out.push({ kind: 'table', headers, rows, right: alignment.map(v => v.endsWith(':')) });
    } else if (/^#{1,4}\s/.test(line)) out.push({ kind: 'heading', text: line.replace(/^#{1,4}\s+/, '') });
    else {
      const match = /^(?:[*•-]|\d+[.)])\s+(.*)$/.exec(line);
      if (match) {
        const last = out.at(-1);
        if (last?.kind === 'list') last.items.push(match[1]);
        else out.push({ kind: 'list', items: [match[1]] });
      } else out.push({ kind: 'text', text: line });
    }
  }
  return out;
};
