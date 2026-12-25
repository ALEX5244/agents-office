/** Находит адреса сайтов в ответе агента. Подпись ссылки всегда совпадает с тем, куда она ведёт. */
export type Piece = string | { text: string; url: string };
const END = /[.,;:!?'’*_…]$/;
const FIND = /https?:\/\/[^\s<>"«»`|]+|(?<![\p{L}\p{N}_@./-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+(?:ru|рф|com|net|org|kz|by|uz|su|info|shop|store|online|pro)(?![\p{L}\p{N}_@-]|\.[\p{L}\p{N}])(?:[/?#][^\s<>"«»`|]*)?/giu;

/** Только обычные сайты. Адрес вида https://bank.ru@другой.сайт не пропускаем: он выглядит не тем, что есть. */
export function safeUrl(text: unknown): string | null {
  if (typeof text !== 'string' || text.length > 4000) return null;
  try {
    const u = new URL(text);
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && u.hostname ? u.href : null;
  } catch { return null; }
}

export function splitLinks(text: string): Piece[] {
  const out: Piece[] = [];
  let from = 0;
  for (const m of text.matchAll(FIND)) {
    let found = m[0];
    for (;;) { // знак в конце предложения и лишняя скобка в адрес не входят
      const last = found.at(-1)!, open = { ')': '(', ']': '[', '}': '{' }[last];
      if (END.test(found) || (open && found.split(open).length < found.split(last).length)) found = found.slice(0, -1); else break;
    }
    const url = safeUrl(/^https?:/i.test(found) ? found : `https://${found}`);
    if (!url) continue;
    if (m.index > from) out.push(text.slice(from, m.index));
    out.push({ text: found, url });
    from = m.index + found.length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}
