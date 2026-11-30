import type { jsPDF } from 'jspdf';
import { SVGPathData } from 'svg-pathdata';
import type { SingleLineDrawing } from './singleLine';

/** Print the primitives emitted by the single-line renderer as searchable text and PDF paths. */
export function printClientDiagram(pdf: jsPDF, drawing: SingleLineDrawing, field: { x:number; y:number; w:number; h:number }) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none';
  const shadow = host.attachShadow({mode:'closed'});
  const svg = document.importNode(new DOMParser().parseFromString(drawing.svg, 'image/svg+xml').documentElement, true) as unknown as SVGSVGElement;
  shadow.append(svg);
  document.body.append(host);
  pdf.saveGraphicsState();
  try {
    const sections = Array.from(svg.querySelectorAll<SVGGElement>('g[data-section]'), group => ({group, box:group.getBBox()}));
    if (!sections.length) return;
    const left = Math.min(...sections.map(({box}) => box.x));
    const width = Math.max(...sections.map(({box}) => box.x + box.width)) - left;
    const gap = 30;
    const height = sections.reduce((sum,{box}) => sum + box.height, 0) + (sections.length - 1) * gap;
    const scale = Math.min(field.w / (width + 4), field.h / (height + 4), .48);
    const originX = field.x + (field.w - width * scale) / 2 - left * scale;
    let top = field.y + (field.h - height * scale) / 2;
    const rootInverse = svg.getCTM()!.inverse();
    for (const { group, box } of sections) {
      const originY = top - box.y * scale;
      for (const el of group.querySelectorAll<SVGGraphicsElement>('path, rect, circle, text')) {
        const m = rootInverse.multiply(el.getCTM()!);
        const x = (value:number) => originX + (m.a * value + m.e) * scale;
        const y = (value:number) => originY + (m.d * value + m.f) * scale;
        const num = (name:string) => Number(el.getAttribute(name) ?? 0);
        const style = getComputedStyle(el);
        // SVG computed paint is returned as rgb(r, g, b) for our opaque drawing colours.
        const rgb = (paint:string) => (paint.match(/[\d.]+/g) ?? ['0','0','0']).slice(0,3).map(Number) as [number,number,number];
        if (el.localName === 'text') {
          pdf.setFont('NotoSans');
          pdf.setFontSize(parseFloat(style.fontSize) * m.d * scale * 72 / 25.4);
          pdf.setTextColor(...rgb(style.fill));
          const label = el.textContent ?? '';
          const measured = pdf.getTextWidth(label);
          const textWidth = (el as SVGTextElement).getComputedTextLength() * m.a * scale;
          const anchor = style.textAnchor;
          const offset = anchor === 'end' ? textWidth : anchor === 'middle' ? textWidth / 2 : 0;
          const bold = Number(style.fontWeight) >= 600;
          if (bold) { pdf.setDrawColor(...rgb(style.fill)); pdf.setLineWidth(scale * .22); }
          pdf.text(label, x(num('x')) - offset, y(num('y')), {
            horizontalScale: measured > 0 ? textWidth / measured : 1,
            renderingMode:bold ? 'fillThenStroke' : 'fill',
          });
          continue;
        }
        const fill = style.fill !== 'none', stroke = style.stroke !== 'none';
        if (!fill && !stroke) continue;
        if (fill) pdf.setFillColor(...rgb(style.fill));
        if (stroke) {
          pdf.setDrawColor(...rgb(style.stroke));
          pdf.setLineWidth(parseFloat(style.strokeWidth) * scale * Math.sqrt(m.a * m.d));
          pdf.setLineCap(style.strokeLinecap);
          pdf.setLineJoin(style.strokeLinejoin);
          pdf.setLineDashPattern((style.strokeDasharray.match(/[\d.]+/g) ?? []).map(n => Number(n) * scale), 0);
        }
        const paint = fill && stroke ? 'FD' : fill ? 'F' : 'S';
        if (el.localName === 'rect') pdf.rect(x(num('x')), y(num('y')), num('width') * m.a * scale, num('height') * m.d * scale, paint);
        if (el.localName === 'circle') pdf.ellipse(x(num('cx')), y(num('cy')), num('r') * m.a * scale, num('r') * m.d * scale, paint);
        if (el.localName === 'path') {
          const path = new SVGPathData(el.getAttribute('d')!).toAbs().normalizeHVZ(false).normalizeST().qtToC().aToC();
          for (const cmd of path.commands) {
            switch (cmd.type) {
              case SVGPathData.MOVE_TO: pdf.moveTo(x(cmd.x), y(cmd.y)); break;
              case SVGPathData.LINE_TO: pdf.lineTo(x(cmd.x), y(cmd.y)); break;
              case SVGPathData.CURVE_TO: pdf.curveTo(x(cmd.x1),y(cmd.y1),x(cmd.x2),y(cmd.y2),x(cmd.x),y(cmd.y)); break;
              case SVGPathData.CLOSE_PATH: pdf.close(); break;
            }
          }
          if (stroke && fill) pdf.fillStroke(); else if (fill) pdf.fill(); else pdf.stroke();
        }
      }
      top += (box.height + gap) * scale;
    }
  } finally { host.remove(); pdf.restoreGraphicsState(); }
}
