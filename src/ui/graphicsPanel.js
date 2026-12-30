const TIME_OPTIONS = Object.freeze([
  { id: 'sunrise', label: 'Sunrise' },
  { id: 'midday', label: 'Day' },
  { id: 'golden', label: 'Golden' },
  { id: 'bluehour', label: 'Blue Hour' },
  { id: 'night', label: 'Night' },
]);

const WEATHER_OPTIONS = Object.freeze([
  { id: 'clear', label: 'Clear' },
  { id: 'hazy', label: 'Mild' },
  { id: 'monsoon', label: 'Monsoon' },
]);

const SHADOW_OPTIONS = Object.freeze([
  { id: 'soft', label: 'Soft' },
  { id: 'crisp', label: 'Crisp' },
  { id: 'off', label: 'Off' },
]);

const QUALITY_OPTIONS = Object.freeze([
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
]);

/**
 * Translucent dark-glass Atmosphere & Graphics HUD panel (DIU Immersive 1.0 inspired,
 * styled in IU emerald/gold palette). Collapsible to a compact pill on small/touch screens.
 */
export function mountGraphicsPanel({
  parent,
  touch = false,
  initial = {},
  onChange = () => {},
} = {}) {
  if (!parent || typeof document === 'undefined') return null;

  const state = {
    timeOfDay: initial.timeOfDay ?? 'golden',
    weather: initial.weather ?? 'clear',
    wind: initial.wind ?? 0.35,
    fogScale: initial.fogScale ?? 1.0,
    campusLights: initial.campusLights !== false,
    sunShafts: initial.sunShafts !== false,
    shadowMode: initial.shadowMode ?? 'soft',
    quality: initial.quality ?? 'high',
    autoCycle: false,
    collapsed: initial.collapsed ?? true,
  };

  const root = document.createElement('aside');
  root.id = 'graphics-panel';
  root.className = 'graphics-panel';
  root.setAttribute('aria-label', 'Time, weather, and graphics settings');
  root.hidden = true;
  if (state.collapsed) root.classList.add('is-collapsed');

  const header = document.createElement('div');
  header.className = 'gp-header';
  const title = document.createElement('span');
  title.className = 'gp-title';
  title.textContent = 'Time & weather';
  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'gp-toggle';
  toggleBtn.setAttribute('aria-expanded', String(!state.collapsed));
  toggleBtn.textContent = state.collapsed ? '▾' : '×';
  header.append(title, toggleBtn);

  const body = document.createElement('div');
  body.className = 'gp-body';

  const makeRow = (labelText, contentEl) => {
    const row = document.createElement('div');
    row.className = 'gp-row';
    const lbl = document.createElement('span');
    lbl.className = 'gp-label';
    lbl.textContent = labelText;
    row.append(lbl, contentEl);
    return row;
  };

  const pillGroups = {};
  const makePillGroup = (key, options) => {
    const wrap = document.createElement('div');
    wrap.className = 'gp-pills';
    const buttons = [];
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gp-pill';
      btn.dataset.key = key;
      btn.dataset.value = opt.id;
      btn.textContent = opt.label;
      btn.setAttribute('aria-pressed', String(state[key] === opt.id));
      btn.classList.toggle('is-active', state[key] === opt.id);
      btn.addEventListener('click', () => {
        state[key] = opt.id;
        if (key === 'timeOfDay') state.autoCycle = false;
        syncUI();
        onChange({ ...state }, key);
      });
      wrap.appendChild(btn);
      buttons.push(btn);
    }
    pillGroups[key] = buttons;
    return wrap;
  };

  const makeSlider = (key, min, max, step, format) => {
    const wrap = document.createElement('div');
    wrap.className = 'gp-slider-wrap';
    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'gp-slider';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(state[key]);
    const val = document.createElement('span');
    val.className = 'gp-val';
    val.textContent = format(state[key]);
    input.addEventListener('input', () => {
      state[key] = Number(input.value);
      val.textContent = format(state[key]);
      onChange({ ...state }, key);
    });
    wrap.append(input, val);
    return { wrap, input, val, format };
  };

  const timeGroup = makePillGroup('timeOfDay', TIME_OPTIONS);
  const autoWrap = document.createElement('label');
  autoWrap.className = 'gp-check';
  const autoCb = document.createElement('input');
  autoCb.type = 'checkbox';
  autoCb.checked = state.autoCycle;
  autoCb.addEventListener('change', () => {
    state.autoCycle = autoCb.checked;
    onChange({ ...state }, 'autoCycle');
  });
  autoWrap.append(autoCb, document.createTextNode(' Let day cycle automatically'));

  const weatherGroup = makePillGroup('weather', WEATHER_OPTIONS);
  const fogCtrl = makeSlider('fogScale', 0, 1.8, 0.05, v => `${Math.round(v * 100)}%`);
  const windCtrl = makeSlider('wind', 0, 1.6, 0.05, v => `${Math.round(v * 100)}%`);

  const lightsWrap = document.createElement('label');
  lightsWrap.className = 'gp-check';
  const lightsCb = document.createElement('input');
  lightsCb.type = 'checkbox';
  lightsCb.checked = state.campusLights;
  lightsCb.addEventListener('change', () => {
    state.campusLights = lightsCb.checked;
    onChange({ ...state }, 'campusLights');
  });
  lightsWrap.append(lightsCb, document.createTextNode(' Campus lights at night'));

  const raysWrap = document.createElement('label');
  raysWrap.className = 'gp-check';
  const raysCb = document.createElement('input');
  raysCb.type = 'checkbox';
  raysCb.checked = state.sunShafts;
  raysCb.addEventListener('change', () => {
    state.sunShafts = raysCb.checked;
    onChange({ ...state }, 'sunShafts');
  });
  raysWrap.append(raysCb, document.createTextNode(' Volumetric sun god-rays'));

  const shadowGroup = makePillGroup('shadowMode', SHADOW_OPTIONS);
  const qualityGroup = makePillGroup('quality', QUALITY_OPTIONS);

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'gp-reset';
  resetBtn.textContent = 'Back to a normal golden day';
  resetBtn.addEventListener('click', () => {
    Object.assign(state, {
      timeOfDay: 'golden',
      weather: 'clear',
      wind: 0.35,
      fogScale: 1.0,
      campusLights: true,
      autoCycle: false,
    });
    syncUI();
    onChange({ ...state }, 'reset');
  });

  body.append(
    makeRow('Time', timeGroup),
    autoWrap,
    makeRow('Weather', weatherGroup),
    makeRow('Haze / Fog', fogCtrl.wrap),
    makeRow('Wind', windCtrl.wrap),
    lightsWrap,
    raysWrap,
    makeRow('Shadows', shadowGroup),
    makeRow('Quality', qualityGroup),
    resetBtn,
  );
  root.append(header, body);
  parent.appendChild(root);

  function syncUI() {
    for (const [key, buttons] of Object.entries(pillGroups)) {
      for (const btn of buttons) {
        const active = state[key] === btn.dataset.value;
        btn.setAttribute('aria-pressed', String(active));
        btn.classList.toggle('is-active', active);
      }
    }
    autoCb.checked = state.autoCycle;
    lightsCb.checked = state.campusLights;
    raysCb.checked = state.sunShafts;
    fogCtrl.input.value = String(state.fogScale);
    fogCtrl.val.textContent = fogCtrl.format(state.fogScale);
    windCtrl.input.value = String(state.wind);
    windCtrl.val.textContent = windCtrl.format(state.wind);
    root.classList.toggle('is-collapsed', state.collapsed);
    toggleBtn.setAttribute('aria-expanded', String(!state.collapsed));
    toggleBtn.textContent = state.collapsed ? '▾' : '×';
    const label = TIME_OPTIONS.find(o => o.id === state.timeOfDay)?.label ?? 'Golden';
    const qLabel = QUALITY_OPTIONS.find(o => o.id === state.quality)?.label ?? 'High';
    title.textContent = state.collapsed ? `${label} · ${qLabel}` : 'Time & weather';
  }

  toggleBtn.addEventListener('click', () => {
    state.collapsed = !state.collapsed;
    syncUI();
  });

  return {
    root,
    get state() { return { ...state }; },
    setVisible(visible) { root.hidden = !visible; },
    setCollapsed(collapsed) { state.collapsed = Boolean(collapsed); syncUI(); },
    setState(patch = {}, { emit = false } = {}) {
      Object.assign(state, patch);
      syncUI();
      if (emit) onChange({ ...state }, 'patch');
    },
    dispose() {
      root.remove();
    },
  };
}
