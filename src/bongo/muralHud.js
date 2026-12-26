const STYLE_ID = 'mural-mission-hud-styles';
const HUD_ROOT_ID = 'mural-mission-hud';

const TOOL_ITEMS = Object.freeze([
  Object.freeze({ id: 'hammer', key: '1', label: 'Hammer' }),
  Object.freeze({ id: 'breaker', key: '2', label: 'Breaker' }),
  Object.freeze({ id: 'spray', key: '3', label: 'Spray' }),
]);

const HUD_CSS = `
#${HUD_ROOT_ID} {
  position: fixed;
  top: auto;
  bottom: 68px;
  left: 0;
  right: 0;
  z-index: 26;
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 16px;
  pointer-events: none;
  font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
  color: #f4f1ea;
}
#${HUD_ROOT_ID}[hidden] { display: none !important; }
body.hud-hidden #${HUD_ROOT_ID} { display: none !important; }

#${HUD_ROOT_ID} .mural-hud__card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 11px;
  border-radius: 999px;
  background: rgba(11, 28, 24, 0.82);
  border: 1px solid rgba(235, 224, 198, 0.24);
  backdrop-filter: blur(8px);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  pointer-events: none;
}
#${HUD_ROOT_ID} .mural-hud__bar {
  width: 82px;
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  overflow: hidden;
}
#${HUD_ROOT_ID} .mural-hud__fill {
  display: block;
  width: 100%;
  height: 100%;
  background: linear-gradient(90deg, #ef4444, #f59e0b 55%, #10b981);
  transition: width 120ms ease;
}
#${HUD_ROOT_ID} .mural-hud__pct {
  min-width: 32px;
  text-align: right;
  font-weight: 700;
  color: #f8e3a1;
}
#${HUD_ROOT_ID} .mural-hud__prompt {
  padding: 5px 11px;
  border-radius: 999px;
  background: rgba(19, 44, 37, 0.92);
  border: 1px solid rgba(251, 191, 36, 0.55);
  font-size: 11px;
  font-weight: 600;
  color: #fef3c7;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.3);
}
#${HUD_ROOT_ID} .mural-hud__prompt kbd {
  display: inline-block;
  margin-right: 6px;
  padding: 1px 6px;
  border-radius: 5px;
  background: #fbbf24;
  color: #1c1917;
  font-size: 10px;
  font-weight: 800;
}
#${HUD_ROOT_ID} .mural-hud__tools {
  display: flex;
  align-items: center;
  gap: 5px;
  pointer-events: auto;
}
#${HUD_ROOT_ID} .mural-hud__tool {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid rgba(235, 224, 198, 0.24);
  background: rgba(11, 28, 24, 0.78);
  color: #f4f1ea;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
}
#${HUD_ROOT_ID} .mural-hud__tool[aria-pressed="true"] {
  border-color: #fbbf24;
  background: rgba(251, 191, 36, 0.24);
  color: #fef3c7;
}
#${HUD_ROOT_ID} .mural-hud__tool:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
#${HUD_ROOT_ID} .mural-hud__tool kbd {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.14);
  font-size: 9px;
}
#${HUD_ROOT_ID} .mural-hud__touch {
  position: fixed;
  right: 16px;
  bottom: 132px;
  display: flex;
  gap: 8px;
  pointer-events: auto;
}
#${HUD_ROOT_ID} .mural-hud__touch[hidden] { display: none !important; }
#${HUD_ROOT_ID} .mural-hud__touch-btn {
  min-width: 58px;
  padding: 10px 12px;
  border-radius: 999px;
  border: 1px solid rgba(251, 191, 36, 0.55);
  background: rgba(11, 28, 24, 0.84);
  color: #fef3c7;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  touch-action: none;
  user-select: none;
}
body.touch-device.excavator-driving #touch-controls .touch-actions,
body.touch-device.excavator-driving #touch-controls .touch-look-hint {
  display: none !important;
}
body.touch-device #${HUD_ROOT_ID} {
  top: 72px;
  bottom: auto;
  flex-direction: column;
  gap: 5px;
}
body.touch-device #${HUD_ROOT_ID} .mural-hud__card {
  gap: 7px;
  padding: 4px 9px;
  font-size: 10px;
}
body.touch-device #${HUD_ROOT_ID} .mural-hud__bar {
  width: 72px;
  height: 5px;
}
body.touch-device #${HUD_ROOT_ID} .mural-hud__prompt {
  padding: 4px 9px;
  font-size: 10px;
}
body.touch-device #${HUD_ROOT_ID} .mural-hud__prompt kbd {
  margin-right: 4px;
  padding: 1px 4px;
  font-size: 9px;
}
body.touch-device #${HUD_ROOT_ID} .mural-hud__tools {
  gap: 4px;
  flex-wrap: wrap;
  justify-content: center;
}
body.touch-device #${HUD_ROOT_ID} .mural-hud__tool {
  padding: 4px 8px;
  font-size: 10px;
}
body.touch-device #${HUD_ROOT_ID} .mural-hud__tool kbd {
  display: none;
}
body.touch-device #${HUD_ROOT_ID} .mural-hud__touch {
  right: max(12px, env(safe-area-inset-right));
  bottom: calc(max(12px, env(safe-area-inset-bottom)) + 206px);
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  max-width: calc(100vw - 160px);
}
@media (orientation: portrait) {
  body.touch-device #${HUD_ROOT_ID} {
    top: calc(max(7px, env(safe-area-inset-top)) + 178px);
    left: 10px;
    right: 10px;
    gap: 4px;
  }
  body.touch-device #${HUD_ROOT_ID} .mural-hud__card {
    padding: 4px 8px;
    font-size: 10px;
  }
  body.touch-device #${HUD_ROOT_ID} .mural-hud__tool {
    padding: 4px 8px;
    font-size: 10px;
  }
  body.touch-device #${HUD_ROOT_ID} .mural-hud__touch {
    right: max(12px, env(safe-area-inset-right));
    bottom: calc(max(18px, env(safe-area-inset-bottom)) + 236px);
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
    max-width: min(210px, 56vw);
  }
  body.touch-device #${HUD_ROOT_ID} .mural-hud__touch-btn {
    min-width: 50px;
    padding: 8px 10px;
    font-size: 10px;
  }
}
`;

function injectStyles(doc) {
  if (!doc?.head || doc.getElementById?.(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = HUD_CSS;
  doc.head.appendChild(style);
}

/**
 * Compact DOM mission HUD mounted dynamically inside #app (zero index.html edits).
 * Gracefully degrades to a no-op controller when no DOM parent is provided (e.g. Node tests).
 */
export function createMuralHud({
  parent = null,
  touch = false,
  onSelectTool = null,
  onCycleTool = null,
  onUseChange = null,
  onSmash = null,
  onBoomAdjust = null,
  onExitExcavator = null,
  onReset = null,
} = {}) {
  const doc = parent?.ownerDocument ?? null;
  if (!parent || !doc?.createElement) {
    return {
      root: null,
      state: {
        visible: false,
        intactPercent: 100,
        unlocked: false,
        activeTool: 'none',
        nearTable: false,
        nearExcavator: false,
        inExcavator: false,
        boomDeg: 7,
        highRipReady: false,
      },
      sync(next = {}) {
        Object.assign(this.state, next);
      },
      dispose() {},
    };
  }

  injectStyles(doc);
  const existing = doc.getElementById?.(HUD_ROOT_ID);
  if (existing?.remove) existing.remove();

  const listeners = [];
  const listen = (target, event, handler, opts) => {
    target.addEventListener(event, handler, opts);
    listeners.push(() => target.removeEventListener(event, handler, opts));
  };

  const el = (tag, className) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    return node;
  };

  const root = el('section');
  root.id = HUD_ROOT_ID;
  root.className = 'mural-hud';
  root.setAttribute('aria-label', 'Mural mission HUD');
  root.hidden = true;

  const card = el('div', 'mural-hud__card');
  const title = el('span');
  title.textContent = 'MURAL';
  const bar = el('div', 'mural-hud__bar');
  const fill = el('span', 'mural-hud__fill');
  bar.appendChild(fill);
  const pct = el('span', 'mural-hud__pct');
  pct.textContent = '100%';
  card.append(title, bar, pct);

  const prompt = el('div', 'mural-hud__prompt');
  prompt.hidden = true;
  const promptKey = el('kbd');
  promptKey.textContent = touch ? 'ENTER' : 'E';
  const promptText = el('span');
  promptText.textContent = 'Pick up tools';
  prompt.append(promptKey, promptText);

  const toolsRow = el('div', 'mural-hud__tools');
  const toolButtons = Object.create(null);
  for (const item of TOOL_ITEMS) {
    const btn = el('button', 'mural-hud__tool');
    btn.type = 'button';
    btn.dataset.tool = item.id;
    btn.setAttribute('aria-pressed', 'false');
    btn.disabled = true;
    const kbd = el('kbd');
    kbd.textContent = item.key;
    const label = el('span');
    label.textContent = item.label;
    btn.append(kbd, label);
    listen(btn, 'click', () => onSelectTool?.(item.id));
    toolsRow.appendChild(btn);
    toolButtons[item.id] = btn;
  }

  root.append(card, prompt, toolsRow);

  let touchBar = null;
  let excavTouchBar = null;
  let smashBtn = null;
  if (touch) {
    touchBar = el('div', 'mural-hud__touch');
    touchBar.hidden = true;

    const useBtn = el('button', 'mural-hud__touch-btn');
    useBtn.type = 'button';
    useBtn.dataset.muralAction = 'use';
    useBtn.textContent = 'USE';
    listen(useBtn, 'pointerdown', (e) => { e.preventDefault(); onUseChange?.(true); });
    listen(useBtn, 'pointerup', () => onUseChange?.(false));
    listen(useBtn, 'pointercancel', () => onUseChange?.(false));
    listen(useBtn, 'pointerleave', () => onUseChange?.(false));

    const toolBtn = el('button', 'mural-hud__touch-btn');
    toolBtn.type = 'button';
    toolBtn.dataset.muralAction = 'tool';
    toolBtn.textContent = 'TOOL';
    listen(toolBtn, 'click', (e) => { e.preventDefault(); onCycleTool?.(); });

    const resetBtn = el('button', 'mural-hud__touch-btn');
    resetBtn.type = 'button';
    resetBtn.dataset.muralAction = 'reset';
    resetBtn.textContent = 'RESET';
    listen(resetBtn, 'click', (e) => { e.preventDefault(); onReset?.(); });

    touchBar.append(useBtn, toolBtn, resetBtn);
    root.appendChild(touchBar);

    excavTouchBar = el('div', 'mural-hud__touch mural-hud__touch--excavator');
    excavTouchBar.hidden = true;

    const boomDownBtn = el('button', 'mural-hud__touch-btn');
    boomDownBtn.type = 'button';
    boomDownBtn.dataset.muralAction = 'boom-down';
    boomDownBtn.textContent = 'BOOM -';
    listen(boomDownBtn, 'pointerdown', (e) => { e.preventDefault(); onBoomAdjust?.(-1); });
    listen(boomDownBtn, 'pointerup', () => onBoomAdjust?.(0));
    listen(boomDownBtn, 'pointercancel', () => onBoomAdjust?.(0));
    listen(boomDownBtn, 'pointerleave', () => onBoomAdjust?.(0));

    const boomUpBtn = el('button', 'mural-hud__touch-btn');
    boomUpBtn.type = 'button';
    boomUpBtn.dataset.muralAction = 'boom-up';
    boomUpBtn.textContent = 'BOOM +';
    listen(boomUpBtn, 'pointerdown', (e) => { e.preventDefault(); onBoomAdjust?.(1); });
    listen(boomUpBtn, 'pointerup', () => onBoomAdjust?.(0));
    listen(boomUpBtn, 'pointercancel', () => onBoomAdjust?.(0));
    listen(boomUpBtn, 'pointerleave', () => onBoomAdjust?.(0));

    smashBtn = el('button', 'mural-hud__touch-btn');
    smashBtn.type = 'button';
    smashBtn.dataset.muralAction = 'smash';
    smashBtn.textContent = 'SMASH';
    listen(smashBtn, 'pointerdown', (e) => { e.preventDefault(); onSmash?.(); });

    const exitBtn = el('button', 'mural-hud__touch-btn');
    exitBtn.type = 'button';
    exitBtn.dataset.muralAction = 'exit-excavator';
    exitBtn.textContent = 'EXIT';
    listen(exitBtn, 'click', (e) => { e.preventDefault(); onExitExcavator?.(); });

    excavTouchBar.append(boomDownBtn, boomUpBtn, smashBtn, exitBtn);
    root.appendChild(excavTouchBar);
  }

  parent.appendChild(root);

  const last = {
    visible: false,
    intactPercent: -1,
    unlocked: null,
    activeTool: '',
    promptMode: '',
    promptCopy: '',
    inExcavator: null,
    highRipReady: null,
  };

  function sync({
    visible = false,
    intactPercent = 100,
    unlocked = false,
    activeTool = 'none',
    nearTable = false,
    nearExcavator = false,
    inExcavator = false,
    boomDeg = 7,
    highRipReady = false,
  } = {}) {
    const show = Boolean(visible);
    const clampedPct = Math.max(0, Math.min(100, Math.round(intactPercent)));
    const isUnlocked = Boolean(unlocked);
    const isExcav = Boolean(inExcavator);
    const isHigh = Boolean(highRipReady);
    const safeBoomDeg = Number.isFinite(boomDeg) ? Math.round(boomDeg) : 7;

    let promptMode = '';
    let keyText = '';
    let msgText = '';
    if (show && isExcav) {
      promptMode = 'excavator-active';
      keyText = touch ? 'EXIT' : 'E';
      msgText = touch
        ? `Excavator · Boom ${safeBoomDeg}° · Move · Aim · ${isHigh ? 'HIGH' : 'SMASH'}`
        : `Exit · Boom ${safeBoomDeg}° · WASD Drive · Mouse Aim · Space/Click SMASH`;
    } else if (show && nearExcavator) {
      promptMode = 'excavator-board';
      keyText = touch ? 'ENTER' : 'E';
      msgText = 'Board Excavator';
    } else if (show && !isUnlocked && nearTable) {
      promptMode = 'table';
      keyText = touch ? 'ENTER' : 'E';
      msgText = 'Pick up tools';
    }
    const promptCopy = `${keyText}|${msgText}`;

    if (last.visible !== show) {
      last.visible = show;
      root.hidden = !show;
    }
    if (last.intactPercent !== clampedPct) {
      last.intactPercent = clampedPct;
      pct.textContent = `${clampedPct}%`;
      fill.style.width = `${clampedPct}%`;
    }
    if (last.promptMode !== promptMode || last.promptCopy !== promptCopy) {
      last.promptMode = promptMode;
      last.promptCopy = promptCopy;
      prompt.hidden = !promptMode;
      if (promptMode) {
        promptKey.textContent = keyText;
        promptText.textContent = msgText;
      }
    }
    if (last.inExcavator !== isExcav) {
      last.inExcavator = isExcav;
      toolsRow.hidden = isExcav;
    }
    if (last.highRipReady !== isHigh) {
      last.highRipReady = isHigh;
      if (smashBtn) smashBtn.textContent = isHigh ? 'HIGH' : 'SMASH';
    }
    if (last.unlocked !== isUnlocked || last.activeTool !== activeTool) {
      last.unlocked = isUnlocked;
      last.activeTool = activeTool;
      for (const item of TOOL_ITEMS) {
        const btn = toolButtons[item.id];
        btn.disabled = !isUnlocked;
        btn.setAttribute('aria-pressed', String(isUnlocked && activeTool === item.id));
      }
    }
    if (touchBar) touchBar.hidden = !(show && isUnlocked && !isExcav);
    if (excavTouchBar) excavTouchBar.hidden = !(show && isExcav);
  }

  function dispose() {
    for (const off of listeners) off();
    listeners.length = 0;
    if (root.remove) root.remove();
  }

  return { root, sync, dispose };
}
