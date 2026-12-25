import type { HistoryEntry, OfficeApi } from '../shared/types.ts';
import { describeMontage } from '../shared/montage.ts';
import { button, el } from './dom.ts';

const watching = new Map<string, (share: number) => void>();
export const videoProgress = (id: string, share: number) => watching.get(id)?.(share);

/** План монтажа простыми словами, кнопка сборки и готовый ролик. Без нажатия ничего не собирается. */
export function montageBox(office: OfficeApi, e?: HistoryEntry): HTMLElement[] {
  if (!e?.montage) return [];
  const { title, lines } = describeMontage(e.montage), note = el('p', { className: 'verdict', role: 'status' }), place = el('div');
  const fail = (text: string) => { note.textContent = text; note.classList.toggle('problem', !!text); };
  const show = (name: string) => {
    const video = el('video', { src: `office-media://v/${name}`, controls: true, preload: 'metadata', ariaLabel: 'Готовый ролик' });
    video.onerror = () => { video.remove(); fail('Ролик не открывается: возможно, его файл удалён. Собери его ещё раз.'); go.hidden = false; };
    place.replaceChildren(video, el('div', { className: 'row' }, button('Сохранить ролик…', () => void office.saveVideo(name).catch(() => fail('Не получилось сохранить. Выбери другую папку.')))));
  };
  const go = button('Смонтировать', async () => {
    go.hidden = true; cancel.hidden = false; cancel.disabled = false; fail(''); note.textContent = 'Собираю ролик: 0%';
    watching.set(e.id, (share) => { if (!cancel.disabled) note.textContent = `Собираю ролик: ${Math.round(share * 100)}%`; });
    const made = await office.makeVideo(e.id).catch(() => ({ error: 'Приложение не смогло собрать ролик.', video: undefined }));
    watching.delete(e.id);
    cancel.hidden = true;
    if (made.video) { e.video = made.video; fail(''); note.textContent = 'Ролик готов. Исходные файлы не изменились.'; show(made.video); return; }
    go.hidden = false;
    if (made.error) fail(made.error); else note.textContent = 'Монтаж отменён.';
  });
  const cancel = button('Отменить монтаж', () => { cancel.disabled = true; note.textContent = 'Отменяю…'; void office.stopVideo(); });
  go.classList.add('yes'); cancel.hidden = true;
  if (e.video) { go.hidden = true; show(e.video); }
  return [el('div', { className: 'montage' }, el('b', { textContent: title }), el('div', { className: 'plan' }, ...lines.map((textContent) => el('p', { textContent }))), el('div', { className: 'row' }, go, cancel), note, place)];
}
