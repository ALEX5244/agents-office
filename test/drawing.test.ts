import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldOf, fill, readDrawings } from '../src/shared/drawing.ts';
import { resetTime, rules } from '../src/main/agents/adapter.ts';

const block = (svg: string) => `<<<РИСУНОК\n${svg}\nРИСУНОК>>>`;
test('рисунок вынимается из ответа, код человеку не показан', () => {
  const r = readDrawings(`Вот ёжик.\n\n${block('```svg\n<?xml version="1.0"?><svg viewBox="0 0 200 100" width="100%"><rect/></svg>\n```')}\n\nНравится?`);
  assert.equal(r.text, 'Вот ёжик.\n\nНравится?'); assert.equal(r.problem, undefined);
  const [d] = r.drawings; assert.deepEqual([d!.width, d!.height], [200, 100]);
  const ready = fill(d!, 1600, () => ''); assert.match(ready, /^<svg width="1600" height="800" xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 200 100"><rect\/><\/svg>$/);
});
test('фото подставляется вместо номера', () => {
  const [d] = readDrawings(block('<svg width="10" height="10"><image href="фото 2"/><image xlink:href=\'Фото 1\'/></svg>')).drawings;
  assert.deepEqual(d!.photos, ['фото 2', 'фото 1']);
  assert.match(fill(d!, 10, (l) => `data:${l}`), /viewBox="0 0 10 10".*href="data:фото 2".*xlink:href="data:фото 1"/);
});
test('плохой рисунок: понятная причина, остальные целы', () => {
  for (const [svg, why] of [['<svg></svg>', /размер/], ['текст', /нет картинки/], ['<!DOCTYPE x [<!ENTITY a "b">]><svg viewBox="0 0 1 1"></svg>', /запрещённый/], ['<svg viewBox="0 0 100 1"></svg>', /вытянут/]] as const) assert.match(readDrawings(block(svg)).problem!, why);
  assert.match(readDrawings('Рисую\n<<<РИСУНОК <svg').problem!, /оборвался/);
  const two = readDrawings(`${block('x')}\n${block('<svg viewBox="0 0 1 1"/><svg viewBox="0 0 1 1"></svg>')}`); assert.equal(two.drawings.length, 1); assert.ok(two.problem);
  const quote = 'Мне велели писать <<<РИСУНОК <svg></svg> РИСУНОК>>> вот так'; assert.deepEqual(readDrawings(quote), { text: quote, drawings: [] });
  assert.deepEqual(readDrawings('обычный ответ про svg'), { text: 'обычный ответ про svg', drawings: [] });
});
test('Claude больше не отказывается рисовать, поле фото и дата лимита верны', () => {
  assert.doesNotMatch(rules('claude'), /не умеешь/); assert.match(rules('claude'), /РИСУНОК/); assert.doesNotMatch(rules('codex'), /РИСУНОК/);
  assert.deepEqual(fieldOf(4000, 3000), { width: 1000, height: 750 });
  assert.match(resetTime('Resets in 141h20m31s.', new Date(2026, 11, 26, 11, 0).getTime())!, /1 января.*08:20/); assert.equal(resetTime('лимит'), null);
});
