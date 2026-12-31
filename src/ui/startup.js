export const TIME_OF_DAY_OPTIONS = ['golden', 'night'];

function createChoiceStore(validValues, defaultValue) {
  let value = defaultValue;
  const listeners = new Set();
  return {
    get value() { return value; },
    select(next) {
      if (!validValues.includes(next) || next === value) return false;
      value = next;
      for (const listener of listeners) listener(value);
      return true;
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

/** Backs the in-game View → Sky → Time control. */
export function createTimeOfDaySelection() {
  return createChoiceStore(TIME_OF_DAY_OPTIONS, 'golden');
}

/** The front page has one action: Enter Campus. Menu state exists before importing Three.js. */
export function createLanding(doc, { reload = () => doc.defaultView.location.reload() } = {}) {
  const $ = id => doc.getElementById(id);
  const timeOfDay = createTimeOfDaySelection();
  let ready = false;
  const refreshTimeOfDay = () => {
    const lightingTime = $('lighting-time');
    if (lightingTime) lightingTime.value = timeOfDay.value;
  };
  $('lighting-time')?.addEventListener('change', event => {
    timeOfDay.select(event.target?.value ?? $('lighting-time')?.value);
  });
  timeOfDay.subscribe(refreshTimeOfDay);
  refreshTimeOfDay();
  $('retry-loading')?.addEventListener('click', reload);
  return {
    timeOfDay,
    get ready() { return ready; },
    setReady(value) {
      ready = Boolean(value);
      $('enterButton').disabled = !ready;
      $('loadingPanel').hidden = ready;
      $('enterButtonLabel').textContent = ready ? 'Enter Campus' : 'Preparing campus…';
    },
    progress(message, { completed, total, loadedBytes, totalBytes, detail } = {}) {
      const byteProgress = Number.isFinite(totalBytes) && totalBytes > 0;
      const countProgress = Number.isFinite(total) && total > 0;
      const fraction = byteProgress ? loadedBytes / totalBytes : countProgress ? completed / total : null;
      const percent = fraction === null ? null : Math.min(100, Math.max(0, Math.floor(fraction * 100)));
      $('loadingMessage').textContent = message;
      $('loadingPercent').textContent = detail ?? (byteProgress
        ? `${Math.round((loadedBytes ?? 0) / 1024)} / ${Math.round(totalBytes / 1024)} KB`
        : countProgress ? `${completed} / ${total}` : '');
      $('loadingBar').style.width = `${percent ?? 0}%`;
      $('loadingProgress').dataset.indeterminate = String(percent === null);
      if (percent === null) $('loadingProgress').removeAttribute('aria-valuenow');
      else $('loadingProgress').setAttribute('aria-valuenow', String(percent));
      $('loadingProgress').setAttribute('aria-valuetext', `${message} ${$('loadingPercent').textContent}`);
    },
    fail(error) {
      this.setReady(false);
      doc.body.dataset.gameState = 'error';
      $('error-message').textContent = error?.message || String(error);
      $('error-message').hidden = false;
      $('retry-loading').hidden = false;
      this.progress('Loading stopped. Retry when your connection is ready.');
    },
  };
}
