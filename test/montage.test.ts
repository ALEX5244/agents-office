import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { withMemory } from '../src/main/history.ts';
import { MediaStore } from '../src/main/media.ts';
import { clock, describeMontage, montageRules, readMontage, type Material, type Media, type Montage } from '../src/shared/montage.ts';

const film: Media = { name: 'v.mov', title: 'Море.mov', kind: 'video', seconds: 42, width: 1080, height: 1920, sound: true };
const song: Media = { name: 'm.mp3', title: 'Песня.mp3', kind: 'music', seconds: 100, sound: true };
const all: Material[] = [{ label: 'видео 1', note: 'x', media: film }, { label: 'музыка 1', note: 'y', media: song }, { label: 'фото 1', note: 'z', photo: 'p.jpg' }];
const answer = (plan: unknown) => `Вырежу начало.\n<<<МОНТАЖ\n${typeof plan === 'string' ? plan : JSON.stringify(plan)}\nМОНТАЖ>>>`;
const read = (plan: unknown) => readMontage(answer(plan), all);

test('план читается, а в ответе остаётся только текст', () => {
  const r = read({ format: 'vertical', fit: 'crop', clips: [{ file: 'видео 1', from: '0:10', to: 25, speed: 2 }, { file: 'Фото 1', seconds: 3 }], titles: [{ text: 'Привет', from: 0, to: 99 }], music: { file: 'музыка 1', volume: 5 } });
  assert.equal(r.text, 'Вырежу начало.'); assert.equal(r.problem, undefined);
  const m = r.montage!;
  assert.deepEqual([m.width, m.height, m.crop, m.seconds], [1080, 1920, true, 10.5]);
  assert.deepEqual(m.clips[0], { name: 'v.mov', label: '«Море.mov»', photo: false, from: 10, length: 15, speed: 2, mute: false });
  assert.equal(m.titles[0]!.to, 10.5); assert.equal(m.music!.volume, 1);
  assert.deepEqual(describeMontage(m).lines.slice(0, 2), ['1. «Море.mov»: с 0:10 до 0:25, скорость ×2', '2. фото 1: 3 с']);
  assert.deepEqual([read({ clips: [{ file: 'видео 1' }] }).montage!.width, read({ clips: [{ file: 'фото 1' }] }).montage!.width], [1080, 1920]);
  assert.equal(readMontage(answer(`\`\`\`json\n${JSON.stringify({ clips: [{ file: 'фото 1' }] })}\n\`\`\``), all).montage!.seconds, 3);
  assert.deepEqual(readMontage('просто ответ', all), { text: 'просто ответ' });
  assert.deepEqual([clock(5), clock(65.5), clock(59.99)], ['0:05', '1:05,5', '1:00']);
});
test('плохой план не принимается и объясняется', () => {
  for (const [plan, why] of [
    [{ clips: [{ file: '/etc/passwd' }] }, /нет файла/], [{ clips: [{ file: 'видео 2' }] }, /нет файла/], [{ clips: [] }, /ни одного куска/], [{}, /ни одного куска/], ['{"clips":', /с ошибкой/], ['null', /с ошибкой/],
    [{ clips: [{ file: 'видео 1', from: 50, to: 60 }] }, /всего 0:42/], [{ clips: [{ file: 'видео 1', from: 9, to: 3 }] }, /раньше начала/], [{ clips: [{ file: 'видео 1', from: -1 }] }, /непонятное число/],
    [{ clips: [{ file: 'видео 1', speed: 100 }] }, /скорость/], [{ clips: [{ file: 'музыка 1' }] }, /не может быть кадром/], [{ clips: 'x' }, /список/], [{ clips: [{ file: 'фото 1', seconds: 9999 }] }, /30 минут/], [{ format: '8k', clips: [{ file: 'фото 1' }] }, /формат/],
    [{ clips: [{ file: 'фото 1' }], music: { file: 'фото 1' } }, /нет звука/], [{ clips: [{ file: 'фото 1' }], titles: [{ text: 'а', from: 50, to: 60 }] }, /не попадает/], [{ clips: Array(101).fill({ file: 'фото 1' }) }, /больше 100/],
  ] as const) { const r = read(plan); assert.match(r.problem ?? '', why); assert.equal(r.montage, undefined); assert.equal(r.text, 'Вырежу начало.'); }
  assert.match(readMontage('а <<<МОНТАЖ {"clips"', all).problem!, /оборвался/);
});
test('агент видит названия, но не пути, и помнит свой план', () => {
  assert.match(montageRules(all), /- видео 1: x/);
  const montage = read({ clips: [{ file: 'видео 1' }] }).montage!;
  const text = withMemory([{ id: 'a', group: 'a', mode: 'own', step: 0, steps: 1, thread: 'a', agent: 'claude', task: 'т', project: '/p', at: 1, edit: false, status: 'done', answer: 'о', model: '', seconds: 1, montage }], 'дальше');
  assert.match(text, /Твой план монтажа/); assert.doesNotMatch(text, /v\.mov"/);
});

const make = () => { const dir = mkdtempSync(join(tmpdir(), 'office-media-')); return { dir, store: new MediaStore(dir, resolve('dist/montage'), () => ({ PATH: '/usr/bin:/bin', HOME: process.env.HOME! })) }; };
const plan = (more: Partial<Montage> = {}): Montage => ({ width: 640, height: 360, crop: true, fade: false, seconds: 1, titles: [], clips: [{ name: 'p', label: 'фото 1', photo: true, from: 0, length: 1, speed: 1, mute: true }], ...more });
const photo = () => resolve('test/fake/photo.png');
test('ролик собирается, исходник не меняется, лишнее удаляется', async () => {
  const { dir, store } = make(), outside = mkdtempSync(join(tmpdir(), 'office-src-')), sound = join(outside, 'звук «1».m4a');
  execFileSync('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '/System/Library/Sounds/Submarine.aiff', sound]);
  const before = readFileSync(sound), music = await store.add(sound);
  assert.equal(music.kind, 'music'); assert.equal(music.title, 'звук  1 .m4a');
  const shares: number[] = [];
  const one = (await store.make(plan({ music: { name: music.name, label: 'м', volume: 0.5 } }), photo, (s) => shares.push(s)))!;
  assert.deepEqual([one.kind, one.width, one.height, one.sound, Math.round(one.seconds)], ['video', 640, 360, true, 1]); assert.ok(shares.length > 1);
  const two = (await store.make(plan({ width: 360, height: 640, crop: false, fade: true, titles: [{ text: 'Титр <b>', from: 0, to: 1, place: 'top' }], clips: [{ name: one.name, label: 'в', photo: false, from: 0.5, length: 0.5, speed: 0.5, mute: false }] }), photo, () => {}))!;
  assert.deepEqual([two.width, two.height, Math.round(two.seconds)], [360, 640, 1]);
  assert.deepEqual(readFileSync(sound), before);
  const part = await store.respond(new Request(`office-media://v/${two.name}`, { headers: { range: 'bytes=4-7' } }));
  assert.equal(part.status, 206); assert.equal(await part.text(), 'ftyp');
  assert.equal((await store.respond(new Request('office-media://v/../settings.json'))).status, 404);
  store.keep([two.name]); assert.deepEqual(readdirSync(dir).sort(), [two.name, `${two.name}.json`]);
});
test('чужой файл, отмена и пропавший исходник не оставляют мусора', async () => {
  const { dir, store } = make(), bad = join(mkdtempSync(join(tmpdir(), 'office-src-')), 'x.mp4');
  writeFileSync(bad, 'не видео');
  await assert.rejects(store.add(bad), /не может открыть/); await assert.rejects(store.add('/etc/passwd'), /не подходит/); await assert.rejects(store.add('/нет.mp4'));
  await assert.rejects(store.make(plan({ music: { name: 'нет', label: '', volume: 1 } }), photo, () => {}), /больше нет/);
  const long = store.make(plan({ width: 1920, height: 1080, seconds: 600, clips: [{ name: 'p', label: '', photo: true, from: 0, length: 600, speed: 1, mute: true }] }), photo, () => {});
  await assert.rejects(store.make(plan(), photo, () => {}), /другой ролик/);
  setTimeout(() => void store.stop(), 400);
  assert.equal(await long, null); assert.deepEqual(readdirSync(dir), []); assert.equal(store.busy, false);
});
