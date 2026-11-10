import { Resvg } from '@resvg/resvg-js';
import { SHEET } from '../../src/model';

export const DPI = { min: 30, max: 300, preview: 72 } as const;

/** Draw the exported SVG as a PNG at the given resolution (an A3 sheet is 4961 px wide at 300 dpi). */
export function renderPng(svg: string, dpi: number): Buffer {
  const width = Math.round((SHEET.w / 25.4) * dpi);
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: true } });
  return resvg.render().asPng();
}
