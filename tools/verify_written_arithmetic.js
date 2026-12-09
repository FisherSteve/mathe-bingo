'use strict';
// Verify arithmetic independently of task construction, plus playable cards/codes.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const assert = require('node:assert/strict');
const babel = require('@babel/core'), React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'bingo_wuerfel_app_ver1.4.html'), 'utf8');
let source = html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1];
source = source.slice(0, source.indexOf('function summarizeCards'));
source += ';globalThis.api = { EZ_PRESETS, GAME_MODES, buildSmartTasks, buildDrawQueue, normalizeParams, createCardSet, parseGameCode, packCodeParams, unpackCodeParams };';
const scope = { React, btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary') };
vm.createContext(scope);
vm.runInContext(babel.transformSync(source, { presets: ['@babel/preset-react'], configFile: false, babelrc: false }).code, scope);
const core = scope.api;
const families = ['writtenAdd', 'writtenSubtract', 'writtenMixed'];
let expressionCount = 0, roundCount = 0;

function checkTask(task, level) {
  const limit = level === 'standard' ? 1000 : 100, minimum = limit / 10;
  const { left, right, subtype } = task;
  assert.equal(task.kind, 'writtenArithmetic');
  assert(['writtenAdd', 'writtenSubtract'].includes(subtype), subtype);
  for (const value of [left, right]) {
    assert(Number.isInteger(value) && value >= minimum && value <= limit, task.label);
  }
  assert(right < limit, task.label);
  const expected = subtype === 'writtenAdd' ? left + right : left - right;
  assert(expected >= 0 && expected <= limit, task.label);
  assert.equal(task.targetKey, String(expected), task.label);
  assert.equal(task.targetLabel, String(expected), task.label);
  assert.equal(task.label, `${left} ${subtype === 'writtenAdd' ? '+' : '−'} ${right}`);
  return expected;
}

for (const smartLevel of ['easy', 'standard']) for (const smartFamily of families) {
  const params = core.normalizeParams({ smartLevel, smartFamily, grid: 3, cards: 60 });
  const limit = smartLevel === 'standard' ? 1000 : 100;
  const targetCount = smartLevel === 'standard' ? 48 : 36;
  const tasks = core.buildSmartTasks(params);
  assert(tasks.length > 0);
  assert.equal(new Set(tasks.map(t => t.id)).size, tasks.length, 'Unique task IDs');
  const targets = new Set(tasks.map(t => t.targetKey));
  assert.equal(targets.size, targetCount);
  assert(new Set([...targets].map(n => Number(n) % 10)).size >= 8, 'Varied result units');
  assert(new Set(tasks.flatMap(t => [t.left % 10, t.right % 10])).size >= 8, 'Varied operand units');
  for (const task of tasks) {
    checkTask(task, smartLevel);
    if (smartFamily !== 'writtenMixed') assert.equal(task.subtype, smartFamily);
    // Render only the two operands and operator; the solution stays hidden.
    const markup = renderToStaticMarkup(core.GAME_MODES.smartArithmetic.renderTask(task));
    const displayed = markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    assert.deepEqual(displayed.match(/\d+/g), [String(task.left), String(task.right)], displayed);
    assert(displayed.includes(task.subtype === 'writtenAdd' ? '+' : '−'), displayed);
    expressionCount++;
  }
  const addTasks = tasks.filter(t => t.subtype === 'writtenAdd');
  const subTasks = tasks.filter(t => t.subtype === 'writtenSubtract');
  if (addTasks.length) assert(addTasks.some(t => [10, 100].some(place => t.left % place + t.right % place >= place)), 'Addition includes carrying');
  if (subTasks.length) assert(subTasks.some(t => [10, 100, 1000].filter(place => place <= limit).some(place => t.left % place < t.right % place)), 'Subtraction includes borrowing');

  for (let seed = 0; seed < 12; seed++) {
    const input = { mode: 'smartArithmetic', params, roundSeed: `WRITTEN-${seed}` };
    const queue = core.buildDrawQueue(input);
    assert.equal(queue.length, targetCount);
    assert.equal(new Set(queue.map(t => t.targetKey)).size, targetCount);
    assert.equal(JSON.stringify(queue), JSON.stringify(core.buildDrawQueue(input)), 'Repeatable round');
    for (const task of queue) {
      checkTask(task, smartLevel);
      assert(targets.has(task.targetKey));
      assert.equal(JSON.stringify(task.acceptedTargetKeys), JSON.stringify([task.targetKey]));
    }
    if (smartFamily === 'writtenMixed') for (const subtype of families.slice(0, 2)) {
      assert.equal(queue.filter(t => t.subtype === subtype).length, targetCount / 2);
    }
    roundCount++;
  }
  for (const grid of [2, 3, 5]) for (const cards of [1, 60, 300]) {
    const p = core.normalizeParams({ ...params, grid, cards });
    const decoded = core.unpackCodeParams('smartArithmetic', core.packCodeParams('smartArithmetic', p));
    for (const key of ['smartFamily', 'smartLevel', 'grid', 'cards']) assert.equal(decoded[key], p[key]);
  }
}

for (const [index, smartFamily] of families.entries()) {
  const preset = core.EZ_PRESETS.find(p => p.id === `smart-${19 + index}`);
  assert(preset, `Missing preset for ${smartFamily}`);
  assert.equal(preset.mode, 'smartArithmetic');
  assert.equal(preset.params.smartFamily, smartFamily);
  assert.equal(preset.params.smartLevel, 'standard');
  assert.equal(preset.params.grid, 3);
  assert.equal(preset.params.cards, 60);
  const set = core.createCardSet(preset);
  assert.equal(set.cards.length, 60);
  assert.equal(set.codeKind, 'preset');
  assert.equal(set.paperCode.replace(/-/g, '').length, 12);
  assert.equal(new Set(set.cards.map(c => c.entries.map(e => e.targetKey).sort().join(','))).size, 60);
  const queueTargets = new Set(core.buildDrawQueue({ mode: preset.mode, params: set.params, roundSeed: 'WRITTEN-CARDS' }).map(t => t.targetKey));
  for (const card of set.cards) {
    assert.equal(card.entries.length, 9);
    assert.equal(new Set(card.entries.map(e => e.targetKey)).size, 9);
    assert(card.entries.every(e => queueTargets.has(e.targetKey)));
  }
  assert.equal(JSON.stringify(core.createCardSet(preset).cards), JSON.stringify(set.cards));
  for (const code of [set.paperCode, set.longCode]) {
    const parsed = core.parseGameCode(code);
    assert.equal(parsed.fingerprint, set.fingerprint);
    assert.equal(JSON.stringify(parsed.cards), JSON.stringify(set.cards));
  }
}

console.log(`OK: ${expressionCount} schriftliche Aufgaben in beiden Zahlenräumen, ${roundCount} Runden, drei Vorlagen mit je 60 verschiedenen 3×3-Karten sowie kurze und lange Spielcodes.`);
