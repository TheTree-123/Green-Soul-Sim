import React, { useEffect, useRef } from 'react';
import { resolveTheme } from '../data/themes';
import { dirIndexToRadians, inputManager } from '../engine/inputManager';
import { DirectionIndex, GameSettings } from '../types/game';
import { getCustomSpriteSnapshot } from '../utils/customAssets';
import {
  clipBattleBox,
  drawArrowProjectile,
  drawBattleBoxBackground,
  drawBattleBoxBorder,
  drawShellProjectileShape,
  drawSoulShape,
} from './canvasShapes';

interface ArenaPreviewProps {
  settings: GameSettings;
}

export const ArenaPreview: React.FC<ArenaPreviewProps> = ({ settings }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const theme = resolveTheme(settings);
  const angle0Ref = useRef(dirIndexToRadians(0));
  const angle1Ref = useRef(dirIndexToRadians(2));

  useEffect(() => {
    inputManager.attach();
    let raf = 0;

    const render = (now: number) => {
      const input = inputManager.poll(settings.directionMode, settings.gamepadDeadzone);
      if (settings.shieldMode === 'single') {
        if (input.combinedAngleRad !== null) angle0Ref.current = input.combinedAngleRad;
      } else {
        if (input.leftAngleRad !== null) angle0Ref.current = input.leftAngleRad;
        if (input.rightAngleRad !== null) angle1Ref.current = input.rightAngleRad;
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const isVs = settings.shieldMode === 'dual';
        const width = isVs ? 336 : 280;
        const height = isVs ? 190 : 280;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
          canvas.width = width * dpr;
          canvas.height = height * dpr;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);

          ctx.fillStyle = theme.canvasBg;
          ctx.fillRect(0, 0, width, height);

          const filter = settings.projectileFilter ?? 'mixed';
          const showNormals =
            filter === 'only-normal' || (filter === 'mixed' && settings.allowNormalNotes);
          const showReverse =
            filter === 'only-reverses' || (filter === 'mixed' && settings.allowReverseArrows);
          const showShells =
            filter === 'only-shells' || (filter === 'mixed' && settings.allowShells);
          const sprites = getCustomSpriteSnapshot();

          const drawMiniBox = (
            cx: number,
            cy: number,
            boxSize: number,
            shieldAngle: number,
            shieldColor: string,
            arrowColor: string,
            label?: string
          ) => {
            ctx.save();
            const tSec = now / 1000;
            const beatSec = 0.5;
            const beatPhase = (tSec / beatSec) % 1;
            const beatPulse = settings.beatPulseEnabled
              ? Math.pow(Math.max(0, 1 - beatPhase * 2.8), 2.2)
              : 0;
            const pulseIntensity = settings.beatPulseIntensity ?? 1;

            if (settings.beatPulseEnabled && beatPulse > 0.002) {
              const boxScale = 1 + beatPulse * 0.025 * pulseIntensity;
              ctx.translate(cx, cy);
              ctx.scale(boxScale, boxScale);
              ctx.translate(-cx, -cy);
            }

            if (settings.modRotatingArena) {
              const rotSpeed = settings.rotationSpeed ?? 1.15;
              const rotDeg = settings.rotationDegrees ?? 28;
              const rot =
                settings.rotationMode === 'spin'
                  ? tSec * rotSpeed
                  : Math.sin(tSec * rotSpeed) * ((rotDeg * Math.PI) / 180);
              ctx.translate(cx, cy);
              ctx.rotate(rot);
              ctx.translate(-cx, -cy);
            }

            const padX = cx - boxSize / 2;
            const padY = cy - boxSize / 2;
            drawBattleBoxBackground(ctx, padX, padY, boxSize, settings.boxStyle, theme.arenaBg);

            const bgVis = settings.bgVisualizer ?? 'rings';
            if (bgVis !== 'off') {
              ctx.save();
              clipBattleBox(ctx, padX, padY, boxSize, settings.boxStyle);
              const vizCol = isVs ? shieldColor : theme.uiAccent;
              if (bgVis === 'rings') {
                for (let rIdx = 0; rIdx < 2; rIdx++) {
                  const pPhase = (beatPhase + rIdx * 0.5) % 1;
                  const ringR = boxSize * 0.12 + pPhase * (boxSize * 0.45);
                  ctx.strokeStyle = vizCol;
                  ctx.globalAlpha = (1 - pPhase) * (0.16 + beatPulse * 0.18 * pulseIntensity);
                  ctx.lineWidth = 1.5;
                  ctx.beginPath();
                  ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
                  ctx.stroke();
                }
              } else if (bgVis === 'bars') {
                const barCount = 24;
                const innerR = isVs ? 34 : 48;
                const maxLen = boxSize * 0.16;
                ctx.strokeStyle = vizCol;
                ctx.lineCap = 'round';
                ctx.lineWidth = 2;
                for (let b = 0; b < barCount; b++) {
                  const ang = (b / barCount) * Math.PI * 2 + tSec * 0.25;
                  const wave =
                    0.35 +
                    0.4 * Math.abs(Math.sin(tSec * 4.5 + b * 0.72)) +
                    beatPulse * 0.5 * pulseIntensity;
                  const len = Math.min(maxLen, maxLen * wave);
                  ctx.globalAlpha = 0.16 + beatPulse * 0.2 * pulseIntensity;
                  ctx.beginPath();
                  ctx.moveTo(cx + Math.cos(ang) * innerR, cy + Math.sin(ang) * innerR);
                  ctx.lineTo(
                    cx + Math.cos(ang) * (innerR + len),
                    cy + Math.sin(ang) * (innerR + len)
                  );
                  ctx.stroke();
                }
              } else if (bgVis === 'starfield') {
                ctx.fillStyle = vizCol;
                for (let s = 0; s < 18; s++) {
                  const baseAng = s * 2.39996 + tSec * (s % 2 === 0 ? 0.05 : -0.04);
                  const prog = (tSec * (0.18 + (s % 4) * 0.05) + s * 0.17) % 1;
                  const dist = 14 + prog * (boxSize * 0.48);
                  ctx.globalAlpha = (1 - Math.abs(prog - 0.5) * 1.6) * (0.3 + beatPulse * 0.25);
                  ctx.beginPath();
                  ctx.arc(
                    cx + Math.cos(baseAng) * dist,
                    cy + Math.sin(baseAng) * dist,
                    1 + prog * 1.5,
                    0,
                    Math.PI * 2
                  );
                  ctx.fill();
                }
              }
              ctx.restore();
            }

            if (settings.showGuideLines) {
              ctx.strokeStyle = theme.gridLine;
              ctx.lineWidth = 1;
              const dirs =
                settings.directionMode === '2-way'
                  ? [2, 6]
                  : settings.directionMode === '4-way'
                  ? [0, 2, 4, 6]
                  : [0, 1, 2, 3, 4, 5, 6, 7];
              for (const d of dirs) {
                const a = dirIndexToRadians(d as DirectionIndex);
                ctx.beginPath();
                ctx.moveTo(cx + Math.cos(a) * 14, cy + Math.sin(a) * 14);
                ctx.lineTo(
                  cx + Math.cos(a) * (boxSize / 2 - 4),
                  cy + Math.sin(a) * (boxSize / 2 - 4)
                );
                ctx.stroke();
              }
            }

            ctx.save();
            if (settings.beatPulseEnabled && beatPulse > 0.02) {
              ctx.shadowColor = theme.arenaBorder;
              ctx.shadowBlur = beatPulse * 10 * pulseIntensity;
            }
            drawBattleBoxBorder(
              ctx,
              padX,
              padY,
              boxSize,
              settings.boxStyle,
              theme.arenaBorder,
              2.2 + beatPulse * 0.9 * pulseIntensity
            );
            ctx.restore();

            ctx.save();
            clipBattleBox(ctx, padX, padY, boxSize, settings.boxStyle);

            const scale = isVs ? 0.56 : 0.7;
            const maxR = boxSize * 0.45;
            const shieldR = isVs ? 26 : 38;

            if (showNormals) {
              const pulse = ((now / 1000) % 1.4) / 1.4;
              const spearR = maxR - pulse * (maxR - shieldR);
              const spearAngle = dirIndexToRadians(settings.directionMode === '2-way' ? 6 : 0);
              const sx = cx + Math.cos(spearAngle) * spearR;
              const sy = cy + Math.sin(spearAngle) * spearR;
              if (settings.projectileTrails) {
                ctx.save();
                ctx.strokeStyle = arrowColor;
                ctx.globalAlpha = 0.25;
                ctx.lineWidth = 3.5 * scale;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(sx, sy);
                ctx.lineTo(
                  sx + Math.cos(spearAngle) * 14,
                  sy + Math.sin(spearAngle) * 14
                );
                ctx.stroke();
                ctx.restore();
              }
              drawArrowProjectile(
                ctx,
                sx,
                sy,
                spearAngle + Math.PI,
                settings.arrowStyle,
                arrowColor,
                spearR < shieldR + (isVs ? 22 : 38),
                scale,
                false,
                theme.alertColor,
                sprites.arrowNormal,
                sprites.arrowRotationDeg,
                sprites.arrowHighlight
              );
            }

            if (showReverse) {
              const revPhase = ((now / 1000 + 0.7) % 1.4) / 1.4;
              const revTargetAngle = dirIndexToRadians(settings.directionMode === '2-way' ? 2 : 4);

              if (settings.reverseBehavior === 'back-shield') {
                const exitR = -maxR + revPhase * (maxR + shieldR);
                const posAngle = exitR < 0 ? revTargetAngle + Math.PI : revTargetAngle;
                const r = Math.abs(exitR);
                const rx = cx + Math.cos(posAngle) * r;
                const ry = cy + Math.sin(posAngle) * r;
                const bx = cx + Math.cos(revTargetAngle) * shieldR;
                const by = cy + Math.sin(revTargetAngle) * shieldR;

                ctx.save();
                ctx.strokeStyle = theme.arrowReverse;
                ctx.globalAlpha = 0.4;
                ctx.setLineDash([3, 3]);
                ctx.lineWidth = 1.6;
                ctx.beginPath();
                ctx.moveTo(rx, ry);
                ctx.lineTo(bx, by);
                ctx.stroke();
                ctx.restore();

                drawArrowProjectile(
                  ctx,
                  rx,
                  ry,
                  revTargetAngle,
                  settings.arrowStyle,
                  theme.arrowReverse,
                  filter === 'only-reverses' && exitR > 0,
                  scale,
                  false,
                  theme.alertColor,
                  sprites.arrowReverse ?? sprites.arrowNormal,
                  sprites.arrowRotationDeg,
                  sprites.arrowHighlight
                );
              } else {
                const revR = maxR - revPhase * (maxR - shieldR);
                drawArrowProjectile(
                  ctx,
                  cx + Math.cos(revTargetAngle) * revR,
                  cy + Math.sin(revTargetAngle) * revR,
                  revTargetAngle + Math.PI,
                  settings.arrowStyle,
                  theme.arrowReverse,
                  filter === 'only-reverses' && revR < shieldR + 28,
                  scale,
                  false,
                  theme.alertColor,
                  sprites.arrowReverse ?? sprites.arrowNormal,
                  sprites.arrowRotationDeg,
                  sprites.arrowHighlight
                );
              }
            }

            if (showShells) {
              const shellPhase = ((now / 1000 + 0.35) % 1.8) / 1.8;
              const startAng = dirIndexToRadians(settings.directionMode === '2-way' ? 2 : 6);
              const landAng = dirIndexToRadians(settings.directionMode === '2-way' ? 6 : 2);
              let angDiff = ((landAng - startAng + Math.PI) % (Math.PI * 2)) - Math.PI;
              if (angDiff < -Math.PI) angDiff += Math.PI * 2;
              const bouncePeak = isVs ? 42 : 68;

              let shx = cx;
              let shy = cy;
              let shPointAng = startAng + Math.PI;

              if (shellPhase < 0.45) {
                const t = shellPhase / 0.45;
                const r = maxR - t * (maxR - shieldR);
                shx = cx + Math.cos(startAng) * r;
                shy = cy + Math.sin(startAng) * r;
                shPointAng = startAng + Math.PI;
              } else {
                const evalPreviewArc = (u: number) => {
                  const r = shieldR + Math.sin(u * Math.PI) * bouncePeak;
                  const eased = u * u * (3 - 2 * u);
                  const a = startAng + angDiff * eased;
                  return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
                };
                const u = Math.min(1, (shellPhase - 0.45) / 0.55);
                const pt = evalPreviewArc(u);
                const ahead = evalPreviewArc(Math.min(1, u + 0.04));
                shx = pt.x;
                shy = pt.y;
                shPointAng =
                  u >= 0.96 ? landAng + Math.PI : Math.atan2(ahead.y - pt.y, ahead.x - pt.x);

                ctx.save();
                ctx.strokeStyle = theme.arrowShell;
                ctx.globalAlpha = 0.38;
                ctx.setLineDash([3, 3]);
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(shx, shy);
                for (let s = 1; s <= 8; s++) {
                  const pStep = evalPreviewArc(u + ((1 - u) * s) / 8);
                  ctx.lineTo(pStep.x, pStep.y);
                }
                ctx.stroke();
                ctx.setLineDash([]);

                ctx.fillStyle = theme.arrowShell;
                ctx.globalAlpha = 0.72;
                ctx.beginPath();
                ctx.arc(cx + Math.cos(landAng) * shieldR, cy + Math.sin(landAng) * shieldR, 3, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
              }

              drawShellProjectileShape(
                ctx,
                shx,
                shy,
                shPointAng,
                theme.arrowShell,
                filter === 'only-shells' && (shellPhase > 0.34 && shellPhase < 0.46 || shellPhase > 0.85),
                scale,
                theme.alertColor,
                sprites.arrowShell,
                sprites.arrowRotationDeg
              );
            }

            ctx.restore();

            const halfArc =
              settings.directionMode === '2-way'
                ? settings.shieldWidth === 'precision'
                  ? 0.84
                  : settings.shieldWidth === 'wide'
                  ? 1.32
                  : 1.08
                : settings.directionMode === '8-way'
                ? settings.shieldWidth === 'precision'
                  ? 0.38
                  : settings.shieldWidth === 'wide'
                  ? 0.58
                  : 0.48
                : settings.shieldWidth === 'precision'
                ? 0.56
                : settings.shieldWidth === 'wide'
                ? 0.84
                : 0.7;

            ctx.save();
            ctx.strokeStyle = shieldColor;
            ctx.lineWidth = isVs ? 3.5 : 4.5;
            ctx.lineCap = 'round';
            ctx.shadowColor = shieldColor;
            ctx.shadowBlur = 7 * (settings.shieldGlowIntensity ?? 1);
            ctx.beginPath();
            ctx.arc(cx, cy, shieldR, shieldAngle - halfArc, shieldAngle + halfArc);
            ctx.stroke();
            ctx.restore();

            if (settings.comboAuraEnabled) {
              const auraR = (isVs ? 13 : 17) + beatPulse * 2.5 * pulseIntensity;
              ctx.save();
              ctx.translate(cx, cy);
              ctx.rotate(tSec * 1.8);
              ctx.strokeStyle = isVs ? shieldColor : theme.soulGlow;
              ctx.globalAlpha = 0.45;
              ctx.lineWidth = 1.3;
              ctx.beginPath();
              for (let k = 0; k < 4; k++) {
                const a = (k * Math.PI) / 2;
                if (k === 0) ctx.moveTo(Math.cos(a) * auraR, Math.sin(a) * auraR);
                else ctx.lineTo(Math.cos(a) * auraR, Math.sin(a) * auraR);
              }
              ctx.closePath();
              ctx.stroke();
              ctx.restore();
            }

            drawSoulShape(
              ctx,
              cx,
              cy,
              (isVs ? 7.5 : 10) * (settings.beatPulseEnabled ? 1 + beatPulse * 0.14 * pulseIntensity : 1),
              settings.soulShape,
              theme.soulColor,
              theme.soulGlow,
              sprites.soul
            );

            ctx.restore();

            if (label) {
              ctx.fillStyle = shieldColor;
              ctx.font = '700 11px "JetBrains Mono", monospace';
              ctx.textAlign = 'center';
              ctx.fillText(label, cx, cy + boxSize / 2 + 16);
            }
          };

          if (isVs) {
            const boxS = settings.modShrinkBox ? 116 : 138;
            drawMiniBox(86, 86, boxS, angle0Ref.current, theme.shieldPrimary, theme.arrowPrimary, 'P1');
            ctx.fillStyle = 'rgba(255,255,255,0.45)';
            ctx.font = '700 11px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('VS', width / 2, 90);
            drawMiniBox(250, 86, boxS, angle1Ref.current, theme.shieldSecondary, theme.arrowSecondary, 'P2');
          } else {
            const boxS = settings.modShrinkBox ? 212 : 248;
            drawMiniBox(140, 140, boxS, angle0Ref.current, theme.shieldPrimary, theme.arrowPrimary);
          }

          ctx.restore();
        }
      }
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [settings, theme]);

  return (
    <div className="flex flex-col items-center gap-2">
      <canvas
        ref={canvasRef}
        className={`rounded-xl border border-white/10 ${
          settings.shieldMode === 'dual' ? 'w-[336px] h-[190px]' : 'w-[240px] h-[240px]'
        }`}
      />
      <span className="text-xs text-zinc-400 text-center">
        {settings.shieldMode === 'dual'
          ? 'VS Dual Arena preview — P1 (Left) vs P2 (Right)'
          : 'Interactive preview — test your theme, shapes & mode'}
      </span>
    </div>
  );
};
