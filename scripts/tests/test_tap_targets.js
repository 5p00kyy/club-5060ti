#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const html = fs.readFileSync(path.join(root, 'site/index.html'), 'utf8');
const style = html.slice(html.indexOf('<style>') + '<style>'.length, html.indexOf('</style>'));

const fail = (msg) => { throw new Error(msg); };

// Split the stylesheet into the base rules and each @media block, matching
// braces so nested rules inside a block stay inside it.
const splitMedia = (css) => {
  const base = [];
  const blocks = [];
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf('@media', i);
    if (at === -1) { base.push(css.slice(i)); break; }
    base.push(css.slice(i, at));
    const open = css.indexOf('{', at);
    const query = css.slice(at, open);
    let depth = 0;
    let j = open;
    for (; j < css.length; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}' && --depth === 0) break;
    }
    blocks.push({ query, body: css.slice(open + 1, j) });
    i = j + 1;
  }
  return { base: base.join('\n'), blocks };
};

const { base, blocks } = splitMedia(style);
// Phone width: the breakpoint that already carries the phone layout, and
// covers 412px. Desktop (1280px) must not see these rules.
const phone = blocks.find((b) => /max-width:\s*720px/.test(b.query));
if (!phone) fail('no @media (max-width: 720px) block found');

const minHeights = (css, selector) => {
  const pattern = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'g');
  const values = [];
  let match;
  while ((match = pattern.exec(css)) !== null) {
    const found = match[1].match(/min-height:\s*(\d+)px/);
    if (found) values.push(Number(found[1]));
  }
  return values;
};

const ruleBody = (css, selector) => {
  const match = css.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}'));
  return match ? match[1] : '';
};

// At phone width every tap target is at least 44px.
for (const selector of ['nav a', '.preset-links a', 'input, select', '.check', '.tier-tab']) {
  const values = minHeights(phone.body, selector);
  if (!values.length) fail(`no min-height for ${selector} inside the phone media query`);
  if (Math.min(...values) < 44) fail(`${selector} min-height in phone query is ${Math.min(...values)}px, need at least 44px`);
}
// The 20px checkbox box lives inside the 44px phone row.
const phoneCheckInput = ruleBody(phone.body, '.check input');
if (!/width:\s*20px/.test(phoneCheckInput) || !/height:\s*20px/.test(phoneCheckInput)) {
  fail('.check input is not 20x20px inside the phone media query');
}

// Outside a media query the heights stay as they were on desktop: no 44px
// rule for these selectors may leak into the base styles.
for (const selector of ['nav a', '.preset-links a', 'input, select', '.check', '.tier-tab']) {
  const values = minHeights(base, selector);
  if (values.some((v) => v >= 44)) fail(`${selector} has a ${Math.max(...values)}px min-height outside the phone media query`);
}

// The checkbox box itself must stay visible inside its taller label row.
const checkInput = ruleBody(style, '.check input');
if (/display\s*:\s*none|visibility\s*:\s*hidden/.test(checkInput)) {
  fail('.check input is hidden');
}

// Tier tabs are real buttons, in the original order, with the original classes.
const tierButtons = [...html.matchAll(/<button\b[^>]*\bclass="([^"]*\btier-tab\b[^"]*)"[^>]*\bdata-tier="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)];
if (tierButtons.length !== 4) fail(`expected 4 button tier tabs, found ${tierButtons.length}`);
if (/<div\b[^>]*\btier-tab\b/.test(html)) fail('a tier tab is still a div');
const expectedTiers = [
  ['all', 'tier-recommended active'],
  ['recommended', 'tier-recommended'],
  ['capable', 'tier-capable'],
  ['experimental', 'tier-experimental'],
];
tierButtons.forEach((button, index) => {
  const [expectedTier, expectedClass] = expectedTiers[index];
  if (button[2] !== expectedTier) fail(`tier tab ${index} is ${button[2]}, expected ${expectedTier}`);
  if (!button[1].includes('tier-tab') || !button[1].includes(expectedClass)) {
    fail(`tier tab ${expectedTier} lost its class: ${button[1]}`);
  }
  if (!button[3].includes(expectedTier)) fail(`tier tab ${expectedTier} lost its label text`);
  if (!/type="button"/.test(button[0])) fail(`tier tab ${expectedTier} is missing type="button"`);
});

// Nav links keep their text and order.
const navHrefs = [...html.match(/<nav>([\s\S]*?)<\/nav>/)[1].matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)]
  .map((m) => `${m[1]}:${m[2]}`);
if (JSON.stringify(navHrefs) !== JSON.stringify([
  '#presets:presets', '#results:evidence', '#summaries:summaries',
  'https://github.com/5p00kyy/club-5060ti/blob/main/docs/benchmark-protocol.md:protocol',
  'https://github.com/5p00kyy/club-5060ti:repo',
])) fail('nav links changed: ' + JSON.stringify(navHrefs));

console.log('tap target test passed');
