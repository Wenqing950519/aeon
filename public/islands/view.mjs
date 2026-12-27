const SITE_LABELS = { market: '市集', tower: '觀測站', signal: '通訊站' };
const STATUS_NOTES = {
  offline: '暫時失聯，播放上次回放',
  file: '離線回放',
  pending: '本集播完即換場',
};
const UPDATE_NOTE = '連線時會定期查看是否有新的已完成任務，播完再換場。暫時失聯時會重播上次的回放。';
const FILE_NOTE = '這份離線檔可重播原有回放。';

const byId = (id) => document.getElementById(id);

function writeText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

function elapsedLabel(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)} 分 ${total % 60} 秒`;
}

function siteOf(event) {
  return Object.hasOwn(SITE_LABELS, event.site) ? SITE_LABELS[event.site] : '';
}

function logEntry(event) {
  const item = document.createElement('li');
  const link = document.createElement('button');
  const time = document.createElement('span');
  const details = document.createElement('span');
  const action = document.createElement('strong');
  const subtitle = document.createElement('span');

  link.type = 'button';
  link.dataset.at = String(event.at);
  time.className = 'activity-time';
  details.className = 'activity-details';
  time.textContent = clock(event.at);
  action.textContent = [siteOf(event), event.title].filter(Boolean).join(' · ');
  subtitle.textContent = event.log ?? event.text;
  details.append(action, subtitle);
  link.append(time, details);
  item.append(link);
  return item;
}

function chapterTick(event, duration) {
  const tick = document.createElement('span');
  tick.style.left = `${100 * event.at / duration}%`;
  return tick;
}

function measureScene(container) {
  const header = byId('station-header');
  const player = byId('replay-player');
  const stageBounds = container.getBoundingClientRect();
  const top = Math.ceil(header.getBoundingClientRect().bottom - stageBounds.top + 12);
  const bottom = Math.ceil(stageBounds.bottom - player.getBoundingClientRect().top + 14);
  container.style.setProperty('--stage-top', `${top}px`);
  container.style.setProperty('--stage-bottom', `${bottom}px`);
}

function watchScene(container, signal) {
  const measure = () => measureScene(container);
  const observer = new ResizeObserver(measure);
  observer.observe(container);
  observer.observe(byId('station-header'));
  observer.observe(byId('replay-player'));
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  measure();
}

function bindDialog(dialog, openButton, on, signal) {
  on(openButton, 'click', () => dialog.showModal());
  on(dialog, 'click', (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });
  signal.addEventListener('abort', () => dialog.close(), { once: true });
}

function bindFullscreen(on) {
  const button = byId('fullscreen-toggle');
  button.hidden = !document.fullscreenEnabled;
  on(button, 'click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      button.focus();
    }
  });
  on(document, 'fullscreenchange', () => {
    const expanded = Boolean(document.fullscreenElement);
    const label = expanded ? '離開全螢幕' : '全螢幕';
    button.setAttribute('aria-pressed', String(expanded));
    button.setAttribute('aria-label', label);
    button.title = label;
  });
}

function bindKeyboard({ play, position }, { toggle, seek }, on) {
  on(document, 'keydown', (event) => {
    if (play.disabled || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || document.querySelector('dialog[open]')) return;
    const inControl = event.target instanceof Element && event.target.closest('a, button, input, select, textarea, [contenteditable]');
    if (event.key === ' ' && !inControl && !event.repeat) {
      event.preventDefault();
      toggle();
    }
    if ((!inControl || event.target === position) && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const distance = event.key === 'ArrowLeft' ? -5 : 5;
      seek(Math.min(Number(position.max), Math.max(0, position.valueAsNumber + distance)));
    }
  });
}

function bindScrubbing({ position, chapters }, { toggle, seek }, playing, on) {
  let drag = null;
  const endDrag = (event) => {
    if (!drag || (event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
    const { resume } = drag;
    drag = null;
    if (resume && !playing()) toggle();
  };
  const seekAtPointer = (event) => {
    if (!drag || event.pointerId !== drag.pointerId || event.clientX === drag.x) return;
    const { left, width } = chapters.getBoundingClientRect();
    if (!width) return;
    drag.x = event.clientX;
    const fraction = Math.min(1, Math.max(0, (event.clientX - left) / width));
    seek(fraction * Number(position.max));
  };

  on(position, 'input', () => seek(position.valueAsNumber));
  on(position, 'pointerdown', (event) => {
    if (drag || position.disabled || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    drag = { pointerId: event.pointerId, resume: playing() };
    position.focus({ preventScroll: true });
    position.setPointerCapture(event.pointerId);
    if (drag.resume) toggle();
    seekAtPointer(event);
  });
  on(position, 'pointermove', seekAtPointer);
  on(window, 'pointerup', (event) => {
    seekAtPointer(event);
    endDrag(event);
  });
  on(window, 'pointercancel', endDrag);
  on(window, 'blur', endDrag);
  on(position, 'lostpointercapture', endDrag);
}

function updateEpisode({ story, duration }, { chapters, list, position, speed, play, activity }) {
  const events = story?.events ?? [];
  position.max = String(duration);
  for (const control of [position, speed, play, activity]) control.disabled = events.length === 0;
  chapters.replaceChildren(...events.filter((event) => event.at > 0 && event.at < duration).map((event) => chapterTick(event, duration)));
  list.replaceChildren(...events.map(logEntry));
  writeText(byId('activity-title'), story?.title ?? '');
  writeText(byId('story-title'), story?.title ?? '群島回放');
  byId('story-ticket').dataset.kind = story?.kind ?? '';
  byId('info-demo').hidden = !(story?.demo && story.kind === 'procurement');
  writeText(byId('replay-mode'), story ? (story.demo ? '示範回放' : '任務回放') : '群島回放');
}

function updateCaption(state, list, previousIndex) {
  const event = state.story?.events[state.index];
  const stage = byId('story-stage');
  const fallback = state.status === 'loading' ? '正在準備回放' : '目前沒有可播放的任務';
  stage.hidden = !event;
  writeText(byId('story-caption'), event?.text ?? fallback);
  if (event) {
    writeText(byId('story-site'), siteOf(event));
    writeText(byId('story-action'), event.title);
  }
  list.children[previousIndex]?.firstElementChild.removeAttribute('aria-current');
  list.children[state.index]?.firstElementChild.setAttribute('aria-current', 'step');
}

function updateControls({ playing, time, duration, speed }, previous, controls) {
  if (playing !== previous.playing) {
    const label = playing ? '暫停播放' : '播放';
    controls.play.setAttribute('aria-label', label);
    controls.play.title = label;
    controls.play.dataset.playing = String(playing);
  }
  if (speed !== previous.speed) controls.speed.value = String(speed);
  if (time !== previous.time || duration !== previous.duration) {
    controls.position.value = String(time);
    controls.chapters.parentElement.style.setProperty('--progress', `${duration > 0 ? 100 * time / duration : 0}%`);
  }
  if (Math.floor(time) !== Math.floor(previous.time) || duration !== previous.duration) {
    controls.position.setAttribute('aria-valuetext', `${elapsedLabel(time)}，共 ${elapsedLabel(duration)}`);
    writeText(byId('play-elapsed'), clock(time));
    writeText(byId('play-duration'), clock(duration));
  }
}

function updateStatus({ status, story }) {
  const note = byId('connection-note');
  const text = STATUS_NOTES[status] ?? (status === 'error' && story ? '暫時無法取得新回放' : '');
  note.hidden = !text;
  note.dataset.status = status;
  writeText(note, text);
  writeText(byId('info-update'), status === 'file' ? FILE_NOTE : UPDATE_NOTE);
}

export function createView({ toggle, seek, setSpeed }) {
  const container = byId('stage');
  const controller = new AbortController();
  const { signal } = controller;
  const on = (target, type, handler) => target.addEventListener(type, handler, { signal });
  const controls = {
    play: byId('play-toggle'), position: byId('play-position'), speed: byId('play-speed'),
    chapters: byId('timeline-chapters'), list: byId('activity-list'), activity: byId('activity-open'),
  };
  let previous = {};
  const activityDialog = byId('activity-dialog');
  bindDialog(activityDialog, controls.activity, on, signal);
  bindDialog(byId('info-dialog'), byId('info-open'), on, signal);
  bindFullscreen(on);
  bindKeyboard(controls, { toggle, seek }, on);
  bindScrubbing(controls, { toggle, seek }, () => previous.playing, on);
  watchScene(container, signal);

  on(controls.play, 'click', () => toggle());
  on(controls.speed, 'change', () => setSpeed(Number(controls.speed.value)));
  on(controls.list, 'click', (event) => {
    const entry = event.target.closest('button[data-at]');
    if (!entry) return;
    seek(Number(entry.dataset.at));
    activityDialog.close();
  });

  return {
    container,
    render(state) {
      const newStory = state.story !== previous.story || state.duration !== previous.duration;
      const statusChanged = state.status !== previous.status;
      const captionChanged = newStory || state.index !== previous.index || (!state.story && statusChanged);
      if (newStory) updateEpisode(state, controls);
      if (captionChanged) updateCaption(state, controls.list, previous.index);
      if (newStory || statusChanged) updateStatus(state);
      if (captionChanged || statusChanged) measureScene(container);
      updateControls(state, previous, controls);
      previous = state;
    },
    destroy: () => controller.abort(),
  };
}
