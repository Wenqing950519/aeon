const assets = {
  'latest.json': './islands/latest.json',
  'world.bin': './islands/art/world.bin',
  'islands.webp': './islands/art/islands.webp',
};

export function asset(name) {
  if (!Object.hasOwn(assets, name)) throw new Error(`Unknown island asset: ${name}`);
  return assets[name];
}
