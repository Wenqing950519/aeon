const cues = [
  { text: '3,500 點', icon: 'coin' },
  { text: '兩個航班', icon: 'ticket' },
  { text: '＋300 手續費', icon: 'coin' },
  { text: '3,100 點', icon: 'coin' },
  { text: '下單成功', icon: 'check' },
  { text: '機票 × 1', icon: 'ticket' },
  { text: '剩 400 點', icon: 'coin' },
  { text: '省下 100 點', icon: 'check' },
];

export function demoCue({ demoStep, compact }, pose) {
  if (compact || !pose || pose.walking || !Number.isInteger(demoStep)) return null;
  return cues[demoStep] ?? null;
}
