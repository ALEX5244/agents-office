// Экран «Инструменты»: MCP-серверы агентов.
import type { AgentId, ChangeResult, OfficeApi, ToolDraft, ToolPlan, ToolState, ToolsView, ToolView } from '../shared/types.ts';
import { $, button, el } from './dom.ts';

interface Member { id: AgentId; name: string; present: () => boolean }
const STATE: Record<ToolState, string> = { on: 'включён', off: 'выключен', lost: 'запись пропала', changed: 'изменён не здесь', unavailable: 'нет программы' };
const row = (...kids: HTMLElement[]) => el('div', { className: 'row' }, ...kids);
const list = (items: string[]) => el('ul', {}, ...items.map((textContent) => el('li', { textContent })));

export class Toolbox {
  readonly #office: OfficeApi; readonly #members: Member[];
  #busy = false;
  #keys = el('div', { className: 'keys' });

  constructor(office: OfficeApi, members: Member[]) {
    this.#office = office; this.#members = members;
    $('toolsopen').onclick = () => this.show(true);
    $('toolsdone').onclick = () => this.show(false);
    $('toolkeys').append(this.#keys);
    $('toolwho').append(...members.map((m) => el('label', {}, el('input', { type: 'checkbox', value: m.id }), m.name)));
    $('toolkind').onchange = () => this.#kind();
    $('toolcheck').onclick = () => void office.checkTool().then(({ name, line }) => {
      $<HTMLSelectElement>('toolkind').value = 'stdio'; this.#kind();
      $<HTMLInputElement>('toolname').value = name; $<HTMLTextAreaElement>('toolline').value = line;
      this.#say('Проверочный инструмент лежит внутри приложения: он ничего не читает и не меняет, только отвечает кодовым словом. Отметь агентов и нажми «Дальше».', true);
    });
    $('toolform').onsubmit = (event) => { event.preventDefault(); void this.#plan(); };
    this.#kind();
  }
  show(value: boolean) {
    $('tools').hidden = !value;
    document.body.classList.toggle('tooling', value);
    scrollTo(0, 0);
    if (!value) return;
    for (const label of $('toolwho').querySelectorAll('label')) {
      const box = label.querySelector('input')!;
      label.hidden = !this.#members.find((m) => m.id === box.value)!.present();
      if (label.hidden) box.checked = false;
    }
    this.#say('', true); void this.#draw();
  }
  #say(text: string, ok: boolean) { $('toolsay').textContent = text; $('toolsay').className = ok ? '' : 'problem'; }

  async #do(text: string, work: () => Promise<ChangeResult>) {
    if (this.#busy) return false;
    this.#busy = true;
    this.#say(text, true);
    $('tools').inert = true;
    const r = await work().catch(() => ({ ok: false, message: 'Не получилось. Попробуй ещё раз.' }));
    await this.#draw();
    $('tools').inert = false;
    this.#busy = false;
    this.#say(r.message, r.ok);
    return r.ok;
  }

  async #draw() {
    let view: ToolsView;
    try { view = await this.#office.tools(); } catch { return this.#say('Не удалось прочитать настройки программ.', false); }
    $('toollist').replaceChildren(...(view.tools.length ? view.tools.map((t) => this.#tool(t)) : [el('p', { className: 'why', textContent: 'Пока ничего не добавлено.' })]));
    $('toolothers').replaceChildren(...this.#members.filter((m) => m.present()).map((m) => {
      const mine = view.others[m.id], problem = view.problems[m.id];
      return el('p', { className: problem ? 'problem' : '' }, el('b', { textContent: `${m.name}: ` }), problem ?? (mine.length ? mine.map((o) => `${o.name} (${o.what}${o.off ? ', выключен' : ''})`).join(', ') : 'ничего'));
    }));
  }

  #tool(t: ToolView) {
    // Кого в офисе нет, того не показываем, кроме случая, когда запись у него ещё осталась.
    const switches = this.#members.filter((m) => m.present() || !['off', 'unavailable'].includes(t.agents[m.id])).map((m) => {
      const state = t.agents[m.id], on = state !== 'off' && state !== 'unavailable';
      const b = button(`${m.name}: ${STATE[state]}`, () => void this.#do('Меняю настройки…', () => this.#office.setTool(t.name, m.id, !on)), state === 'on' ? 'main' : '');
      b.ariaPressed = String(on); b.disabled = state === 'unavailable'; b.dataset.agent = m.id;
      return b;
    });
    const odd = this.#members.filter((m) => ['lost', 'changed'].includes(t.agents[m.id])).map((m) => m.name);
    const remove = button('Удалить', () => remove.replaceWith(sure));
    const sure = el('span', { className: 'row' }, button('Точно удалить', () => void this.#do('Удаляю…', () => this.#office.removeTool(t.name))), button('Оставить', () => sure.replaceWith(remove)));
    const box = el('article', { className: 'member' }, el('h3', { textContent: t.name }), el('pre', { textContent: t.what }),
      ...(t.keys.length ? [el('p', { className: 'why', textContent: `Ключ сохранён: ${t.keys.join(', ')}` })] : []),
      ...(odd.length ? [el('p', { className: 'why', textContent: `${odd.join(', ')}: запись в настройках программы удалили или изменили не здесь, поэтому в офисе инструмент не работает. Нажми, чтобы выключить, и потом включи снова.` })] : []),
      row(...switches), row(remove));
    box.dataset.tool = t.name;
    return box;
  }

  #kind() {
    const http = $<HTMLSelectElement>('toolkind').value === 'http';
    $('toollinelabel').textContent = http ? 'Адрес' : 'Команда запуска';
    $<HTMLTextAreaElement>('toolline').placeholder = http ? 'https://…' : 'npx -y имя-сервера';
    this.#keys.replaceChildren();
    const add = () => this.#keys.append(row(
      ...(http ? [] : [el('input', { className: 'kname', placeholder: 'Имя, например GITHUB_TOKEN', ariaLabel: 'Имя ключа', autocomplete: 'off', spellcheck: false })]),
      el('input', { className: 'kvalue', type: 'password', placeholder: 'Значение ключа', ariaLabel: 'Значение ключа', autocomplete: 'off' })));
    add();
    $('toolmore').hidden = http;
    $('toolmore').onclick = add;
  }
  #draft(): ToolDraft {
    return {
      name: $<HTMLInputElement>('toolname').value, kind: $<HTMLSelectElement>('toolkind').value as ToolDraft['kind'], line: $<HTMLTextAreaElement>('toolline').value,
      keys: [...this.#keys.children].map((k) => ({ name: k.querySelector<HTMLInputElement>('.kname')?.value ?? '', value: k.querySelector<HTMLInputElement>('.kvalue')!.value })),
      agents: [...$('toolwho').querySelectorAll('input')].filter((i) => i.checked).map((i) => i.value as AgentId),
    };
  }
  /** Сначала показываем, что запустится и что изменится, и только потом добавляем. */
  async #plan() {
    const draft = this.#draft(), plan = await this.#office.planTool(draft);
    if ('error' in plan) return this.#say(plan.error, false);
    this.#say('', true);
    const p: ToolPlan = plan;
    const back = () => { $('toolconsent').replaceChildren(); $('toolform').hidden = false; };
    const go = async () => {
      if (!await this.#do('Добавляю…', () => this.#office.addTool(draft))) return back();
      back();
      $<HTMLFormElement>('toolform').reset(); this.#kind();
    };
    $('toolform').hidden = true;
    $('toolconsent').replaceChildren(el('div', { className: 'consent' },
      el('p', { textContent: draft.kind === 'http' ? 'Агенты будут обращаться по адресу:' : 'На этом Mac будет запускаться:' }), el('pre', { textContent: p.run }),
      el('p', { textContent: 'К чему получит доступ:' }), list(p.access),
      ...(p.warnings.length ? [el('p', { textContent: 'Обрати внимание:' }), list(p.warnings)] : []),
      ...(p.changes.length ? [el('p', { textContent: 'Что изменится в настройках:' }), list(p.changes)] : []),
      el('p', { textContent: 'Добавляй только то, чему доверяешь.' })), row(button('Согласен, добавить', () => void go(), 'main'), button('Назад', back)));
  }
}
