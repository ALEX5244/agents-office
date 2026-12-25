/** Как человек выглядит в офисе. Хранится только в настройках на этом Mac, агентам не передаётся. */
export const HAIRS = { short: 'Короткая', long: 'Длинные волосы', bun: 'Пучок', curly: 'Кудри', none: 'Без волос' } as const;
export const HAIR_COLORS = { brown: ['Каштановый', '#5b3420'], black: ['Чёрный', '#1b1b22'], fair: ['Русый', '#c08a3e'], red: ['Рыжий', '#b5432a'], grey: ['Седой', '#c9cede'] } as const;
export const SHIRTS = { blue: ['Синяя', '#2b59c3'], green: ['Зелёная', '#23854f'], red: ['Красная', '#d93a2b'], pink: ['Розовая', '#c2417c'], grey: ['Серая', '#5b6485'] } as const;
export const NAME_MAX = 14;
export interface Me { name: string; hair: keyof typeof HAIRS; hairColor: keyof typeof HAIR_COLORS; shirt: keyof typeof SHIRTS }

const pick = <T extends object>(from: T, value: unknown, or: keyof T): keyof T => (typeof value === 'string' && Object.hasOwn(from, value) ? value as keyof T : or);
/** Из файла настроек и из окна берём только известные значения. */
export function cleanMe(value: unknown): Me {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const name = typeof v.name === 'string' ? [...v.name.replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, NAME_MAX).join('').trim() : '';
  return { name, hair: pick(HAIRS, v.hair, 'short'), hairColor: pick(HAIR_COLORS, v.hairColor, 'brown'), shirt: pick(SHIRTS, v.shirt, 'blue') };
}
