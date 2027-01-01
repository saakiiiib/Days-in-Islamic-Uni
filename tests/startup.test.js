import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createLanding } from '../src/ui/startup.js';

test('landing rebrands to Days in Islamic Uni, offers only Enter, and loads menu before the heavy game', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const hud = await readFile(new URL('../src/ui/hud.js', import.meta.url), 'utf8');
  assert.match(html, /<title>Days in Islamic Uni/);
  assert.match(html, /<h1 id="heroTitle">Days in<br><em>Islamic Uni\.<\/em><\/h1>/);
  assert.match(html, /DAYS IN ISLAMIC UNI<small>175 ACRES · KUSHTIA<\/small>/);
  assert.match(html, /ইসলামী বিশ্ববিদ্যালয় · কুষ্টিয়া/);
  assert.match(html, /Cormorant\+Garamond.*Hind\+Siliguri.*Plus\+Jakarta\+Sans/);
  assert.doesNotMatch(html, /GTA Islamic University|Campus Story/);
  assert.doesNotMatch(hud, /GTA Islamic University|Campus Story/);
  assert.match(hud, /Days in Islamic Uni · LIVING CAMPUS/);
  assert.match(html, /id="enterButton"/);
  assert.match(html, /src="\.\/src\/assets\/hujur-walk\.webp"/);
  assert.match(html, /srcset="\.\/src\/assets\/hujur-ready\.webp"/);
  assert.match(html, /<footer class="landing-credit">NS Interactive<\/footer>/);
  assert.doesNotMatch(html, /<footer class="landing-credit">(?:(?!<\/footer>)[\s\S])*OpenStreetMap(?:(?!<\/footer>)[\s\S])*<\/footer>/i);
  assert.match(html, /<footer class="attribution" hidden>[\s\S]*© OpenStreetMap contributors[\s\S]*ODbL 1\.0[\s\S]*<\/footer>/);
  assert.match(html, /openstreetmap\.org\/copyright/);
  assert.doesNotMatch(html, /data-char=|data-spawn=|data-time=|niqab|mainGateView|controlsDialog/);
  assert.match(html, /id="lighting-time"[^>]*>.*<option value="golden" selected>/);
  assert.match(html, /Kushtia · NOAA solar angle/);
  assert.doesNotMatch(html, /hero__description|Explore a living re-creation/);
  assert.match(html, /src="\.\/src\/landing\.js"/);
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(main, /setCharacterType\('hujur'\)/);
});

// Minimal DOM fixture exercises state transitions without starting WebGL.
function menuFixture() {
  const element = () => {
    const attributes = {}, listeners = {};
    return { hidden: false, disabled: false, textContent: '', value: '', dataset: {}, style: {},
      setAttribute: (key, value) => { attributes[key] = value; },
      getAttribute: key => attributes[key], removeAttribute: key => delete attributes[key],
      addEventListener: (event, callback) => { (listeners[event] ??= []).push(callback); },
      fire: (event, data = {}) => { for (const callback of listeners[event] ?? []) callback(data); },
    };
  };
  const nodes = new Map(['retry-loading','enterButton','loadingPanel','enterButtonLabel','loadingMessage','loadingPercent',
    'loadingBar','loadingProgress','error-message','lighting-time'].map(id => [id, element()]));
  const doc = { ...element(), body: element(), getElementById: id => nodes.get(id) };
  return { doc, nodes };
}

test('landing preserves real progress, error gating and retry', () => {
  const { doc, nodes } = menuFixture();
  let retries = 0;
  const menu = createLanding(doc, { reload: () => { retries++; } });
  menu.progress('Loading models…', { completed: 1, total: 4 });
  assert.equal(nodes.get('loadingBar').style.width, '25%');
  menu.setReady(true);
  assert.equal(nodes.get('enterButton').disabled, false);
  assert.equal(nodes.get('enterButtonLabel').textContent, 'Enter Campus');
  menu.fail(new Error('offline'));
  assert.equal(nodes.get('enterButton').disabled, true);
  assert.equal(nodes.get('error-message').textContent, 'offline');
  assert.equal(nodes.get('retry-loading').hidden, false);
  nodes.get('retry-loading').fire('click');
  assert.equal(retries, 1);
});

test('in-game time control stays in step with the timeOfDay store', () => {
  const { doc, nodes } = menuFixture();
  const menu = createLanding(doc), times = [];
  menu.timeOfDay.subscribe(value => times.push(value));
  assert.equal(nodes.get('lighting-time').value, 'golden');
  nodes.get('lighting-time').value = 'night';
  nodes.get('lighting-time').fire('change', { target: nodes.get('lighting-time') });
  assert.equal(menu.timeOfDay.value, 'night');
  assert.equal(menu.timeOfDay.select('midnight'), false);
  assert.deepEqual(times, ['night']);
});
