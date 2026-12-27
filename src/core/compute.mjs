// A bounded numeric pipeline. The only input to the runner is its instruction list and the supplied numbers.
import { AeonError } from './errors.mjs';
import { onlyFields, readList, readObject, readText } from './input.mjs';
import { saveWork } from './local-index.mjs';

const MOST_NUMBERS = 256;
const MOST_STEPS = 12;
const MOST_PROGRAM = 512;
const MAX_MS = 100;
const LITERAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const REDUCTIONS = ['count', 'sum', 'mean', 'min', 'max', 'stats'];
const CALCULATE = {
  add: (left, right) => left + right,
  subtract: (left, right) => left - right,
  multiply: (left, right) => left * right,
  divide: (left, right) => left / right,
};
const COMPARE = {
  lt: (left, right) => left < right,
  lte: (left, right) => left <= right,
  eq: (left, right) => left === right,
  gte: (left, right) => left >= right,
  gt: (left, right) => left > right,
};

function invalid(field, zh, en) {
  throw new AeonError('invalid_input', { field, zh, en });
}

const badStep = () => invalid('program', '有無法執行的運算指令。', 'has an unsupported command, argument or command order');

function numberOf(raw) {
  if (!LITERAL.test(raw)) badStep();
  const value = Number(raw);
  if (!Number.isFinite(value)) badStep();
  return value;
}

function readStep(line, last) {
  const [op, first, second, extra] = line.split(' ');
  if (op === 'filter' && extra === undefined && Object.hasOwn(COMPARE, first)) {
    return { op, test: COMPARE[first], number: numberOf(second) };
  }
  if (second !== undefined) return badStep();
  if (Object.hasOwn(CALCULATE, op)) return { op, apply: CALCULATE[op], number: numberOf(first) };
  if (op === 'sort' && ['asc', 'desc'].includes(first)) return { op, direction: first === 'asc' ? 1 : -1 };
  if (op === 'take' && /^\d{1,3}$/.test(first) && Number(first) <= MOST_NUMBERS) return { op, number: Number(first) };
  if (first === undefined && last && REDUCTIONS.includes(op)) return { op };
  return badStep();
}

const ordinaryZero = (value) => (value === 0 ? 0 : value);

function compile(tool) {
  const input = readObject({ tool }, 'tool');
  onlyFields(input, ['action', 'title', 'program', 'data']);
  if (input.action !== 'compute') invalid('action', '必須選擇運算。', 'must be compute');
  const title = readText(input, 'title', { max: 120 });
  if (input.program?.length > MOST_PROGRAM) invalid('program', `最多 ${MOST_PROGRAM} 個字。`, `must have at most ${MOST_PROGRAM} characters`);
  const text = readText(input, 'program', { max: MOST_PROGRAM });
  const lines = text.split(/\r\n?|\n/).map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (!lines.length || lines.length > MOST_STEPS) invalid('program', `只能寫 1 到 ${MOST_STEPS} 行運算指令。`, `must have 1 to ${MOST_STEPS} command lines`);
  const steps = lines.map((line, index) => readStep(line, index === lines.length - 1));
  const data = Array.from(readList(input, 'data', { min: 1, max: MOST_NUMBERS }));
  if (!data.every(Number.isFinite)) invalid('data', '每一筆都必須是有限的數字。', 'must contain only finite numbers');
  return { plan: { action: 'compute', title, program: lines.join('\n'), data: data.map(ordinaryZero) }, steps };
}

export function planCompute(tool) {
  return compile(tool).plan;
}

// Each command sees at most 256 numbers, and no command can add numbers or repeat a command. The clock is a second
// limit on runtimes where it advances during computation. No call in this runner waits or uses an outside resource.
const failure = (summary) => ({ status: 'failed', summary });
const outsideRange = () => failure('運算超出可表示的數字範圍。');
const outOfTime = () => failure('運算已到時間上限。');

function reduce(values, op) {
  const count = values.length;
  if (op === 'count') return { output: count };
  if (!count && ['mean', 'min', 'max'].includes(op)) return failure('沒有數字可以計算。');
  const min = count ? Math.min(...values) : null;
  const max = count ? Math.max(...values) : null;
  if (op === 'min' || op === 'max') return { output: op === 'min' ? min : max };
  const sum = values.reduce((total, value) => total + value, 0);
  if (!Number.isFinite(sum)) return outsideRange();
  const mean = count ? ordinaryZero(sum / count) : null;
  if (op === 'stats') return { output: { count, sum, mean, min, max } };
  return { output: op === 'mean' ? mean : sum };
}

function apply(values, { op, apply, test, number, direction }) {
  if (op === 'take') return { output: values.slice(0, number) };
  if (op === 'filter') return { output: values.filter((value) => test(value, number)) };
  if (op === 'sort') return { output: values.toSorted((left, right) => direction * (left - right)) };
  if (REDUCTIONS.includes(op)) return reduce(values, op);
  if (op === 'divide' && number === 0) return failure('除數不能是零。');
  const output = values.map((value) => ordinaryZero(apply(value, number)));
  return output.every(Number.isFinite) ? { output } : outsideRange();
}

function execute(data, steps) {
  const deadline = performance.now() + MAX_MS;
  let result = { output: data };
  for (const step of steps) {
    result = apply(result.output, step);
    if (result.status === 'failed') return result;
    if (performance.now() >= deadline) return outOfTime();
  }
  return result;
}

export async function saveCompute(tx, life, row) {
  const { plan, steps } = compile(row.decision.tool);
  const result = execute(plan.data, steps);
  if (result.status === 'failed') return result;
  const { output } = result;
  const { title, program, data } = plan;
  const summary = `已用 ${data.length} 筆數字完成 ${steps.length} 行運算。`;
  const { id } = await saveWork(tx, life, row, { title, text: summary, computation: { program, data, output } });
  return { status: 'ok', summary, output, work_id: id };
}
