import { ArrowStyle, BoxStyle, SoulShape } from '../types/game';

export const RED_ALERT_COLOR = '#FF3B3B';
export const RED_ALERT_RIM = '#FECACA';
export const RED_ALERT_GLOW = 'rgba(255, 59, 59, 0.85)';

function traceBoxPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  style: BoxStyle
) {
  ctx.beginPath();
  if (style === 'rounded') {
    const r = Math.max(10, Math.min(36, size * 0.065));
    ctx.roundRect(x, y, size, size, r);
  } else if (style === 'octagonal') {
    const c = Math.max(16, Math.min(54, size * 0.085));
    ctx.moveTo(x + c, y);
    ctx.lineTo(x + size - c, y);
    ctx.lineTo(x + size, y + c);
    ctx.lineTo(x + size, y + size - c);
    ctx.lineTo(x + size - c, y + size);
    ctx.lineTo(x + c, y + size);
    ctx.lineTo(x, y + size - c);
    ctx.lineTo(x, y + c);
    ctx.closePath();
  } else {
    ctx.rect(x, y, size, size);
  }
}

export function drawBattleBoxBackground(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  style: BoxStyle,
  bgColor: string
) {
  ctx.save();
  traceBoxPath(ctx, x, y, size, style);
  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.restore();
}

export function drawBattleBoxBorder(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  style: BoxStyle,
  borderColor: string,
  lineWidth = 4
) {
  ctx.save();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = lineWidth;
  traceBoxPath(ctx, x, y, size, style);
  ctx.stroke();

  if (style === 'double') {
    const inset = Math.max(5, lineWidth * 1.9);
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(1.5, lineWidth * 0.45);
    ctx.strokeRect(x + inset, y + inset, size - inset * 2, size - inset * 2);
  }
  ctx.restore();
}

export function clipBattleBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  style: BoxStyle
) {
  traceBoxPath(ctx, x + 2, y + 2, size - 4, style);
  ctx.clip();
}

export function drawSoulShape(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  shape: SoulShape,
  color: string,
  glow: string,
  customImage?: HTMLImageElement | null
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = glow;
  ctx.shadowBlur = 18;
  ctx.fillStyle = color;

  if (customImage && customImage.complete && customImage.naturalWidth > 0) {
    const targetMax = size * 2.25;
    const aspect = customImage.naturalWidth / Math.max(1, customImage.naturalHeight);
    const drawW = aspect >= 1 ? targetMax : targetMax * aspect;
    const drawH = aspect >= 1 ? targetMax / aspect : targetMax;
    ctx.drawImage(customImage, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
    return;
  }

  if (shape === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(0, -size * 1.05);
    ctx.lineTo(size * 0.85, 0);
    ctx.lineTo(0, size * 1.05);
    ctx.lineTo(-size * 0.85, 0);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.72);
    ctx.lineTo(size * 0.45, -size * 0.05);
    ctx.lineTo(0, -size * 0.12);
    ctx.lineTo(-size * 0.45, -size * 0.05);
    ctx.closePath();
    ctx.fill();
  } else if (shape === 'star') {
    ctx.beginPath();
    const spikes = 5;
    const outerR = size * 1.08;
    const innerR = size * 0.46;
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = -Math.PI / 2 + (i * Math.PI) / spikes;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.24, 0, Math.PI * 2);
    ctx.fill();
  } else if (shape === 'circle') {
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.86, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = Math.max(1.4, size * 0.12);
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.56, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.beginPath();
    ctx.arc(-size * 0.28, -size * 0.28, size * 0.18, 0, Math.PI * 2);
    ctx.fill();
  } else if (shape === 'shield') {
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.92);
    ctx.lineTo(size * 0.84, -size * 0.54);
    ctx.lineTo(size * 0.72, size * 0.28);
    ctx.quadraticCurveTo(size * 0.42, size * 0.78, 0, size * 1.02);
    ctx.quadraticCurveTo(-size * 0.42, size * 0.78, -size * 0.72, size * 0.28);
    ctx.lineTo(-size * 0.84, -size * 0.54);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.6);
    ctx.lineTo(size * 0.44, -size * 0.34);
    ctx.lineTo(0, size * 0.48);
    ctx.lineTo(-size * 0.44, -size * 0.34);
    ctx.closePath();
    ctx.fill();
  } else if (shape === 'triangle') {
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.98);
    ctx.lineTo(size * 0.92, size * 0.72);
    ctx.lineTo(-size * 0.92, size * 0.72);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.48);
    ctx.lineTo(size * 0.38, size * 0.34);
    ctx.lineTo(-size * 0.38, size * 0.34);
    ctx.closePath();
    ctx.fill();
  } else {
    // Classic Heart
    ctx.beginPath();
    ctx.moveTo(0, size * 0.85);
    ctx.bezierCurveTo(
      -size * 1.15,
      size * 0.15,
      -size * 1.15,
      -size * 0.78,
      -size * 0.48,
      -size * 0.82
    );
    ctx.bezierCurveTo(-size * 0.15, -size * 0.84, 0, -size * 0.45, 0, -size * 0.35);
    ctx.bezierCurveTo(0, -size * 0.45, size * 0.15, -size * 0.84, size * 0.48, -size * 0.82);
    ctx.bezierCurveTo(
      size * 1.15,
      -size * 0.78,
      size * 1.15,
      size * 0.15,
      0,
      size * 0.85
    );
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.arc(-size * 0.38, -size * 0.36, size * 0.16, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawArrowProjectile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  style: ArrowStyle,
  baseColor: string,
  isRedAlert: boolean,
  scale = 1,
  isDualSecondary = false,
  alertColorOverride?: string,
  customImage?: HTMLImageElement | null,
  imageRotationDeg = 0,
  highlightedImage?: HTMLImageElement | null
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  if (scale !== 1) ctx.scale(scale, scale);

  const alertCol = alertColorOverride ?? RED_ALERT_COLOR;
  const activeColor = isRedAlert ? alertCol : baseColor;
  if (isRedAlert) {
    ctx.shadowColor = alertCol;
    ctx.shadowBlur = 16;
  }

  const hasHighlightImg = Boolean(
    isRedAlert &&
      highlightedImage &&
      highlightedImage.complete &&
      highlightedImage.naturalWidth > 0
  );
  const activeImg = hasHighlightImg ? highlightedImage : customImage;

  if (activeImg && activeImg.complete && activeImg.naturalWidth > 0) {
    if (imageRotationDeg) {
      ctx.rotate((imageRotationDeg * Math.PI) / 180);
    }
    const targetMax = 32;
    const aspect = activeImg.naturalWidth / Math.max(1, activeImg.naturalHeight);
    const drawW = aspect >= 1 ? targetMax : targetMax * aspect;
    const drawH = aspect >= 1 ? targetMax / aspect : targetMax;
    if (isRedAlert && !hasHighlightImg) {
      ctx.save();
      ctx.strokeStyle = alertCol;
      ctx.lineWidth = 2.2;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(drawW, drawH) * 0.56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.drawImage(activeImg, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
    return;
  }

  ctx.fillStyle = activeColor;
  ctx.strokeStyle = isRedAlert ? RED_ALERT_RIM : activeColor;
  ctx.lineWidth = isRedAlert ? 2.4 : 2;

  if (isDualSecondary && style === 'spear') {
    ctx.beginPath();
    ctx.moveTo(15, 0);
    ctx.lineTo(0, -10);
    ctx.lineTo(-14, 0);
    ctx.lineTo(0, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.fillStyle = '#090B10';
    ctx.beginPath();
    ctx.arc(-1, 0, 3, 0, Math.PI * 2);
    ctx.fill();
  } else if (style === 'chevron') {
    ctx.beginPath();
    ctx.moveTo(15, 0);
    ctx.lineTo(-10, -10.5);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-10, 10.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (style === 'bolt') {
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(2, -9);
    ctx.lineTo(4, -3);
    ctx.lineTo(-14, -6);
    ctx.lineTo(-8, 0);
    ctx.lineTo(-14, 6);
    ctx.lineTo(4, 3);
    ctx.lineTo(2, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (style === 'orb') {
    ctx.beginPath();
    ctx.moveTo(13, 0);
    ctx.quadraticCurveTo(6, -9, -4, -7);
    ctx.lineTo(-15, 0);
    ctx.lineTo(-4, 7);
    ctx.quadraticCurveTo(6, 9, 13, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.fillStyle = isRedAlert ? '#FFF1F2' : '#FFFFFF';
    ctx.beginPath();
    ctx.arc(3, 0, 3, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Classic Spear
    ctx.beginPath();
    ctx.moveTo(15, 0);
    ctx.lineTo(-4, -9);
    ctx.lineTo(-1, -3);
    ctx.lineTo(-15, -3);
    ctx.lineTo(-15, 3);
    ctx.lineTo(-1, 3);
    ctx.lineTo(-4, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

export function drawShellProjectileShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  baseColor: string,
  isRedAlert: boolean,
  scale = 1,
  alertColorOverride?: string,
  customImage?: HTMLImageElement | null,
  imageRotationDeg = 0
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  if (scale !== 1) ctx.scale(scale, scale);

  const alertCol = alertColorOverride ?? RED_ALERT_COLOR;
  const activeColor = isRedAlert ? alertCol : baseColor;
  if (isRedAlert) {
    ctx.shadowColor = alertCol;
    ctx.shadowBlur = 16;
  }

  if (customImage && customImage.complete && customImage.naturalWidth > 0) {
    if (imageRotationDeg) {
      ctx.rotate((imageRotationDeg * Math.PI) / 180);
    }
    const targetMax = 32;
    const aspect = customImage.naturalWidth / Math.max(1, customImage.naturalHeight);
    const drawW = aspect >= 1 ? targetMax : targetMax * aspect;
    const drawH = aspect >= 1 ? targetMax / aspect : targetMax;
    if (isRedAlert) {
      ctx.save();
      ctx.strokeStyle = alertCol;
      ctx.lineWidth = 2.2;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(drawW, drawH) * 0.56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.drawImage(customImage, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
    return;
  }

  // Armored dome shell carapace (sleek curved shell, non-spiky)
  ctx.fillStyle = activeColor;
  ctx.strokeStyle = isRedAlert ? RED_ALERT_RIM : '#FFFFFF';
  ctx.lineWidth = isRedAlert ? 2.4 : 1.8;

  // Outer domed shell silhouette oriented forward (+x)
  ctx.beginPath();
  ctx.moveTo(15, 0);
  ctx.bezierCurveTo(13, -10.5, -1, -12.5, -11, -8.5);
  ctx.quadraticCurveTo(-15.5, -4, -15.5, 0);
  ctx.quadraticCurveTo(-15.5, 4, -11, 8.5);
  ctx.bezierCurveTo(-1, 12.5, 13, 10.5, 15, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Armored ventral trim & dorsal carapace ridges
  ctx.shadowBlur = 0;
  ctx.strokeStyle = isRedAlert ? 'rgba(255, 241, 242, 0.85)' : 'rgba(9, 11, 16, 0.72)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(-1, 0, 8.2, -1.05, 1.05);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-7, -7.2);
  ctx.quadraticCurveTo(-2, -1.5, -2, 0);
  ctx.quadraticCurveTo(-2, 1.5, -7, 7.2);
  ctx.stroke();

  // Bright nose crest highlight so direction is unmistakable
  ctx.fillStyle = isRedAlert ? '#FFF1F2' : '#FFFFFF';
  ctx.beginPath();
  ctx.ellipse(6.5, 0, 4.2, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}


