const STROKE = 0.3;
const FILL = '#2a1c40';

/**
 * A mine is a hollow bar over exactly the lanes and height it occupies, with crosses inside. Notes to hit are solid,
 * so the two stay apart even when the bar is too thin for the crosses.
 */
export function drawMine(ctx: CanvasRenderingContext2D, color: string, x: number, top: number, width: number, height: number,
  pixelScale: number, pixelScaleX: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, top, width, height);
  const edgeY = Math.max(1 / pixelScale, height * 0.12);
  const edgeX = Math.min(edgeY * pixelScale / pixelScaleX, width / 4);
  const innerHeight = height - 2 * edgeY;
  const innerWidth = width - 2 * edgeX;
  if (innerHeight * pixelScale < 1) return;
  ctx.fillStyle = FILL;
  ctx.fillRect(x + edgeX, top + edgeY, innerWidth, innerHeight);
  const glyph = innerHeight * 0.8;
  if (glyph * pixelScale < 3) return;
  const glyphWidth = Math.min(glyph * pixelScale / pixelScaleX, innerWidth);
  const count = Math.max(1, Math.min(16, Math.floor(innerWidth / (glyphWidth * 1.7))));
  const pitch = innerWidth / count;
  const y0 = top + (height - glyph) / 2;
  const y1 = y0 + glyph;
  const stroke = glyphWidth * STROKE;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const a = x + edgeX + (i + 0.5) * pitch - glyphWidth / 2;
    const b = a + glyphWidth - stroke;
    ctx.moveTo(a, y0);
    ctx.lineTo(a + stroke, y0);
    ctx.lineTo(b + stroke, y1);
    ctx.lineTo(b, y1);
    ctx.closePath();
    ctx.moveTo(b, y0);
    ctx.lineTo(b + stroke, y0);
    ctx.lineTo(a + stroke, y1);
    ctx.lineTo(a, y1);
    ctx.closePath();
  }
  ctx.fillStyle = color;
  ctx.fill();
}
