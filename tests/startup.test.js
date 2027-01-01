import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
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
  assert.match(html, /<picture class="landing-hero">[\s\S]*?<source media="\(prefers-reduced-motion: reduce\)" srcset="\.\/src\/assets\/hujur-ready\.webp">[\s\S]*?<img src="\.\/src\/assets\/hujur-walk\.webp"[^>]*>[\s\S]*?<\/picture>/);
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

test('wide landing removes blurred backdrop and masks, wires picture sources, and swaps hero under reduced motion', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/landing.css', import.meta.url), 'utf8');

  // Blurred backdrop and masks removed from markup and styles.
  assert.doesNotMatch(html, /gate-backdrop/);
  assert.doesNotMatch(css, /gate-backdrop|blur\(|mask-image/);

  // Picture sources serve wide webp on desktop and portrait webp at max-aspect-ratio 4/5.
  assert.match(
    html,
    /<picture class="gate-picture">[\s\S]*?<source media="\(max-aspect-ratio: 4\/5\)" srcset="\.\/src\/assets\/campus-story-bg\.webp"[^>]*>[\s\S]*?<img class="gate-poster" src="\.\/src\/assets\/campus-story-bg-wide\.webp" width="2240" height="960"[^>]*>[\s\S]*?<\/picture>/,
  );
  const wideStat = await stat(new URL('../src/assets/campus-story-bg-wide.webp', import.meta.url));
  const portraitStat = await stat(new URL('../src/assets/campus-story-bg.webp', import.meta.url));
  assert.ok(wideStat.size > 0);
  assert.ok(portraitStat.size > 0);

  // Reduced motion swaps animated hero walk WebP for static ready WebP and disables motion.
  assert.match(
    html,
    /<picture class="landing-hero">[\s\S]*?<source media="\(prefers-reduced-motion: reduce\)" srcset="\.\/src\/assets\/hujur-ready\.webp">[\s\S]*?<img src="\.\/src\/assets\/hujur-walk\.webp"[^>]*>[\s\S]*?<\/picture>/,
  );
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\s*\{[\s\S]*animation:none!important;[\s\S]*transition:none!important;/);

  // Desktop cover stage, hero anchoring, top-left scrim, title clamp, bottom-center CTA, bottom-right credit.
  assert.match(css, /#landing::before\s*\{[\s\S]*radial-gradient\(/);
  assert.match(css, /#landing \.gate-stage\s*\{[^}]*width:max\(100vw,233\.31dvh\);[^}]*height:max\(100dvh,42\.86vw\);[^}]*transform:translate\(-50%,-50%\);/);
  assert.match(css, /#landing \.gate-poster\s*\{[^}]*object-fit:cover;[^}]*object-position:50% 50%;/);
  assert.match(css, /#landing \.landing-hero\s*\{[^}]*left:34\.5%;[^}]*bottom:2\.5%;[^}]*height:33%;/);
  assert.match(css, /#landing \.landing-title\s*\{[^}]*top:max\(clamp\([^)]+\),env\(safe-area-inset-top\)\);/);
  assert.match(css, /#landing \.hero__actions\s*\{[^}]*left:50%;[^}]*bottom:[^;]+;[^}]*transform:translateX\(-50%\);/);
  assert.match(css, /#landing \.landing-credit\s*\{[^}]*right:max\([^;]+;[^}]*bottom:max\([^;]+;/);

  // Mobile portrait (<= 4/5) centered 4:3 stage on matte #0e120f and pinned mobile hero.
  const mobileBlock = css.match(/@media \(max-aspect-ratio:4\/5\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mobileBlock, 'missing @media (max-aspect-ratio:4/5) block');
  assert.match(mobileBlock[1], /#landing\s*\{\s*background:#0e120f;\s*\}/);
  assert.match(mobileBlock[1], /#landing \.gate-stage\s*\{[^}]*width:100vw;[^}]*aspect-ratio:4 \/ 3;[^}]*top:50%;/);
  assert.match(mobileBlock[1], /#landing \.landing-hero\s*\{[^}]*left:22%;[^}]*bottom:2\.3%;[^}]*height:33%;/);

  // Short landscape must not override the hero off the road.
  const shortLandscape = css.match(/@media \(max-height:500px\) and \(orientation:landscape\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(shortLandscape, 'missing short landscape block');
  assert.doesNotMatch(shortLandscape[1], /\.landing-hero/);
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
