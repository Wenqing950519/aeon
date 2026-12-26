// Development only: draws the board of one world in a slot, for /board-preview.html.
import { api } from '../api.mjs';
import { errorState } from '../components.mjs';
import { worldActivity } from '../feeds.mjs';
import { applyTheme } from '../theme.mjs';
import { renderBoard } from './index.mjs';
import { fill } from '../ui.mjs';

const query = new URLSearchParams(location.search);
const slot = document.querySelector('#slot');
slot.style.width = `${query.get('w') ?? 760}px`;
slot.style.height = `${query.get('h') ?? 400}px`;
applyTheme();

async function reload() {
  const id = query.get('world');
  const [detail, { events }] = await Promise.all([api.get(`/worlds/${id}`), worldActivity(id)]);
  fill(slot, await renderBoard({ world: detail.world, detail, events, reload }));
}

reload().catch((error) => fill(slot, errorState(error, reload)));
