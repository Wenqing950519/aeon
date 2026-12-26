// The chart half of the developer page.
import { heatGrid, miniBars, rankBars, segmentBar, sparkline, track } from '../charts.mjs';
import { person, residentColor } from '../components.mjs';
import { barChart, boardChart, lineChart } from '../plots.mjs';
import { h } from '../ui.mjs';

const ROUNDS = [1, 2, 3, 4, 5, 6];

const figure = (title, ...content) => h('figure.kit-figure', null, h('figcaption.small.soft', null, title), content);

export const kitFigures = {
  mini: (people) => miniBars(people.map(({ name, color, decisions }) => ({ label: name, value: decisions, color: residentColor(color) })), { label: '做過的決定', unit: ' 次' }),
  segments: () => segmentBar([{ label: '等待', value: 5, color: 'var(--waiting)' }, { label: '處理中', value: 7, color: 'var(--running)' }, { label: '完成', value: 21, color: 'var(--done)' }], { label: '任務' }),
};

const slots = ROUNDS.map((round) => ({
  label: `第 ${round} 回合`,
  state: { 4: 'now', 5: 'open', 6: 'open' }[round] ?? 'past',
  parts: round > 4 ? [] : [{ label: '有行動', value: 7 - round, color: 'var(--world)' }, { label: '先不動', value: round - 1, color: 'var(--waiting)' }],
}));

export const kitCharts = (people) => h('div.kit-charts', null,
  figure('lineChart', lineChart({
    label: '剩下的點數', x: ROUNDS, xLabel: '回合', yLabel: '點', height: 170, limit: { label: '底線', value: 200 },
    series: people.slice(0, 4).map(({ name, color }, index) => ({ name, color: residentColor(color), values: ROUNDS.map((round) => (index === 2 && round === 3 ? null : 1000 - round * 40 * (index + 1))) })),
  })),
  figure('barChart（stacked）', barChart({
    label: '每回合的決定', x: ROUNDS, xLabel: '回合', yLabel: '位', height: 170, stacked: true,
    series: [{ name: '有行動', color: 'var(--world)', values: [6, 5, 6, 3, null, null] }, { name: '先不動', color: 'var(--waiting)', values: [0, 1, 0, 2, null, null] }],
  })),
  figure('boardChart（bar）', boardChart({
    title: '供貨、想買與買到', type: 'bar', x: [1, 2, 3], x_label: '回合', y_label: '單位',
    series: [{ name: '供貨', values: [4, 4, 4] }, { name: '想買', values: [13, 9, 6] }, { name: '買到', values: [4, 4, 4] }],
  }, { height: 170 })),
  figure('rankBars', rankBars(people.map((resident) => ({ label: person(resident), value: resident.decisions, color: residentColor(resident.color) })), { label: '做過的決定', unit: ' 次' })),
  figure('heatGrid', heatGrid({ label: '發言次數', rows: people.slice(0, 4).map(({ name }) => name), columns: ROUNDS, values: [[0, 2, 1, 4, null, null], [3, 1, 0, 0, null, null], [1, 1, 1, 2, null, null], [0, 0, 5, 1, null, null]], unit: ' 句' })),
  figure('track、sparkline', track(slots, { label: '每回合的決定', full: 6 }), sparkline([3, 5, 4, null, 8, 6, 9], { label: '每回合的發言', color: 'var(--world)' })));
