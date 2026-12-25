// Codex вызывает команды кодом вида `await tools.exec_command({cmd:"npm test"})`. Просьба выйти из защиты выглядит как ещё
// один параметр. Пропускаем только вызовы, где все параметры написаны прямо и входят в этот список.
const SAFE = new Set(['cmd', 'command', 'workdir', 'yield_time_ms', 'max_output_tokens', 'login', 'shell', 'tty', 'timeout_ms']);
const FORBIDDEN = /sandbox_permissions|require_escalated|additional_permissions/;

type Token = { word: string } | { mark: string } | { text: string };
/** Делит код на слова, знаки и строки. null: встретилось то, в чём нельзя быть уверенным. */
function tokens(code: string): Token[] | null {
  const out: Token[] = [];
  let i = 0;
  while (i < code.length) {
    const c = code[i]!, two = code.slice(i, i + 2);
    if (/\s/.test(c)) { i++; continue; }
    if (two === '//') { const end = code.indexOf('\n', i); i = end < 0 ? code.length : end; continue; }
    if (two === '/*') { const end = code.indexOf('*/', i + 2); if (end < 0) return null; i = end + 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < code.length && code[j] !== c) {
        if (c === '`' && code.startsWith('${', j)) { // подставляем только простое имя или поле
          const simple = /^\$\{[\w.\s?|"'-]*\}/.exec(code.slice(j));
          if (!simple) return null;
          j += simple[0].length; continue;
        }
        j += code[j] === '\\' ? 2 : 1;
      }
      if (j >= code.length) return null;
      out.push({ text: c === '`' ? '' : code.slice(i + 1, j) }); i = j + 1; continue;
    }
    const word = /^[\p{L}\p{N}_$]+/u.exec(code.slice(i))?.[0];
    if (word) { out.push({ word }); i += word.length; continue; }
    if (c === '\\') return null;
    if (c === '/') { // деление допустимо только после значения, иначе это регулярное выражение
      const before = out.at(-1);
      if (!before || ('mark' in before && !')]'.includes(before.mark))) return null;
    }
    out.push({ mark: c }); i++;
  }
  return out;
}
const word = (t?: Token) => (t && 'word' in t ? t.word : '');
/** Название параметра: словом или в обычных кавычках. Строка сравнивается как написана, поэтому коды вида \x62 не пройдут. */
const name = (t?: Token) => (t && 'text' in t ? t.text : word(t));
const mark = (t?: Token) => (t && 'mark' in t ? t.mark : '');

/** true: это обычная команда внутри защиты и ничего больше. */
export function isPlainCall(code: string): boolean {
  if (FORBIDDEN.test(code)) return false;
  if (/^\s*\{/.test(code)) { // вызов в виде JSON
    try { return Object.keys(JSON.parse(code) as object).every((key) => SAFE.has(key)); } catch { return false; }
  }
  const list = tokens(code);
  if (!list) return false;
  for (let i = 0; i < list.length; i++) {
    const w = word(list[i]);
    if (['eval', 'Function', 'constructor', 'globalThis', 'this', 'import', 'Reflect', 'Proxy', 'with'].includes(w)) return false;
    if (w === 'exec_command' && !(word(list[i - 2]) === 'tools' && mark(list[i - 1]) === '.')) return false;
    if (w !== 'tools') continue;
    if (mark(list[i + 1]) !== '.' || !word(list[i + 2])) return false;
    if (word(list[i + 2]) !== 'exec_command') continue;
    if (mark(list[i + 3]) !== '(' || mark(list[i + 4]) !== '{') return false;
    let depth = 1, key = true;
    for (let j = i + 5; depth; j++) {
      const t = list[j];
      if (!t) return false;
      const m = mark(t);
      if (depth === 1 && key && m !== '}') {
        const next = mark(list[j + 1]);
        if (!SAFE.has(name(t)) || ![':', ',', '}'].includes(next)) return false;
        key = false; continue;
      }
      if (m && '{[('.includes(m)) depth++;
      if (m && '}])'.includes(m)) depth--;
      if (m === ',' && depth === 1) key = true;
      if (!depth && mark(list[j + 1]) !== ')') return false;
    }
  }
  return true;
}
