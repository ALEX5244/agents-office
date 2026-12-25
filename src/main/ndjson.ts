import { StringDecoder } from 'node:string_decoder';

/** Собирает строки JSON из кусков потока. Русские буквы могут прийти разрезанными пополам. */
export function jsonLines(onValue: (value: unknown) => void) {
  const decoder = new StringDecoder('utf8');
  let rest = '';
  const line = (text: string) => {
    if (!text.trim()) return;
    let value: unknown;
    try { value = JSON.parse(text); } catch { return; } // не JSON: служебный вывод программы
    onValue(value);
  };
  return {
    push(chunk: Buffer) {
      const parts = (rest + decoder.write(chunk)).split('\n');
      rest = parts.pop()!;
      parts.forEach(line);
    },
    end() { line(rest + decoder.end()); rest = ''; },
  };
}
