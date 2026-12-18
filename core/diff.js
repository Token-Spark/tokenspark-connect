function splitLines(text) {
  const lines = String(text || '').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function unifiedDiff(before, after, filePath = 'config') {
  const a = splitLines(before);
  const b = splitLines(after);
  if (before === after) return `--- ${filePath}\n+++ ${filePath}\n（内容不变）`;
  let operations;
  if (a.length * b.length > 250000) {
    operations = [...a.map((line) => ['-', line]), ...b.map((line) => ['+', line])];
  } else {
    const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    operations = [];
    let i = 0; let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { operations.push([' ', a[i]]); i += 1; j += 1; }
      else if (table[i + 1][j] >= table[i][j + 1]) { operations.push(['-', a[i]]); i += 1; }
      else { operations.push(['+', b[j]]); j += 1; }
    }
    while (i < a.length) { operations.push(['-', a[i]]); i += 1; }
    while (j < b.length) { operations.push(['+', b[j]]); j += 1; }
  }
  const output = [`--- ${filePath}`, `+++ ${filePath}`];
  let start = 0;
  while (start < operations.length) {
    if (operations[start][0] === ' ') { start += 1; continue; }
    const endLimit = operations.length;
    let end = start;
    let changed = false;
    while (end < endLimit) {
      if (operations[end][0] !== ' ') changed = true;
      if (!changed && end > start) break;
      if (changed && operations[end][0] === ' ') {
        let run = 0;
        while (end + run < endLimit && operations[end + run][0] === ' ') run += 1;
        if (run > 6) { end += 3; break; }
      }
      end += 1;
    }
    const from = Math.max(0, start - 3);
    const to = Math.min(operations.length, end + 3);
    output.push('@@');
    for (const [kind, line] of operations.slice(from, to)) output.push(`${kind}${line}`);
    start = to;
  }
  return output.join('\n');
}

module.exports = { unifiedDiff };
