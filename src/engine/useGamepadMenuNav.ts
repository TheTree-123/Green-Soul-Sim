import { useEffect, useRef, useState } from 'react';

type NavDir = 'up' | 'down' | 'left' | 'right';

export interface UseGamepadMenuNavOptions {
  enabled: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  deadzone?: number;
  resetKey?: string | number | boolean;
  onPrevMenu?: () => void; // LT / LB
  onNextMenu?: () => void; // RT / RB
  onBack?: () => void; // B
  onStart?: () => void; // Start (button 9)
  onSecondaryAction?: () => void; // Y (button 3)
}

export interface GamepadMenuNavState {
  hasGamepad: boolean;
  gamepadName: string | null;
  isEditingSlider: boolean;
}

const FOCUS_SELECTOR =
  'button:not(:disabled), input[type="range"]:not(:disabled), input[type="checkbox"]:not(:disabled), [role="button"]:not([aria-disabled="true"])';

function isTriggerPressed(gp: Gamepad, idx: number): boolean {
  const btn = gp.buttons[idx];
  if (!btn) return false;
  return btn.pressed || btn.value > 0.45;
}

function getFocusableElements(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  const raw = Array.from(root.querySelectorAll<HTMLElement>(FOCUS_SELECTOR));
  return raw.filter((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    return true;
  });
}

function getVisualTarget(el: HTMLElement): HTMLElement {
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    const label = el.closest('label');
    if (label) return label;
  }
  return el;
}

function applyFocusMarker(el: HTMLElement | null, editing: boolean) {
  document.querySelectorAll('[data-gamepad-focus="true"]').forEach((prev) => {
    prev.removeAttribute('data-gamepad-focus');
    prev.removeAttribute('data-gamepad-editing');
  });
  if (!el) return;
  const visual = getVisualTarget(el);
  visual.setAttribute('data-gamepad-focus', 'true');
  if (editing) {
    visual.setAttribute('data-gamepad-editing', 'true');
  }
}

function stepRangeInput(el: HTMLInputElement, deltaSteps: number) {
  const min = el.min !== '' ? parseFloat(el.min) : 0;
  const max = el.max !== '' ? parseFloat(el.max) : 100;
  const step = el.step !== '' && el.step !== 'any' ? parseFloat(el.step) : (max - min) / 20;
  const current = parseFloat(el.value);
  const rawNext = Math.max(min, Math.min(max, current + deltaSteps * step));
  // Fix floating point rounding according to step precision
  const stepStr = el.step || '1';
  const decimals = stepStr.includes('.') ? stepStr.split('.')[1].length : 0;
  const rounded = Number(rawNext.toFixed(decimals));
  if (rounded === current) return;

  const nativeSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(el, String(rounded));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function pickNextElement(
  elements: HTMLElement[],
  current: HTMLElement | null,
  dir: NavDir
): HTMLElement | null {
  if (elements.length === 0) return null;
  if (!current || !elements.includes(current)) {
    return elements[0];
  }

  const curRect = getVisualTarget(current).getBoundingClientRect();
  const curX = curRect.left + curRect.width / 2;
  const curY = curRect.top + curRect.height / 2;

  let bestEl: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const cand of elements) {
    if (cand === current) continue;
    const r = getVisualTarget(cand).getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    let primary = 0;
    let ortho = 0;

    if (dir === 'up') {
      if (cy >= curY - 4) continue;
      primary = r.bottom <= curRect.top + 6 ? curRect.top - r.bottom : curY - cy;
      const overlapX = Math.min(curRect.right, r.right) - Math.max(curRect.left, r.left);
      ortho =
        overlapX > 0
          ? Math.abs(cx - curX) * 0.08
          : Math.max(curRect.left - r.right, r.left - curRect.right) + Math.abs(cx - curX) * 0.12;
    } else if (dir === 'down') {
      if (cy <= curY + 4) continue;
      primary = r.top >= curRect.bottom - 6 ? r.top - curRect.bottom : cy - curY;
      const overlapX = Math.min(curRect.right, r.right) - Math.max(curRect.left, r.left);
      ortho =
        overlapX > 0
          ? Math.abs(cx - curX) * 0.08
          : Math.max(curRect.left - r.right, r.left - curRect.right) + Math.abs(cx - curX) * 0.12;
    } else if (dir === 'left') {
      if (cx >= curX - 4) continue;
      primary = r.right <= curRect.left + 6 ? curRect.left - r.right : curX - cx;
      const overlapY = Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
      ortho =
        overlapY > 0
          ? Math.abs(cy - curY) * 0.12
          : Math.max(curRect.top - r.bottom, r.top - curRect.bottom) + Math.abs(cy - curY) * 0.15;
    } else {
      if (cx <= curX + 4) continue;
      primary = r.left >= curRect.right - 6 ? r.left - curRect.right : cx - curX;
      const overlapY = Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
      ortho =
        overlapY > 0
          ? Math.abs(cy - curY) * 0.12
          : Math.max(curRect.top - r.bottom, r.top - curRect.bottom) + Math.abs(cy - curY) * 0.15;
    }

    const score = Math.max(0, primary) + ortho * 2.6;
    if (score < bestScore) {
      bestScore = score;
      bestEl = cand;
    }
  }

  return bestEl;
}

export function useGamepadMenuNav(
  options: UseGamepadMenuNavOptions
): GamepadMenuNavState {
  const {
    enabled,
    containerRef,
    deadzone = 0.42,
    resetKey,
    onPrevMenu,
    onNextMenu,
    onBack,
    onStart,
    onSecondaryAction,
  } = options;

  const [navState, setNavState] = useState<GamepadMenuNavState>({
    hasGamepad: false,
    gamepadName: null,
    isEditingSlider: false,
  });

  const callbacksRef = useRef({
    onPrevMenu,
    onNextMenu,
    onBack,
    onStart,
    onSecondaryAction,
  });
  callbacksRef.current = {
    onPrevMenu,
    onNextMenu,
    onBack,
    onStart,
    onSecondaryAction,
  };

  const focusedElRef = useRef<HTMLElement | null>(null);
  const editingSliderRef = useRef(false);

  // Reset focus marker whenever enabled flips or resetKey changes (e.g. tab switch)
  useEffect(() => {
    focusedElRef.current = null;
    editingSliderRef.current = false;
    applyFocusMarker(null, false);
    setNavState((prev) =>
      prev.isEditingSlider ? { ...prev, isEditingSlider: false } : prev
    );
  }, [enabled, resetKey]);

  useEffect(() => {
    if (!enabled) {
      applyFocusMarker(null, false);
      return;
    }

    let rafId = 0;
    // Seed held buttons to prevent carry-over clicks when entering a menu
    const seedButtons = () => {
      const held = new Set<string>();
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (!gp || !gp.connected) continue;
        if (gp.buttons[0]?.pressed) held.add('a');
        if (gp.buttons[1]?.pressed) held.add('b');
        if (gp.buttons[3]?.pressed) held.add('y');
        if (gp.buttons[9]?.pressed) held.add('start');
        if (isTriggerPressed(gp, 6) || gp.buttons[4]?.pressed) held.add('prev');
        if (isTriggerPressed(gp, 7) || gp.buttons[5]?.pressed) held.add('next');
      }
      return held;
    };

    let prevHeld = seedButtons();
    let heldDir: NavDir | null = null;
    let nextDirRepeatAt = 0;
    let nextRightStickRepeatAt = 0;
    let lastHasPad = false;
    let lastPadName: string | null = null;

    const triggerNav = (dir: NavDir, now: number) => {
      const elements = getFocusableElements(containerRef.current);
      if (elements.length === 0) return;

      const cur = focusedElRef.current;
      // Slider adjustment when in edit mode
      if (
        editingSliderRef.current &&
        cur instanceof HTMLInputElement &&
        cur.type === 'range'
      ) {
        if (dir === 'left' || dir === 'right') {
          stepRangeInput(cur, dir === 'right' ? 1 : -1);
          return;
        } else {
          // Up / Down exits edit mode and moves focus normally
          editingSliderRef.current = false;
          setNavState((s) => ({ ...s, isEditingSlider: false }));
        }
      }

      const next = pickNextElement(elements, cur, dir);
      if (next) {
        focusedElRef.current = next;
        applyFocusMarker(next, false);
        getVisualTarget(next).scrollIntoView({
          block: 'nearest',
          inline: 'nearest',
          behavior: 'smooth',
        });
      }
      void now;
    };

    const tick = (now: number) => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      let connectedCount = 0;
      let firstPadName: string | null = null;

      let aNow = false;
      let bNow = false;
      let yNow = false;
      let startNow = false;
      let prevMenuNow = false;
      let nextMenuNow = false;
      let dirNow: NavDir | null = null;
      let rStickDir: 'left' | 'right' | null = null;

      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (!gp || !gp.connected) continue;
        connectedCount += 1;
        if (!firstPadName) firstPadName = gp.id;

        if (gp.buttons[0]?.pressed) aNow = true;
        if (gp.buttons[1]?.pressed) bNow = true;
        if (gp.buttons[3]?.pressed) yNow = true;
        if (gp.buttons[9]?.pressed) startNow = true;
        if (isTriggerPressed(gp, 6) || gp.buttons[4]?.pressed) prevMenuNow = true;
        if (isTriggerPressed(gp, 7) || gp.buttons[5]?.pressed) nextMenuNow = true;

        // D-Pad
        if (!dirNow) {
          if (gp.buttons[12]?.pressed) dirNow = 'up';
          else if (gp.buttons[13]?.pressed) dirNow = 'down';
          else if (gp.buttons[14]?.pressed) dirNow = 'left';
          else if (gp.buttons[15]?.pressed) dirNow = 'right';
        }

        // Left Stick
        if (!dirNow) {
          const lx = gp.axes[0] ?? 0;
          const ly = gp.axes[1] ?? 0;
          if (Math.hypot(lx, ly) >= Math.max(0.45, deadzone)) {
            if (Math.abs(lx) > Math.abs(ly)) {
              dirNow = lx < 0 ? 'left' : 'right';
            } else {
              dirNow = ly < 0 ? 'up' : 'down';
            }
          }
        }

        // Right Stick horizontal scrubs focused slider immediately
        const rx = gp.axes[2] ?? 0;
        if (Math.abs(rx) >= Math.max(0.45, deadzone)) {
          rStickDir = rx < 0 ? 'left' : 'right';
        }
      }

      const hasPad = connectedCount > 0;
      if (hasPad !== lastHasPad || firstPadName !== lastPadName) {
        lastHasPad = hasPad;
        lastPadName = firstPadName;
        setNavState({
          hasGamepad: hasPad,
          gamepadName: firstPadName,
          isEditingSlider: editingSliderRef.current,
        });
      }

      if (hasPad) {
        // Ensure focused element is still mounted
        if (focusedElRef.current && !document.contains(focusedElRef.current)) {
          focusedElRef.current = null;
          editingSliderRef.current = false;
          applyFocusMarker(null, false);
        }

        // Prev / Next Menu triggers (LT / RT or LB / RB)
        if (prevMenuNow && !prevHeld.has('prev')) {
          callbacksRef.current.onPrevMenu?.();
        }
        if (nextMenuNow && !prevHeld.has('next')) {
          callbacksRef.current.onNextMenu?.();
        }

        // Directional navigation with initial delay + smooth repeat
        if (dirNow) {
          if (dirNow !== heldDir) {
            heldDir = dirNow;
            nextDirRepeatAt = now + 340;
            triggerNav(dirNow, now);
          } else if (now >= nextDirRepeatAt) {
            nextDirRepeatAt = now + (editingSliderRef.current ? 75 : 130);
            triggerNav(dirNow, now);
          }
        } else {
          heldDir = null;
        }

        // Right stick slider scrubbing when a range input is focused
        if (
          rStickDir &&
          focusedElRef.current instanceof HTMLInputElement &&
          focusedElRef.current.type === 'range'
        ) {
          if (now >= nextRightStickRepeatAt) {
            nextRightStickRepeatAt = now + 85;
            stepRangeInput(focusedElRef.current, rStickDir === 'right' ? 1 : -1);
          }
        } else if (!rStickDir) {
          nextRightStickRepeatAt = 0;
        }

        // A Button: activate focused item or toggle slider edit mode
        if (aNow && !prevHeld.has('a')) {
          const elements = getFocusableElements(containerRef.current);
          let target = focusedElRef.current;
          if (!target || !elements.includes(target)) {
            target = elements[0] ?? null;
            focusedElRef.current = target;
            applyFocusMarker(target, false);
          } else if (target instanceof HTMLInputElement && target.type === 'range') {
            editingSliderRef.current = !editingSliderRef.current;
            applyFocusMarker(target, editingSliderRef.current);
            setNavState((s) => ({
              ...s,
              isEditingSlider: editingSliderRef.current,
            }));
          } else {
            try {
              target.click();
            } catch {
              // ignore click restrictions
            }
          }
        }

        // B Button: exit slider edit or trigger back
        if (bNow && !prevHeld.has('b')) {
          if (editingSliderRef.current) {
            editingSliderRef.current = false;
            applyFocusMarker(focusedElRef.current, false);
            setNavState((s) => ({ ...s, isEditingSlider: false }));
          } else {
            callbacksRef.current.onBack?.();
          }
        }

        // Start & Y shortcuts
        if (startNow && !prevHeld.has('start')) {
          callbacksRef.current.onStart?.();
        }
        if (yNow && !prevHeld.has('y')) {
          callbacksRef.current.onSecondaryAction?.();
        }
      } else if (focusedElRef.current) {
        focusedElRef.current = null;
        editingSliderRef.current = false;
        applyFocusMarker(null, false);
      }

      const nextHeld = new Set<string>();
      if (aNow) nextHeld.add('a');
      if (bNow) nextHeld.add('b');
      if (yNow) nextHeld.add('y');
      if (startNow) nextHeld.add('start');
      if (prevMenuNow) nextHeld.add('prev');
      if (nextMenuNow) nextHeld.add('next');
      prevHeld = nextHeld;

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      applyFocusMarker(null, false);
    };
  }, [enabled, containerRef, deadzone, resetKey]);

  return navState;
}
