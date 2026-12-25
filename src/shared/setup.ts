import type { AgentId } from './types.ts';

export interface Setup {
  product: string; maker: string;
  /** Официальный установщик. Адрес и способ запуска взяты из документации производителя. */
  url: string; shell: 'bash' | 'sh'; docs: string;
  /** Что появится на Mac. */
  adds: string[];
  /** Команда официального входа. */
  login: string[];
  account: string;
  /** Где берут ключ. null: программа не умеет работать с ключом в таком режиме. */
  key: { note: string } | null;
}
// Сверено с документацией и самими установщиками 25 декабря 2026.
export const SETUP: Record<AgentId, Setup> = {
  claude: {
    product: 'Claude Code', maker: 'Anthropic', url: 'https://claude.ai/install.sh', shell: 'bash', docs: 'code.claude.com/docs/en/setup',
    adds: ['программа claude в папке ~/.local/bin', 'её файлы в ~/.local/share/claude и ~/.claude', 'дальше программа обновляется сама'],
    login: ['auth', 'login'], account: 'подписка Claude', key: { note: 'Ключ с сайта platform.claude.com. Действует и для чтения, и для правок.' },
  },
  codex: {
    product: 'Codex CLI', maker: 'OpenAI', url: 'https://chatgpt.com/codex/install.sh', shell: 'sh', docs: 'learn.chatgpt.com/docs/codex/cli',
    adds: ['программа codex в папке ~/.local/bin', 'её файлы в ~/.codex', 'строка с этой папкой в настройках Терминала (~/.zprofile или похожий файл)'],
    login: ['login'], account: 'аккаунт ChatGPT', key: { note: 'Ключ с сайта platform.openai.com. Действует только для чтения: для правок Codex требует обычный вход.' },
  },
  gemini: {
    product: 'Antigravity CLI', maker: 'Google', url: 'https://antigravity.google/cli/install.sh', shell: 'bash', docs: 'antigravity.google/docs/cli/install',
    adds: ['программа agy в папке ~/.local/bin', 'её файлы в ~/.gemini', 'строка с этой папкой в настройках Терминала (~/.zshrc, ~/.bash_profile, ~/.profile)'],
    login: ['login'], account: 'аккаунт Google', key: null,
  },
};
/** Та же команда, что в документации, только скрипт сначала скачивается целиком: оборванная загрузка ничего не выполнит. */
export const installCommand = (s: Setup) => `curl -fsSL ${s.url} | ${s.shell}`;
