import { cp, writeFile, readFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';

await cp('static', 'dist', { recursive: true });
const svg = await readFile('static/wing.svg');
for (const size of [16, 32, 48, 128]) {
  const icon = new Resvg(svg, { fitTo: { mode: 'width', value: size } });
  await writeFile(`dist/${size}.png`, icon.render().asPng());
}
