import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Play, Shield, Zap } from 'lucide-react';
import { midiAudio } from '../audio/midiSynth';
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

interface TutorialViewProps {
  settings: GameSettings;
  practiceActive: boolean;
  onTogglePractice: (active: boolean) => void;
  onGoToSongs: () => void;
}

export const TutorialView: React.FC<TutorialViewProps> = ({
  settings,
  onGoToSongs,
}) => {
  const theme = resolveTheme(settings);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [practiceCallout, setPracticeCallout] = useState<string>(
    'Snap your shield with WASD, Arrow Keys, or Stick to block spears!'
  );
  const [blocksCount, setBlocksCount] = useState(0);
  const [reversesCount, setReversesCount] = useState(0);

  const shieldAngleRef = useRef(dirIndexToRadians(settings.directionMode === '2-way' ? 6 : 0));

  useEffect(() => {
    inputManager.attach();
    let rafId = 0;

    let spearDir: DirectionIndex = settings.directionMode === '2-way' ? 6 : 0;
    let spearRadius = 155;
    let spearHit = false;
    let projKind: 'normal' | 'reverse' | 'shell' = 'normal';
    let shellHasBounced = false;
    let shellFromDir: DirectionIndex = spearDir;
    let shellNextDir: DirectionIndex = settings.directionMode === '2-way' ? 2 : 2;
    let shellBounceProgress = 0;
    let spawnCount = 0;

    let feedbackLife = 0;
    let feedbackText = '';
    let feedbackColor = theme.perfectColor;

    const pickNextSpear = (
      prevDir: DirectionIndex
    ): { dir: DirectionIndex; kind: 'normal' | 'reverse' | 'shell'; nextDir: DirectionIndex } => {
      spawnCount += 1;
      const mod = spawnCount % 4;
      const kind: 'normal' | 'reverse' | 'shell' =
        mod === 2 ? 'reverse' : mod === 3 ? 'shell' : 'normal';
      let nextDir: DirectionIndex;
      if (settings.directionMode === '2-way') {
        nextDir = prevDir === 6 ? 2 : 6;
      } else if (settings.directionMode === '4-way') {
        const list: DirectionIndex[] = [0, 2, 4, 6];
        nextDir = list[(list.indexOf(prevDir) + 1) % list.length];
      } else {
        nextDir = ((prevDir + 1) % 8) as DirectionIndex;
      }
      const bounceLanding =
        settings.directionMode === '2-way'
          ? ((nextDir + 4) % 8 as DirectionIndex)
          : settings.directionMode === '4-way'
          ? ((nextDir + 2) % 8 as DirectionIndex)
          : ((nextDir + 2) % 8 as DirectionIndex);
      return { dir: nextDir, kind, nextDir: bounceLanding };
    };

    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const input = inputManager.poll(settings.directionMode, settings.gamepadDeadzone);
      if (input.combinedAngleRad !== null) {
        shieldAngleRef.current = input.combinedAngleRad;
      }

      const shieldR = 46;
      const halfArc =
        settings.directionMode === '2-way'
          ? 1.05
          : settings.directionMode === '8-way'
          ? 0.52
          : 0.7;

      const targetAngle = dirIndexToRadians(spearDir);
      const isReverse = projKind === 'reverse';
      const isShell = projKind === 'shell';
      const isBackShield = isReverse && settings.reverseBehavior === 'back-shield';

      const applyNextSpawn = (next: {
        dir: DirectionIndex;
        kind: 'normal' | 'reverse' | 'shell';
        nextDir: DirectionIndex;
      }) => {
        spearDir = next.dir;
        projKind = next.kind;
        shellHasBounced = false;
        shellFromDir = next.dir;
        shellNextDir = next.nextDir;
        shellBounceProgress = 0;
        spearRadius = next.kind === 'reverse' && settings.reverseBehavior === 'back-shield' ? 0 : 145;
        spearHit = false;
      };

      const calloutForKind = (kind: 'normal' | 'reverse' | 'shell') => {
        if (kind === 'shell') return 'Shell incoming! Block it, then watch where it bounces!';
        if (kind === 'reverse') {
          return settings.reverseBehavior === 'back-shield'
            ? 'Yellow Reverse! Face the exit side to block it from the back!'
            : 'Yellow Reverse! Watch the dashed 180° flip arc!';
        }
        return 'Blocked! Snap directly into incoming spears.';
      };

      if (isShell && shellHasBounced) {
        shellBounceProgress += dt * 1.85;
        const t = shellBounceProgress;
        const r = t <= 1 ? shieldR + Math.sin(Math.max(0, t) * Math.PI) * 74 : shieldR - (t - 1) * 120;
        if (!spearHit && t >= 0.55 && r <= shieldR + 10 && r >= 16) {
          let diff = ((shieldAngleRef.current - targetAngle + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          if (Math.abs(diff) <= halfArc) {
            spearHit = true;
            feedbackText = 'SHELL DEFLECTED!';
            feedbackColor = theme.arrowShell;
            feedbackLife = 0.55;
            midiAudio.playShieldBlock(true, settings.hitSoundStyle);
            setBlocksCount((c) => c + 1);
            const next = pickNextSpear(spearDir);
            applyNextSpawn(next);
            setPracticeCallout(calloutForKind(next.kind));
          }
        }
        if (t > 1 && r < 14) {
          applyNextSpawn(pickNextSpear(spearDir));
          feedbackText = 'MISSED REBOUND';
          feedbackColor = theme.missColor;
          feedbackLife = 0.5;
        }
      } else if (isBackShield) {
        // Travels through soul from opposite side and hits back of shield
        spearRadius += 108 * dt;
        const exitR = 145 - spearRadius;
        const currentFromCenter = -exitR;
        if (!spearHit && currentFromCenter >= 20 && currentFromCenter <= shieldR + 12) {
          let diff = ((shieldAngleRef.current - targetAngle + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          if (Math.abs(diff) <= halfArc) {
            spearHit = true;
            feedbackText = 'BACK BLOCK!';
            feedbackColor = theme.arrowReverse;
            feedbackLife = 0.55;
            midiAudio.playShieldBlock(true, settings.hitSoundStyle);
            setBlocksCount((c) => c + 1);
            setReversesCount((c) => c + 1);
            const next = pickNextSpear(spearDir);
            applyNextSpawn(next);
            setPracticeCallout(calloutForKind(next.kind));
          }
        }
        if (currentFromCenter > shieldR + 14) {
          applyNextSpawn(pickNextSpear(spearDir));
          feedbackText = 'MISSED';
          feedbackColor = theme.missColor;
          feedbackLife = 0.5;
        }
      } else {
        spearRadius -= (isShell ? 102 : 96) * dt;
        if (!spearHit && spearRadius <= shieldR + 7 && spearRadius >= 18) {
          let diff = ((shieldAngleRef.current - targetAngle + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          if (Math.abs(diff) <= halfArc) {
            if (isShell && !shellHasBounced) {
              shellHasBounced = true;
              shellBounceProgress = 0;
              shellFromDir = spearDir;
              spearDir = shellNextDir;
              feedbackText = 'BOUNCE! BLOCK AGAIN!';
              feedbackColor = theme.arrowShell;
              feedbackLife = 0.55;
              midiAudio.playShellBounce(1, settings.hitSoundStyle);
              midiAudio.playShieldBlock(true, settings.hitSoundStyle);
              setBlocksCount((c) => c + 1);
              setPracticeCallout('It bounced off your shield! Block its landing spot!');
            } else {
              spearHit = true;
              feedbackText = isReverse ? 'REVERSED!' : 'BLOCKED!';
              feedbackColor = isReverse ? theme.arrowReverse : theme.perfectColor;
              feedbackLife = 0.55;
              midiAudio.playShieldBlock(true, settings.hitSoundStyle);
              setBlocksCount((c) => c + 1);
              if (isReverse) setReversesCount((c) => c + 1);
              const next = pickNextSpear(spearDir);
              applyNextSpawn(next);
              setPracticeCallout(calloutForKind(next.kind));
            }
          }
        }
        if (spearRadius < 14) {
          applyNextSpawn(pickNextSpear(spearDir));
          feedbackText = 'MISSED';
          feedbackColor = theme.missColor;
          feedbackLife = 0.5;
        }
      }

      if (feedbackLife > 0) feedbackLife = Math.max(0, feedbackLife - dt);

      const canvas = canvasRef.current;
      if (canvas) {
        const size = 320;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== size * dpr) {
          canvas.width = size * dpr;
          canvas.height = size * dpr;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const sprites = getCustomSpriteSnapshot();
          ctx.save();
          ctx.scale(dpr, dpr);
          const cx = size / 2;
          const cy = size / 2;

          ctx.fillStyle = theme.canvasBg;
          ctx.fillRect(0, 0, size, size);

          const pad = 16;
          const boxSize = size - pad * 2;
          drawBattleBoxBackground(ctx, pad, pad, boxSize, settings.boxStyle, theme.arenaBg);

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
            ctx.moveTo(cx + Math.cos(a) * 18, cy + Math.sin(a) * 18);
            ctx.lineTo(cx + Math.cos(a) * (cx - pad - 6), cy + Math.sin(a) * (cx - pad - 6));
            ctx.stroke();
          }

          ctx.strokeStyle = 'rgba(255,255,255,0.08)';
          ctx.beginPath();
          ctx.arc(cx, cy, shieldR, 0, Math.PI * 2);
          ctx.stroke();

          drawBattleBoxBorder(ctx, pad, pad, boxSize, settings.boxStyle, theme.arenaBorder, 2.5);

          ctx.save();
          clipBattleBox(ctx, pad, pad, boxSize, settings.boxStyle);

          if (isShell) {
            let sx = cx;
            let sy = cy;
            let shPointAng = targetAngle + Math.PI;

            if (!shellHasBounced) {
              sx = cx + Math.cos(targetAngle) * spearRadius;
              sy = cy + Math.sin(targetAngle) * spearRadius;
              shPointAng = targetAngle + Math.PI;
            } else {
              const fromAng = dirIndexToRadians(shellFromDir);
              let angDiff = ((targetAngle - fromAng + Math.PI) % (Math.PI * 2)) - Math.PI;
              if (angDiff < -Math.PI) angDiff += Math.PI * 2;
              const evalTutArc = (tVal: number) => {
                const r =
                  tVal <= 1
                    ? shieldR + Math.sin(Math.max(0, tVal) * Math.PI) * 74
                    : shieldR - (tVal - 1) * 120;
                const ct = Math.max(0, Math.min(1, tVal));
                const eased = ct * ct * (3 - 2 * ct);
                const a = fromAng + angDiff * eased;
                return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
              };
              const pt = evalTutArc(shellBounceProgress);
              const ahead = evalTutArc(shellBounceProgress + 0.03);
              sx = pt.x;
              sy = pt.y;
              shPointAng = Math.atan2(ahead.y - pt.y, ahead.x - pt.x);

              if (shellBounceProgress < 1) {
                ctx.save();
                ctx.strokeStyle = theme.arrowShell;
                ctx.globalAlpha = 0.4;
                ctx.setLineDash([4, 4]);
                ctx.lineWidth = 1.6;
                ctx.beginPath();
                ctx.moveTo(sx, sy);
                for (let s = 1; s <= 10; s++) {
                  const pStep = evalTutArc(shellBounceProgress + ((1 - shellBounceProgress) * s) / 10);
                  ctx.lineTo(pStep.x, pStep.y);
                }
                ctx.stroke();
                ctx.setLineDash([]);

                ctx.fillStyle = theme.arrowShell;
                ctx.globalAlpha = 0.78;
                ctx.beginPath();
                ctx.arc(cx + Math.cos(targetAngle) * shieldR, cy + Math.sin(targetAngle) * shieldR, 4, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
              }
            }

            drawShellProjectileShape(
              ctx,
              sx,
              sy,
              shPointAng,
              theme.arrowShell,
              true,
              0.8,
              theme.alertColor,
              sprites.arrowShell,
              sprites.arrowRotationDeg
            );
          } else if (isBackShield) {
            const signedR = spearRadius - 145;
            const posAngle = signedR < 0 ? targetAngle + Math.PI : targetAngle;
            const r = Math.abs(signedR);
            const sx = cx + Math.cos(posAngle) * r;
            const sy = cy + Math.sin(posAngle) * r;
            ctx.save();
            ctx.strokeStyle = theme.arrowReverse;
            ctx.globalAlpha = 0.45;
            ctx.setLineDash([4, 4]);
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(cx + Math.cos(targetAngle) * shieldR, cy + Math.sin(targetAngle) * shieldR);
            ctx.stroke();
            ctx.restore();

            drawArrowProjectile(
              ctx,
              sx,
              sy,
              targetAngle,
              settings.arrowStyle,
              theme.arrowReverse,
              signedR > 0,
              0.8,
              false,
              theme.alertColor,
              sprites.arrowReverse ?? sprites.arrowNormal,
              sprites.arrowRotationDeg,
              sprites.arrowHighlight
            );
          } else {
            let drawPosAngle = targetAngle;
            if (isReverse) {
              const startAngle = targetAngle + Math.PI;
              const flipStart = 128;
              const flipEnd = 74;
              if (spearRadius >= flipStart) {
                drawPosAngle = startAngle;
              } else if (spearRadius > flipEnd) {
                const t = (flipStart - spearRadius) / (flipStart - flipEnd);
                const eased = t * t * (3 - 2 * t);
                drawPosAngle = startAngle + Math.PI * eased;
              } else {
                drawPosAngle = targetAngle;
              }
            }

            drawArrowProjectile(
              ctx,
              cx + Math.cos(drawPosAngle) * spearRadius,
              cy + Math.sin(drawPosAngle) * spearRadius,
              drawPosAngle + Math.PI,
              settings.arrowStyle,
              isReverse ? theme.arrowReverse : theme.arrowPrimary,
              spearRadius < shieldR + 42,
              0.8,
              false,
              theme.alertColor,
              isReverse ? (sprites.arrowReverse ?? sprites.arrowNormal) : sprites.arrowNormal,
              sprites.arrowRotationDeg,
              sprites.arrowHighlight
            );
          }

          ctx.restore();

          ctx.save();
          ctx.strokeStyle = theme.shieldPrimary;
          ctx.lineWidth = 5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(cx, cy, shieldR, shieldAngleRef.current - halfArc, shieldAngleRef.current + halfArc);
          ctx.stroke();
          ctx.restore();

          drawSoulShape(
            ctx,
            cx,
            cy,
            12,
            settings.soulShape,
            theme.soulColor,
            theme.soulGlow,
            sprites.soul
          );

          if (feedbackLife > 0) {
            ctx.save();
            ctx.globalAlpha = Math.min(1, feedbackLife * 2);
            ctx.fillStyle = feedbackColor;
            ctx.font = '700 13px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(feedbackText, cx, cy - shieldR - 14);
            ctx.restore();
          }

          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [settings, theme]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <div className="lg:col-span-7 flex flex-col gap-5">
        <div>
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
            <BookOpen className="w-4 h-4" />
            <span>Quick Guide</span>
          </div>
          <h1 className="font-display text-3xl font-bold text-white mt-1">
            How to Play Green Soul Rhythm
          </h1>
          <p className="text-sm text-zinc-400 mt-1.5 leading-relaxed">
            Defend your Soul across 2-Way, 4-Way, or 8-Way charts—snap cleanly to Normal Spears, Reverse Arrows, and Ricochet Shells, or battle friends in Dual VS Mode.
          </p>
        </div>

        <div className="rounded-xl bg-zinc-900/75 border border-white/10 p-5 flex flex-col gap-3.5">
          <h2 className="font-display text-base font-bold text-white">Projectile Types</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-zinc-950/70 border border-white/8 flex items-start gap-2.5">
              <span
                className="w-3 h-3 rounded-sm mt-0.5 shrink-0"
                style={{ backgroundColor: theme.arrowPrimary }}
              />
              <div>
                <div className="font-semibold text-white">Normal Spears</div>
                <div className="text-zinc-400 mt-0.5">
                  Direct directional attacks aligned to your 2-Way, 4-Way, or 8-Way lanes.
                </div>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-zinc-950/70 border border-white/8 flex items-start gap-2.5">
              <span
                className="w-3 h-3 rounded-sm mt-0.5 shrink-0"
                style={{ backgroundColor: theme.arrowReverse }}
              />
              <div>
                <div className="font-semibold text-white">Reverse Arrows</div>
                <div className="text-zinc-400 mt-0.5">
                  Either arc 180° around the box (Flip) or pierce straight through to hit the back of your shield (Back-Shield).
                </div>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-zinc-950/70 border border-white/8 flex items-start gap-2.5">
              <span
                className="w-3 h-3 rounded-sm mt-0.5 shrink-0"
                style={{ backgroundColor: theme.arrowShell }}
              />
              <div>
                <div className="font-semibold text-white">Ricochet Shells</div>
                <div className="text-zinc-400 mt-0.5">
                  Come in normally, then bounce once off your shield—watch the dashed arc to block where they land!
                </div>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-zinc-950/70 border border-white/8 flex items-start gap-2.5">
              <span
                className="w-3 h-3 rounded-sm mt-0.5 shrink-0"
                style={{ backgroundColor: theme.alertColor }}
              />
              <div>
                <div className="font-semibold text-white">Next Hit Alert</div>
                <div className="text-zinc-400 mt-0.5">
                  The closest projectile about to hit highlights in your alert color (customizable in Themes).
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-zinc-900/70 border border-white/10 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-amber-300">
              <Zap className="w-3.5 h-3.5" />
              <span>TP Scaling Difficulty</span>
            </div>
            <p className="text-zinc-400 leading-relaxed">
              Pick <strong>TP Scaling</strong> in Difficulty! Click a direction right at impact to Graze (+5 TP) and level up chart tier &amp; Max HP (5 HP at LV1 to 90 HP at LV10; misses cost -7 TP).
            </p>
          </div>
          <div className="p-4 rounded-xl bg-zinc-900/70 border border-white/10 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-400">
              <Shield className="w-3.5 h-3.5" />
              <span>Dual VS Mode</span>
            </div>
            <p className="text-zinc-400 leading-relaxed">
              Switch Battle Setup to <strong>Dual VS</strong> for side-by-side P1 vs P2 battles! Land Grazes and 10x combos to send counter-attacks into your rival&apos;s box.
            </p>
          </div>
        </div>
      </div>

      <div className="lg:col-span-5 rounded-xl bg-zinc-900/80 border border-white/10 p-6 flex flex-col items-center gap-4">
        <div className="w-full flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Live Practice Box</h2>
            <p className="text-xs text-zinc-400">Try blocking spears and reverses live</p>
          </div>
          <div className="text-right font-mono-tabular text-xs text-zinc-300">
            <div>{blocksCount} Blocked</div>
            <div style={{ color: theme.arrowReverse }}>{reversesCount} Reverses</div>
          </div>
        </div>

        <canvas
          ref={canvasRef}
          className="w-[280px] h-[280px] rounded-xl border border-white/10 shadow-xl"
        />

        <div className="text-xs text-center text-zinc-200 min-h-[32px] flex items-center justify-center px-2">
          {practiceCallout}
        </div>

        <button
          type="button"
          onClick={onGoToSongs}
          className="w-full py-2.5 rounded-xl text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-opacity hover:opacity-90 cursor-pointer"
          style={{ backgroundColor: theme.uiAccent }}
        >
          <Play className="w-4 h-4 fill-current" />
          Go to Basic
        </button>
      </div>
    </div>
  );
};
