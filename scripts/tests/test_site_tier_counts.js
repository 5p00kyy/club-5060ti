#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const html = fs.readFileSync(path.join(root, 'site/index.html'), 'utf8');
const allRows = JSON.parse(fs.readFileSync(path.join(root, 'site/data/results.json'), 'utf8')).results;

const from = html.indexOf('    const get =');
const to = html.indexOf('    const unique =', from);
if (from < 0 || to < 0) throw new Error('missing tier-count helper block');
const code = html.slice(from, to);

eval(code + `
  const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

  // Real data: every experimental row is deprecated, so with the
  // archived-imports box unticked the experimental tab must count 0.
  const unticked = tierCountsFor(allRows, false, '');
  assert(unticked.experimental === 0, 'experimental count with box unticked should be 0, got ' + unticked.experimental);
  assert(unticked.recommended === 37, 'recommended count should be 37, got ' + unticked.recommended);
  assert(unticked.capable === 166, 'capable count should be 166, got ' + unticked.capable);
  assert(unticked.all === allRows.length, 'all count must stay the full dataset, got ' + unticked.all);

  // Ticking archived imports restores the deprecated rows.
  const ticked = tierCountsFor(allRows, true, '');
  assert(ticked.experimental === 12, 'experimental count with box ticked should be 12, got ' + ticked.experimental);
  assert(ticked.all === allRows.length, 'all count must stay the full dataset when ticked');

  // Selecting a level shows rows of that level, as the filter does.
  const byLevel = tierCountsFor(allRows, false, 'deprecated');
  assert(byLevel.experimental === 12, 'level=deprecated should count deprecated rows, got ' + byLevel.experimental);

  // A level other than deprecated does not reveal deprecated rows: the
  // results filter still hides them when the box is unticked, so the
  // counts must hide them too.
  for (const level of ['benchmark', 'verified']) {
    const byOtherLevel = tierCountsFor(allRows, false, level);
    assert(byOtherLevel.experimental === 0, 'level=' + level + ' with box unticked should count experimental 0, got ' + byOtherLevel.experimental);
    assert(byOtherLevel.recommended === 37, 'level=' + level + ' recommended should stay 37, got ' + byOtherLevel.recommended);
    assert(byOtherLevel.capable === 166, 'level=' + level + ' capable should stay 166, got ' + byOtherLevel.capable);
    assert(byOtherLevel.all === allRows.length, 'level=' + level + ' all count must stay the full dataset');
  }
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, 'benchmark') === false, 'level=benchmark hides deprecated rows for the tick message too');

  // Synthetic: deprecated rows in other tiers are hidden too, and
  // non-deprecated rows are never hidden.
  const rows = [
    { tier: 'recommended', promotion_level: 'benchmark' },
    { tier: 'recommended', promotion_level: 'deprecated' },
    { tier: 'capable', promotion_level: 'deprecated' },
    { tier: 'capable', promotion_level: 'verified' },
    { tier: 'experimental', promotion_level: 'benchmark' },
    { promotion_level: 'deprecated' },
    {},
  ];
  const hidden = tierCountsFor(rows, false, '');
  assert(hidden.all === rows.length, 'synthetic all count');
  assert(hidden.recommended === 1, 'synthetic recommended should hide deprecated, got ' + hidden.recommended);
  assert(hidden.capable === 1, 'synthetic capable should hide deprecated, got ' + hidden.capable);
  assert(hidden.experimental === 1, 'synthetic experimental should keep published rows, got ' + hidden.experimental);
  const shown = tierCountsFor(rows, true, '');
  assert(shown.recommended === 2 && shown.capable === 2, 'ticked counts should include deprecated');
  // Same rows under a level: only level=deprecated reveals deprecated rows.
  assert(tierCountsFor(rows, false, 'benchmark').recommended === 1, 'deprecated recommended row should stay hidden under level=benchmark');
  assert(tierCountsFor(rows, false, 'verified').capable === 1, 'deprecated capable row should stay hidden under level=verified');
  assert(tierCountsFor(rows, false, 'deprecated').recommended === 2, 'deprecated recommended row should count under level=deprecated');
  assert(tierCountsFor(rows, false, 'deprecated').capable === 2, 'deprecated capable row should count under level=deprecated');

  // Empty input.
  assert(JSON.stringify(tierCountsFor([], false, '')) === JSON.stringify({ all: 0, recommended: 0, capable: 0, experimental: 0 }), 'empty input should give zero counts');

  // Hidden-deprecated detection drives the tier empty message.
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, '') === true, 'experimental should report hidden deprecated rows');
  assert(hiddenDeprecatedInTier(allRows, 'recommended', false, '') === false, 'recommended has no hidden deprecated rows');
  assert(hiddenDeprecatedInTier(allRows, 'experimental', true, '') === false, 'ticked box hides nothing');
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, 'deprecated') === false, 'level filter hides nothing');

  // A tab emptied by another filter must not promise the tick will help:
  // the tick message needs a hidden deprecated row that also passes the
  // search, GPU and engine filters. Pick a real experimental row and
  // match it on each of those three, then on a value no row has.
  const sample = allRows.find((item) => get(item, 'tier', '') === 'experimental' && get(item, 'promotion_level', '') === 'deprecated');
  assert(sample, 'real data should have a deprecated experimental row');
  const modelNeedle = String(get(sample, 'model.id', '')).toLowerCase();
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, '', (item) => get(item, 'model.id', '').toLowerCase().includes(modelNeedle)) === true, 'search matching a deprecated row should keep the tick message');
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, '', () => false) === false, 'search matching nothing must not show the tick message');
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, '', (item) => get(item, 'hardware.gpu_count', '') === get(sample, 'hardware.gpu_count', '')) === true, 'GPU filter matching a deprecated row should keep the tick message');
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, '', () => false) === false, 'GPU filter matching nothing must not show the tick message');
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, '', (item) => get(item, 'runtime.engine', '') === get(sample, 'runtime.engine', '')) === true, 'engine filter matching a deprecated row should keep the tick message');
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, '', (item) => get(item, 'runtime.engine', '') === 'no-such-engine') === false, 'engine filter matching nothing must not show the tick message');
  // No predicate at all keeps the old behaviour: any hidden deprecated row counts.
  assert(hiddenDeprecatedInTier(allRows, 'experimental', false, '') === true, 'without a filter predicate any hidden deprecated row counts');
`);

if (!html.includes('No rows in this tier are published yet. Tick archived imports to see deprecated rows.')) {
  throw new Error('tier empty state must name the archived imports box');
}
const renderStart = html.indexOf('    const render = () => {');
const renderEnd = html.indexOf('    const boot =', renderStart);
const renderBody = html.slice(renderStart, renderEnd);
if (!renderBody.includes('tierCountsFor(')) throw new Error('render must use tierCountsFor for tier counts');
if (!renderBody.includes('hiddenDeprecatedInTier(')) throw new Error('render must use hiddenDeprecatedInTier for the empty state');
if (!renderBody.includes("hiddenDeprecatedInTier(allResults, tierFilter, includeArchived, level, passesOtherFilters)")) throw new Error('render must pass the other filters to hiddenDeprecatedInTier');
for (const id of ["getElementById('search')", "getElementById('gpu-filter')", "getElementById('engine-filter')"]) {
  if (!renderBody.includes(id)) throw new Error('render must read ' + id + ' before deciding on the tick message');
}

console.log('site tier counts test passed');
