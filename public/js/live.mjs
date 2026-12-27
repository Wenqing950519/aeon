// A region that keeps itself up to date. It asks again on every refresh and only redraws when the answer changed,
// so typing, scrolling and focus are left alone while nothing happens.
import { isAbort } from './api.mjs';
import { errorState, loading } from './components.mjs';
import { fill, h, refill } from './ui.mjs';

// A drop-down that hangs open would vanish under the person's hand, so what is new waits for the next refresh.
const canTell = CSS.supports('selector(:open)');
const isChoosing = (node) => canTell && node.querySelector('select:open') !== null;

// For questions that overlap: only what was asked last counts, however late an earlier one comes back. Take a turn when
// asking. Once there is an answer or a failure, the turn says whether a later one has already counted.
export function inOrder() {
  let asked = 0;
  let counted = 0;
  return function takeTurn() {
    const turn = asked += 1;
    return function isLate() {
      if (turn < counted) return true;
      counted = turn;
      return false;
    };
  };
}

// load() resolves to plain data; draw(data) returns nodes. gone(error) returns what to show once the thing itself no
// longer exists, where trying again cannot help. Returns { node, refresh }.
export function createRegion({ load, draw, selector = 'div.region', gone }) {
  const node = h(selector, null, loading());
  let drawn;
  let trouble; // the failure on screen
  const takeTurn = inOrder(); // turning a page asks again while an earlier request may still be on its way
  async function refresh() {
    const isLate = takeTurn();
    try {
      const data = await load();
      if (isLate()) return;
      const print = JSON.stringify(data);
      if (print === drawn || (drawn && isChoosing(node))) return;
      refill(node, draw(data));
      drawn = print;
      trouble = undefined;
    } catch (error) {
      if (isAbort(error) || isLate()) return;
      // A region that already shows something keeps it; the bar at the top says AEON is out of reach.
      if (drawn && error.code === 'unreachable') return false;
      drawn = undefined;
      if (trouble !== error.message) fill(node, (error.code === 'not_found' && gone?.(error)) || errorState(error, retry));
      trouble = error.message;
      if (!error.code) throw error;
      return error.code !== 'unreachable';
    }
  }
  async function retry(button) {
    button.setAttribute('aria-busy', 'true');
    await refresh();
    button.removeAttribute('aria-busy');
  }
  return { node, refresh };
}

// The regions of one page. One that has left the page, such as a window that was closed, is not asked again. One that
// is not on the page yet gets until the next time. Nothing of a region stays here once it has left.
export function createRegions() {
  const all = new Map(); // region -> { firstAnswer, wasLookedFor }
  return {
    add: (region, firstAnswer) => all.set(region, { firstAnswer, wasLookedFor: false }),
    delete: (region) => all.delete(region),
    get size() { return all.size; },
    firstAnswers: () => Promise.all([...all.values()].map(({ firstAnswer }) => firstAnswer)),
    // Resolves to false when AEON could not be reached.
    async refresh() {
      for (const [region, state] of all) {
        if (region.node.isConnected || !state.wasLookedFor) state.wasLookedFor = true;
        else all.delete(region);
      }
      const answers = await Promise.all([...all.keys()].map((region) => region.refresh()));
      return !answers.includes(false);
    },
  };
}
