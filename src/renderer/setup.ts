// Мастер первого запуска «Собери команду».
import { installCommand, SETUP } from '../shared/setup.ts';
import type { AgentId, AgentInfo, ChangeResult, OfficeApi } from '../shared/types.ts';
import { HAIR_COLORS, HAIRS, SHIRTS, type Me } from '../shared/me.ts';
import { Boss } from './boss.ts';
import { $, button, el } from './dom.ts';

interface Member { id: AgentId; name: string; color: string; info: () => AgentInfo | null; check: (action?: () => Promise<AgentInfo>) => Promise<void> }
const STATE = { ready: 'готов', login: 'нужно войти', missing: 'не установлен', error: 'есть проблема' };

export class Team {
  readonly #office: OfficeApi;
  readonly #rows = new Map<AgentId, Row>();
  onclose: () => void = () => {};

  constructor(office: OfficeApi, members: Member[]) {
    this.#office = office;
    for (const m of members) { const row = new Row(office, m, () => this.#summary()); this.#rows.set(m.id, row); $('team').append(row.node); }
    office.onInstall((id, text) => this.#rows.get(id)?.log(text));
    $('setupdone').onclick = () => { void office.finishSetup(); this.show(false); this.onclose(); };
    $('teamopen').onclick = () => this.show(true);
    // Человек вернулся из «Терминала» или после установки git: смотрим, что изменилось.
    window.addEventListener('focus', () => { if (!$('setup').hidden) { for (const row of this.#rows.values()) row.returned(); void this.#git(); } });
  }
  show(value: boolean) {
    $('setup').hidden = !value;
    document.body.classList.toggle('setting', value);
    scrollTo(0, 0);
    if (value) { this.update(); void this.#git(); }
  }
  update(id?: AgentId) { for (const [key, row] of this.#rows) if (!id || id === key) row.draw(); this.#summary(); }
  #summary() {
    const ready = [...this.#rows.values()].filter((r) => r.ready).length;
    $('setupdone').textContent = ready ? 'Начать работу' : 'Пока без агентов';
    $('setupsum').textContent = ready ? `Готовы: ${ready} из ${this.#rows.size}. Остальных можно добавить позже кнопкой «Команда».` : 'Нужен хотя бы один готовый агент, чтобы раздавать задания.';
  }
  async #git() {
    const problem = await this.#office.gitProblem();
    $('gitstate').textContent = problem ? 'не установлен' : 'готово'; $('gitstate').className = `state ${problem ? 'login' : 'ready'}`;
    $('gittext').textContent = problem ? 'Чтобы агенты могли править файлы, нужны бесплатные инструменты разработчика Apple (в них есть git). Для чтения и вопросов они не нужны.' : 'Агенты смогут править файлы в отдельных копиях проекта.';
    $('gitget').hidden = !problem;
    $('gitget').onclick = () => { void this.#office.installGit(); $('gittext').textContent = 'Подтверди установку в окне macOS. Она может занять несколько минут, потом вернись сюда.'; };
  }
}

/** Имя и внешность. Сразу видны в примере рядом и в офисе. */
export class Mirror {
  constructor(me: Me, changed: (me: Me) => void) {
    const boss = new Boss(document.getElementById('mebox') as unknown as SVGElement), name = $<HTMLInputElement>('mename'), hair = $<HTMLSelectElement>('mehair');
    const swatches = <K extends 'hairColor' | 'shirt'>(id: string, key: K, from: Record<Me[K], readonly [string, string]>) => {
      const all = (Object.entries(from) as [Me[K], readonly [string, string]][]).map(([value, [title, color]]) => {
        const b = button('', () => set({ [key]: value } as Partial<Me>)); b.ariaLabel = b.title = title; b.style.background = color;
        return { b, value };
      });
      $(id).append(el('span', { textContent: key === 'shirt' ? 'Одежда' : 'Волосы' }), ...all.map((s) => s.b));
      return () => { for (const s of all) s.b.ariaPressed = String(s.value === me[key]); };
    };
    const marks = [swatches('mehaircolor', 'hairColor', HAIR_COLORS), swatches('meshirt', 'shirt', SHIRTS)];
    const draw = () => { boss.look(me); for (const mark of marks) mark(); };
    const set = (part: Partial<Me>) => { me = { ...me, ...part }; draw(); changed(me); };
    hair.append(...Object.entries(HAIRS).map(([value, textContent]) => el('option', { value, textContent })));
    name.value = me.name; hair.value = me.hair;
    name.oninput = () => set({ name: name.value.trim() });
    hair.onchange = () => set({ hair: hair.value as Me['hair'] });
    draw();
  }
}

class Row {
  readonly node: HTMLElement;
  readonly #office: OfficeApi; readonly #m: Member; readonly #changed: () => void;
  #state = el('span', { className: 'state' }); #text = el('p', { className: 'why', role: 'status' }); #body = el('div');
  #log = el('pre', { className: 'log' });
  #busy = false; #note = '';

  constructor(office: OfficeApi, member: Member, changed: () => void) {
    this.#office = office; this.#m = member; this.#changed = changed;
    const dot = el('span', { className: 'dot' }); dot.style.background = member.color;
    this.node = el('article', { className: 'member' }, el('h3', {}, dot, member.name, this.#state), this.#text, this.#body);
    this.node.dataset.member = member.id;
  }
  get ready() { const i = this.#m.info(); return i?.state === 'ready' && !i.skipped; }
  returned() { if (this.#m.info()?.state === 'login' && !this.#busy) void this.#check(); }
  log(text: string) { this.#log.textContent = (this.#log.textContent + text).slice(-6000); this.#log.scrollTop = this.#log.scrollHeight; }

  async #check(action?: () => Promise<AgentInfo>) { this.#busy = true; this.#text.textContent = 'Проверяю…'; await this.#m.check(action); this.#busy = false; this.draw(); }
  /** Действие с ожиданием: кнопки на это время прячутся. */
  async #wait(text: string, action: () => Promise<ChangeResult>, ...while_: HTMLElement[]) {
    this.#busy = true; this.#text.textContent = text; this.#body.replaceChildren(...while_);
    const result = await action().catch(() => ({ ok: false, message: 'Не получилось. Попробуй ещё раз.' }));
    this.#busy = false; this.#note = result.message;
    return result;
  }

  draw() {
    if (this.#busy) return;
    const info = this.#m.info(), s = SETUP[this.#m.id], id = this.#m.id;
    const row = (...kids: HTMLElement[]) => el('div', { className: 'row' }, ...kids);
    this.#state.textContent = info ? (info.skipped ? 'пропущен' : STATE[info.state]) : 'проверяю';
    this.#state.className = `state ${info && !info.skipped ? info.state : ''}`;
    if (!info) { this.#text.textContent = ''; return this.#body.replaceChildren(); }
    const say = (text: string) => { this.#text.textContent = this.#note || text; this.#note = ''; };
    const skip = button('Пропустить', () => void this.#check(() => this.#office.skip(id, true)));
    const again = button('Проверить снова', () => void this.#check());
    const path = button('Указать путь…', () => void this.#check(() => this.#office.chooseProgram(id)));
    const auto = info.customPath ? [button('Искать автоматически', () => void this.#check(() => this.#office.resetProgram(id)))] : [];
    if (info.skipped) { say('Приложение работает и без него.'); return this.#body.replaceChildren(row(button('Вернуть', () => void this.#check(() => this.#office.skip(id, false))))); }
    if (info.state === 'missing') {
      say(`Нужна программа ${s.product} от ${s.maker} и ${s.account}.`);
      return this.#body.replaceChildren(row(button('Установить', () => this.#consent(), 'main'), path, ...auto, skip));
    }
    if (info.state === 'login') {
      say(info.hasKey ? info.message : `Осталось войти: нужен ${s.account}. Вход проходит в самой программе ${s.product}, приложение твоих паролей не видит.`);
      return this.#body.replaceChildren(row(button('Войти', () => void this.#wait('Открываю «Терминал»…', () => this.#office.login(id)).then(() => this.draw()), 'main'), again, skip), ...this.#key(info));
    }
    if (info.state === 'error') { say(info.message); return this.#body.replaceChildren(row(again, path, ...auto, skip), ...this.#key(info)); }
    say(`Версия ${info.version ?? ''}, вход выполнен${info.hasKey ? ' по API-ключу' : ''}. «Проверить» отправит один короткий настоящий запрос.`);
    this.#body.replaceChildren(row(button('Проверить', () => void this.#wait('Жду ответа…', () => this.#office.tryAgent(id)).then(() => this.draw()), 'main'), skip), ...this.#key(info));
  }

  /** Сначала показываем, что произойдёт, и только потом устанавливаем. */
  #consent() {
    const s = SETUP[this.#m.id];
    this.#text.textContent = `Установить ${s.product}?`;
    const go = async () => {
      this.#log.textContent = '';
      await this.#wait('Устанавливаю. Это может занять несколько минут.', () => this.#office.install(this.#m.id), this.#log, el('div', { className: 'row' }, button('Отменить', () => void this.#office.cancelInstall(this.#m.id))));
      const note = this.#note; await this.#m.check(); this.#note = note; this.draw(); this.#changed();
    };
    this.#body.replaceChildren(el('div', { className: 'consent' },
      el('p', { textContent: `Приложение скачает и запустит официальный установщик ${s.maker}. Это то же самое, что команда из документации (${s.docs}):` }), el('pre', { textContent: installCommand(s) }),
      el('p', { textContent: 'На Mac появятся:' }), el('ul', {}, ...s.adds.map((text) => el('li', { textContent: text }))),
      el('p', { textContent: 'Пароль администратора не нужен. Программа принадлежит производителю и работает по его условиям.' })),
    el('div', { className: 'row' }, button('Согласен, установить', () => void go(), 'main'), button('Отмена', () => this.draw())));
  }

  #key(info: AgentInfo): HTMLElement[] {
    const { key } = SETUP[this.#m.id];
    if (!key) return [];
    const input = el('input', { type: 'password', autocomplete: 'off', spellcheck: false, ariaLabel: `API-ключ для ${this.#m.name}`, placeholder: 'API-ключ' });
    const save = async (value: string) => { const r = await this.#wait('Сохраняю…', () => this.#office.setKey(this.#m.id, value)); await this.#m.check(); this.#note = r.message; this.draw(); };
    return [el('details', {}, el('summary', { textContent: info.hasKey ? 'API-ключ сохранён' : 'Запасной способ: API-ключ' }),
      el('p', { textContent: `${key.note} Подписка не нужна, но каждый запрос оплачивается отдельно. Ключ шифруется с помощью Связки ключей macOS, его получает только программа этого агента.` }),
      info.hasKey ? el('div', { className: 'row' }, button('Удалить ключ', () => void save(''))) : el('div', { className: 'row' }, input, button('Сохранить ключ', () => { if (input.value.trim()) void save(input.value); })))];
  }
}
