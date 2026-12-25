import type { AgentId } from './types.ts';

export interface Job { agent: AgentId; text: string }

const NAMES: Record<AgentId, string> = {
  claude: 'claude|клод|клауд',
  codex: 'codex|кодекс',
  gemini: 'gemini|джемини|гемини',
};
const ids = Object.keys(NAMES) as AgentId[];

const pattern = () => new RegExp(`(?:^|\\n)\\s*@?(${ids.map((id) => NAMES[id]).join('|')})\\s*[:,]\\s*|@(${ids.map((id) => NAMES[id]).join('|')})[:,]?\\s+`, 'gi');
/** Обращаются ли в тексте к кому-то по имени. */
export const hasNames = (text: string) => pattern().test(text);

/** Делит общий текст на задания: «Имя: задание» или «@имя задание». Без имён задание получают все. */
export function parseTask(text: string): Job[] {
  const re = pattern();
  const hits = [...text.matchAll(re)];
  const whole = text.trim();
  if (!hits.length) return whole ? ids.map((agent) => ({ agent, text: whole })) : [];
  const common = text.slice(0, hits[0]!.index).trim();
  return hits.flatMap((hit, i) => {
    const name = hit[1] ?? hit[2] ?? '';
    const agent = ids.find((id) => new RegExp(`^(${NAMES[id]})$`, 'i').test(name))!;
    const own = text.slice(hit.index + hit[0].length, hits[i + 1]?.index).trim();
    // Имя без задания пропускаем, даже если перед ним был общий текст.
    return own ? [{ agent, text: common ? `${common}\n${own}` : own }] : [];
  });
}
