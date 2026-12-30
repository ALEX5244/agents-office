/** Вид офиса по часам этого Mac. Светлую или тёмную тему можно закрепить. */
export const THEMES = { time: 'По времени суток', light: 'Всегда светлая', dark: 'Всегда тёмная' } as const;
export type Theme = keyof typeof THEMES;
export type Phase = 'morning' | 'day' | 'evening' | 'night';
export const isTheme = (value: unknown): value is Theme => typeof value === 'string' && Object.hasOwn(THEMES, value);

export const phaseAt = (hour: number): Phase => (hour < 6 || hour >= 22 ? 'night' : hour < 11 ? 'morning' : hour < 18 ? 'day' : 'evening');
export const phaseNow = (theme: Theme, now = new Date()): Phase => (theme === 'light' ? 'day' : theme === 'dark' ? 'night' : phaseAt(now.getHours()));
export const isDark = (phase: Phase) => phase === 'evening' || phase === 'night';

/** Ёлка стоит с 1 декабря по 14 января, до старого Нового года. */
export const isFestive = (now = new Date()) => now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() <= 14);
