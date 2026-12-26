// A region that keeps itself up to date. It asks again on every refresh and only redraws when the answer changed,
// so typing, scrolling and focus are left alone while nothing happens.
import { isAbort } from './api.mjs';
import { errorState, loading } from './components.mjs';
import { fill, h, refill } from './ui.mjs';

// load() resolves to plain data; draw(data) returns nodes. Returns { node, refresh }.
export function createRegion({ load, draw, selector = 'div.region' }) {
  const node = h(selector, null, loading());
  let drawn;
  async function refresh() {
    try {
      const data = await load();
      const print = JSON.stringify(data);
      if (print === drawn) return;
      refill(node, draw(data));
      drawn = print;
    } catch (error) {
      // A region that already shows something keeps it; the bar at the top says AEON is out of reach.
      if (isAbort(error) || (drawn && error.code === 'unreachable')) return;
      drawn = undefined;
      fill(node, errorState(error, refresh));
      if (!error.code) throw error;
    }
  }
  return { node, refresh };
}
