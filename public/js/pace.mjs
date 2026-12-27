// When AEON is asked again. While somebody looks: everything on the page, every few seconds. While the tab is hidden:
// only the numbers its title shows, once a minute. Whoever comes back sees the present state at once.
const LOOKING = 4000;
const AWAY = 60_000;

export function createPace({ everything, numbers }) {
  let timer = null;
  let isOn = false;
  function rest() {
    clearTimeout(timer);
    if (isOn) timer = setTimeout(() => ask(document.hidden ? numbers : everything), document.hidden ? AWAY : LOOKING);
  }
  async function ask(work) {
    clearTimeout(timer);
    if (!isOn) return;
    try {
      await work();
    } finally {
      rest();
    }
  }
  const now = () => ask(everything);
  document.addEventListener('visibilitychange', () => { if (document.hidden) rest(); else now(); });
  return {
    now,
    start() { isOn = true; return now(); },
    stop() { isOn = false; clearTimeout(timer); },
  };
}
