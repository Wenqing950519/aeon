// The icon set: 24-unit grid, 1.6 stroke, drawn for this interface. Icons are decorative; the text beside them speaks.
import { s } from './ui.mjs';

const SHAPES = {
  // Places
  overview: 'M4 5h7v8H4zM15 5h5v4h-5zM15 13h5v6h-5zM4 17h7v2H4z',
  world: 'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0M3.5 12h17M12 3.5c-5 5-5 12 0 17M12 3.5c5 5 5 12 0 17',
  resident: 'M8.2 8a3.8 3.8 0 1 0 7.6 0a3.8 3.8 0 1 0-7.6 0M4.5 20c.6-4.2 3.6-6 7.5-6s6.9 1.8 7.5 6',
  task: 'M6 4h12v16H6zM9 9h6M9 13h6M9 17h3',
  connect: 'M9 7V3.5M15 7V3.5M6.5 7h11v4.5a5.5 5.5 0 0 1-11 0zM12 17v3.5',
  alert: 'M12 4L21 19.5H3zM12 10v4.5M12 17v.2',
  activity: 'M4 6h3M4 12h3M4 18h3M10.5 6H20M10.5 12H20M10.5 18H16',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  help: 'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0M9.6 9.7a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2.9-1.2 1.7M12 16.4v.2',
  // Things
  key: 'M4 15.5a4 4 0 1 0 8 0a4 4 0 1 0-8 0M11 12.5L20 3.5M16.5 7l3 3',
  lesson: 'M5 4.5h10.5a3.5 3.5 0 0 1 3.5 3.5v12H8.5A3.5 3.5 0 0 1 5 16.5zM5 16.5A3.5 3.5 0 0 1 8.5 13H19',
  memory: 'M12 4l8 4l-8 4l-8-4zM4 12l8 4l8-4M4 16l8 4l8-4',
  host: 'M12 4v16M7 20h10M4 8h16M4 8l-1.5 5h5L6 8M18 8l-1.5 5h5L20 8',
  // Actions
  add: 'M12 5v14M5 12h14',
  start: 'M8 5l11 7l-11 7z',
  pause: 'M8.5 5v14M15.5 5v14',
  next: 'M5 6l8 6l-8 6zM17.5 6v12',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M14.5 6L8.5 12l6 6',
  forward: 'M9.5 6l6 6l-6 6',
  copy: 'M9 9h11v11H9zM5.5 15H4V4h11v1.5',
  download: 'M12 4v11M7.5 11l4.5 4.5l4.5-4.5M5 20h14',
  upload: 'M12 16V5M7.5 9L12 4.5L16.5 9M5 20h14',
  edit: 'M4.5 19.5l1-4.5L16 4.5l3.5 3.5L9 18.5zM13.5 7l3.5 3.5',
  search: 'M4.5 10.5a6 6 0 1 0 12 0a6 6 0 1 0-12 0M15 15l5 5',
  table: 'M4 5h16v14H4zM4 10h16M10 10v9',
  chart: 'M4 4v16h16M8.5 16v-4M12.5 16V8M16.5 16v-6',
  sun: 'M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4',
  moon: 'M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z',
  undo: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11H9',
  retire: 'M10 4H5v16h5M14 8l4 4l-4 4M9 12h9',
};

// Status marks. Each state has its own shape, so they still differ without colour.
const MARKS = {
  running: () => [s('circle', { cx: 12, cy: 12, r: 9 }), s('circle', { cx: 12, cy: 12, r: 4.5, fill: 'currentColor', stroke: 'none' })],
  waiting: () => [s('circle', { cx: 12, cy: 12, r: 8 })],
  done: () => [s('path', { d: 'M4.5 12.5l5 5L19.5 7' })],
  paused: () => [s('path', { d: 'M8.5 5v14M15.5 5v14' })],
  notice: () => [s('circle', { cx: 12, cy: 12, r: 9 }), s('path', { d: 'M12 11v5.5M12 7.5v.2' })],
  attention: () => [s('path', { d: 'M12 3.5L21.5 20h-19zM12 10v4.5M12 17v.2' })],
  critical: () => [s('path', { d: 'M8 3h8l5 5v8l-5 5H8l-5-5V8z', fill: 'currentColor' }), s('path', { d: 'M12 7.5v5.5M12 16.3v.2', stroke: 'var(--surface)' })],
  stopped: () => [s('path', { d: 'M6 12h12' })],
};

const frame = (strokeWidth, children) => s('svg', {
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': strokeWidth,
  'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
}, ...children);

export const ICON_NAMES = Object.keys(SHAPES);
export const icon = (name) => frame(1.6, [s('path', { d: SHAPES[name] })]);
export const markIcon = (name) => frame(2.4, MARKS[name]());
