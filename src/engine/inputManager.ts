import { ActiveInputState, DirectionIndex, DirectionMode } from '../types/game';

type DigitalKey = 'up' | 'right' | 'down' | 'left';

const VECTOR_TO_DIR_8: Record<string, DirectionIndex> = {
  '0,-1': 0,  // N
  '1,-1': 1,  // NE
  '1,0': 2,   // E
  '1,1': 3,   // SE
  '0,1': 4,   // S
  '-1,1': 5,  // SW
  '-1,0': 6,  // W
  '-1,-1': 7, // NW
};

const DIGITAL_TO_DIR_4: Record<DigitalKey, DirectionIndex> = {
  up: 0,
  right: 2,
  down: 4,
  left: 6,
};

export function dirIndexToRadians(dir: DirectionIndex): number {
  return -Math.PI / 2 + (dir * Math.PI) / 4;
}

function shortestDegDiff(a: number, b: number): number {
  let d = ((b - a + 180) % 360) - 180;
  if (d < -180) d += 360;
  return d;
}

function vectorToDirection(
  x: number,
  y: number,
  mode: DirectionMode,
  prevDir: DirectionIndex | null = null
): DirectionIndex {
  if (mode === '2-way') {
    if (prevDir === 6 && x < 0.28) return 6;
    if (prevDir === 2 && x > -0.28) return 2;
    return x < 0 ? 6 : 2;
  }

  // Angle where 0 is North (0, -1), increasing clockwise
  const angleRad = Math.atan2(x, -y);
  let deg = (angleRad * 180) / Math.PI;
  if (deg < 0) deg += 360;

  if (mode === '4-way') {
    if (prevDir !== null && prevDir % 2 === 0) {
      if (Math.abs(shortestDegDiff(deg, prevDir * 45)) < 62) {
        return prevDir;
      }
    }
    const idx = Math.round(deg / 90) % 4;
    return (idx * 2) as DirectionIndex;
  } else {
    if (prevDir !== null) {
      if (Math.abs(shortestDegDiff(deg, prevDir * 45)) < 32) {
        return prevDir;
      }
    }
    // Require clear diagonal alignment (±17° around 45°/135°/225°/315°) to enter an odd/diagonal slot;
    // otherwise snap firmly to the nearest cardinal direction.
    const nearestCardinal = (Math.round(deg / 90) % 4) * 2;
    const cardinalDeg = nearestCardinal * 45;
    if (Math.abs(shortestDegDiff(deg, cardinalDeg)) <= 28) {
      return nearestCardinal as DirectionIndex;
    }
    const idx = Math.round(deg / 45) % 8;
    return idx as DirectionIndex;
  }
}

function digitalSetToDir(
  held: Set<DigitalKey>,
  lastPressed: DigitalKey | null,
  mode: DirectionMode
): DirectionIndex | null {
  if (held.size === 0) return null;

  if (mode === '2-way') {
    const hasLeft = held.has('left');
    const hasRight = held.has('right');
    if (!hasLeft && !hasRight) return null;
    if (hasLeft && hasRight) {
      return lastPressed === 'left' ? 6 : 2;
    }
    return hasLeft ? 6 : 2;
  }

  if (mode === '4-way') {
    if (lastPressed && held.has(lastPressed)) {
      return DIGITAL_TO_DIR_4[lastPressed];
    }
    const first = held.values().next().value as DigitalKey;
    return DIGITAL_TO_DIR_4[first];
  }

  let dx = 0;
  let dy = 0;
  if (held.has('left')) dx -= 1;
  if (held.has('right')) dx += 1;
  if (held.has('up')) dy -= 1;
  if (held.has('down')) dy += 1;

  if (dx === 0 && dy === 0) {
    if (lastPressed && held.has(lastPressed)) {
      return DIGITAL_TO_DIR_4[lastPressed];
    }
    return null;
  }

  return VECTOR_TO_DIR_8[`${dx},${dy}`] ?? null;
}

export class InputManager {
  private wasdHeld = new Set<DigitalKey>();
  private wasdLast: DigitalKey | null = null;

  private arrowsHeld = new Set<DigitalKey>();
  private arrowsLast: DigitalKey | null = null;

  private prevDpadHeld = new Set<DigitalKey>();
  private dpadLast: DigitalKey | null = null;

  private prevFaceHeld = new Set<DigitalKey>();
  private faceLast: DigitalKey | null = null;

  private lastLeftDir: DirectionIndex | null = null;
  private lastRightDir: DirectionIndex | null = null;
  private lastActiveSide: 'left' | 'right' = 'left';

  private touchLeftDir: DirectionIndex | null = null;
  private touchRightDir: DirectionIndex | null = null;

  private leftClickSeq = 0;
  private rightClickSeq = 0;

  private listenersAttached = false;

  public attach(): void {
    if (this.listenersAttached) return;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.listenersAttached = true;
  }

  public detach(): void {
    if (!this.listenersAttached) return;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.listenersAttached = false;
  }

  public setTouchDir(side: 'left' | 'right', dir: DirectionIndex | null): void {
    if (side === 'left') {
      if (dir !== null && dir !== this.touchLeftDir) this.leftClickSeq += 1;
      this.touchLeftDir = dir;
      if (dir !== null) this.lastActiveSide = 'left';
    } else {
      if (dir !== null && dir !== this.touchRightDir) this.rightClickSeq += 1;
      this.touchRightDir = dir;
      if (dir !== null) this.lastActiveSide = 'right';
    }
  }

  private handleBlur = (): void => {
    this.wasdHeld.clear();
    this.arrowsHeld.clear();
    this.touchLeftDir = null;
    this.touchRightDir = null;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const code = e.code;
    if (code === 'KeyW') {
      if (!e.repeat && !this.wasdHeld.has('up')) this.leftClickSeq += 1;
      this.wasdHeld.add('up');
      this.wasdLast = 'up';
    } else if (code === 'KeyD') {
      if (!e.repeat && !this.wasdHeld.has('right')) this.leftClickSeq += 1;
      this.wasdHeld.add('right');
      this.wasdLast = 'right';
    } else if (code === 'KeyS') {
      if (!e.repeat && !this.wasdHeld.has('down')) this.leftClickSeq += 1;
      this.wasdHeld.add('down');
      this.wasdLast = 'down';
    } else if (code === 'KeyA') {
      if (!e.repeat && !this.wasdHeld.has('left')) this.leftClickSeq += 1;
      this.wasdHeld.add('left');
      this.wasdLast = 'left';
    } else if (code === 'ArrowUp') {
      e.preventDefault();
      if (!e.repeat && !this.arrowsHeld.has('up')) this.rightClickSeq += 1;
      this.arrowsHeld.add('up');
      this.arrowsLast = 'up';
    } else if (code === 'ArrowRight') {
      e.preventDefault();
      if (!e.repeat && !this.arrowsHeld.has('right')) this.rightClickSeq += 1;
      this.arrowsHeld.add('right');
      this.arrowsLast = 'right';
    } else if (code === 'ArrowDown') {
      e.preventDefault();
      if (!e.repeat && !this.arrowsHeld.has('down')) this.rightClickSeq += 1;
      this.arrowsHeld.add('down');
      this.arrowsLast = 'down';
    } else if (code === 'ArrowLeft') {
      e.preventDefault();
      if (!e.repeat && !this.arrowsHeld.has('left')) this.rightClickSeq += 1;
      this.arrowsHeld.add('left');
      this.arrowsLast = 'left';
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    const code = e.code;
    if (code === 'KeyW') this.wasdHeld.delete('up');
    else if (code === 'KeyD') this.wasdHeld.delete('right');
    else if (code === 'KeyS') this.wasdHeld.delete('down');
    else if (code === 'KeyA') this.wasdHeld.delete('left');
    else if (code === 'ArrowUp') this.arrowsHeld.delete('up');
    else if (code === 'ArrowRight') this.arrowsHeld.delete('right');
    else if (code === 'ArrowDown') this.arrowsHeld.delete('down');
    else if (code === 'ArrowLeft') this.arrowsHeld.delete('left');
  };

  public poll(mode: DirectionMode, deadzone: number): ActiveInputState {
    const connectedGamepads: { index: number; id: string }[] = [];
    let leftStickDir: DirectionIndex | null = null;
    let rightStickDir: DirectionIndex | null = null;
    let leftStickAnalogRad: number | null = null;
    let rightStickAnalogRad: number | null = null;
    let dpadDir: DirectionIndex | null = null;
    let faceDir: DirectionIndex | null = null;

    let rawLeftX = 0;
    let rawLeftY = 0;
    let rawRightX = 0;
    let rawRightY = 0;

    const rawPads = navigator.getGamepads ? navigator.getGamepads() : [];
    const activePads: Gamepad[] = [];
    for (let i = 0; i < rawPads.length; i++) {
      const gp = rawPads[i];
      if (gp && gp.connected) {
        activePads.push(gp);
        connectedGamepads.push({ index: gp.index, id: gp.id });
      }
    }

    const twoPads = activePads.length >= 2;

    activePads.forEach((gp, padIdx) => {
      const lx = gp.axes[0] ?? 0;
      const ly = gp.axes[1] ?? 0;
      const rx = gp.axes[2] ?? 0;
      const ry = gp.axes[3] ?? 0;

      // D-Pad
      const dpadSet = new Set<DigitalKey>();
      if (gp.buttons[12]?.pressed) dpadSet.add('up');
      if (gp.buttons[15]?.pressed) dpadSet.add('right');
      if (gp.buttons[13]?.pressed) dpadSet.add('down');
      if (gp.buttons[14]?.pressed) dpadSet.add('left');
      if (
        dpadSet.size === 0 &&
        typeof gp.axes[9] === 'number' &&
        gp.axes[9] <= 1.0 &&
        gp.axes[9] >= -1.0
      ) {
        const hat = gp.axes[9];
        if (Math.abs(hat - -1.0) < 0.1) dpadSet.add('up');
        else if (Math.abs(hat - -0.428) < 0.12) dpadSet.add('right');
        else if (Math.abs(hat - 0.142) < 0.12) dpadSet.add('down');
        else if (Math.abs(hat - 0.714) < 0.12) dpadSet.add('left');
      }

      // Face Buttons
      const faceSet = new Set<DigitalKey>();
      if (gp.buttons[3]?.pressed) faceSet.add('up');
      if (gp.buttons[1]?.pressed) faceSet.add('right');
      if (gp.buttons[0]?.pressed) faceSet.add('down');
      if (gp.buttons[2]?.pressed) faceSet.add('left');

      if (!twoPads || padIdx === 0) {
        if (Math.hypot(lx, ly) > Math.hypot(rawLeftX, rawLeftY)) {
          rawLeftX = lx;
          rawLeftY = ly;
        }
        if (Math.hypot(lx, ly) >= deadzone && leftStickDir === null) {
          if (mode !== '2-way' || Math.abs(lx) >= Math.max(deadzone * 0.95, 0.24)) {
            leftStickDir = vectorToDirection(lx, ly, mode, this.lastLeftDir);
            leftStickAnalogRad = dirIndexToRadians(leftStickDir);
          }
        }
        for (const k of dpadSet) {
          if (!this.prevDpadHeld.has(k)) {
            this.dpadLast = k;
            this.leftClickSeq += 1;
          }
        }
        this.prevDpadHeld = dpadSet;
        if (dpadDir === null) {
          dpadDir = digitalSetToDir(dpadSet, this.dpadLast, mode);
        }
      }

      if (!twoPads || padIdx === 1) {
        // In 2-controller mode, Pad 1's Left Stick or Right Stick both steer P2!
        const useX = twoPads && Math.hypot(lx, ly) >= deadzone ? lx : rx;
        const useY = twoPads && Math.hypot(lx, ly) >= deadzone ? ly : ry;
        if (Math.hypot(useX, useY) > Math.hypot(rawRightX, rawRightY)) {
          rawRightX = useX;
          rawRightY = useY;
        }
        if (Math.hypot(useX, useY) >= deadzone && rightStickDir === null) {
          if (mode !== '2-way' || Math.abs(useX) >= Math.max(deadzone * 0.95, 0.24)) {
            rightStickDir = vectorToDirection(useX, useY, mode, this.lastRightDir);
            rightStickAnalogRad = dirIndexToRadians(rightStickDir);
          }
        }

        const rightDigital = twoPads && dpadSet.size > 0 ? dpadSet : faceSet;
        for (const k of rightDigital) {
          if (!this.prevFaceHeld.has(k)) {
            this.faceLast = k;
            this.rightClickSeq += 1;
          }
        }
        this.prevFaceHeld = rightDigital;
        if (faceDir === null) {
          faceDir = digitalSetToDir(rightDigital, this.faceLast, mode);
        }
      }
    });

    const wasdDir = digitalSetToDir(this.wasdHeld, this.wasdLast, mode);
    const arrowsDir = digitalSetToDir(this.arrowsHeld, this.arrowsLast, mode);

    // Resolve Left group (P1): WASD > D-Pad > Left Stick > Touch Left
    let leftDir: DirectionIndex | null = null;
    let leftAngleRad: number | null = null;
    let activeSourceLeft: string | null = null;
    if (wasdDir !== null) {
      leftDir = wasdDir;
      leftAngleRad = dirIndexToRadians(wasdDir);
      activeSourceLeft = 'WASD';
    } else if (dpadDir !== null) {
      leftDir = dpadDir;
      leftAngleRad = dirIndexToRadians(dpadDir);
      activeSourceLeft = 'D-Pad';
    } else if (leftStickDir !== null) {
      leftDir = leftStickDir;
      leftAngleRad = leftStickAnalogRad;
      activeSourceLeft = 'Left Stick';
    } else if (this.touchLeftDir !== null) {
      leftDir = this.touchLeftDir;
      leftAngleRad = dirIndexToRadians(this.touchLeftDir);
      activeSourceLeft = 'Touch';
    }

    // Resolve Right group (P2): Arrows > Face Buttons > Right Stick > Touch Right
    let rightDir: DirectionIndex | null = null;
    let rightAngleRad: number | null = null;
    let activeSourceRight: string | null = null;
    if (arrowsDir !== null) {
      rightDir = arrowsDir;
      rightAngleRad = dirIndexToRadians(arrowsDir);
      activeSourceRight = 'Arrows';
    } else if (faceDir !== null) {
      rightDir = faceDir;
      rightAngleRad = dirIndexToRadians(faceDir);
      activeSourceRight = 'Face Buttons';
    } else if (rightStickDir !== null) {
      rightDir = rightStickDir;
      rightAngleRad = rightStickAnalogRad;
      activeSourceRight = 'Right Stick';
    } else if (this.touchRightDir !== null) {
      rightDir = this.touchRightDir;
      rightAngleRad = dirIndexToRadians(this.touchRightDir);
      activeSourceRight = 'Touch';
    }

    if (leftDir !== null && leftDir !== this.lastLeftDir) {
      this.lastActiveSide = 'left';
    }
    if (rightDir !== null && rightDir !== this.lastRightDir) {
      this.lastActiveSide = 'right';
    }
    this.lastLeftDir = leftDir;
    this.lastRightDir = rightDir;

    let combinedDir: DirectionIndex | null = null;
    let combinedAngleRad: number | null = null;
    if (leftDir !== null && rightDir !== null) {
      combinedDir = this.lastActiveSide === 'left' ? leftDir : rightDir;
      combinedAngleRad = this.lastActiveSide === 'left' ? leftAngleRad : rightAngleRad;
    } else {
      combinedDir = leftDir ?? rightDir;
      combinedAngleRad = leftAngleRad ?? rightAngleRad;
    }

    return {
      leftDir,
      rightDir,
      combinedDir,
      leftAngleRad,
      rightAngleRad,
      combinedAngleRad,
      leftClickSeq: this.leftClickSeq,
      rightClickSeq: this.rightClickSeq,
      combinedClickSeq: this.leftClickSeq + this.rightClickSeq,
      activeSourceLeft,
      activeSourceRight,
      connectedGamepads,
      rawGamepadDebug: {
        leftStick: { x: rawLeftX, y: rawLeftY },
        rightStick: { x: rawRightX, y: rawRightY },
        dpad: dpadDir,
        face: faceDir,
      },
    };
  }
}

export const inputManager = new InputManager();

export const DIRECTION_LABELS: Record<DirectionIndex, string> = {
  0: 'N',
  1: 'NE',
  2: 'E',
  3: 'SE',
  4: 'S',
  5: 'SW',
  6: 'W',
  7: 'NW',
};
