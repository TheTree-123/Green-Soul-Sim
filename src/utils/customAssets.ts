export type CustomSpriteSlot =
  | 'soul'
  | 'arrowNormal'
  | 'arrowHighlight'
  | 'arrowReverse'
  | 'arrowShell';
export type ArrowImageRotation = 0 | 90 | 180 | 270;

export interface CustomSpriteData {
  soulDataUrl: string | null;
  arrowNormalDataUrl: string | null;
  arrowHighlightDataUrl: string | null;
  arrowReverseDataUrl: string | null;
  arrowShellDataUrl: string | null;
  arrowRotationDeg: ArrowImageRotation;
}

export interface CustomSpriteImages {
  soul: HTMLImageElement | null;
  arrowNormal: HTMLImageElement | null;
  arrowHighlight: HTMLImageElement | null;
  arrowReverse: HTMLImageElement | null;
  arrowShell: HTMLImageElement | null;
  arrowRotationDeg: ArrowImageRotation;
}

export interface StoredSoundFontRecord {
  fileName: string;
  buffer: ArrayBuffer;
  updatedAt: number;
}

const DB_NAME = 'green_soul_assets_db';
const DB_VERSION = 1;
const STORE_NAME = 'assets';
const KEY_SPRITES = 'custom_sprites_v1';
const KEY_SOUNDFONT = 'custom_soundfont_v1';

let spriteData: CustomSpriteData = {
  soulDataUrl: null,
  arrowNormalDataUrl: null,
  arrowHighlightDataUrl: null,
  arrowReverseDataUrl: null,
  arrowShellDataUrl: null,
  arrowRotationDeg: 0,
};

const spriteImages: CustomSpriteImages = {
  soul: null,
  arrowNormal: null,
  arrowHighlight: null,
  arrowReverse: null,
  arrowShell: null,
  arrowRotationDeg: 0,
};

const listeners = new Set<() => void>();
let initialized = false;

function notifyListeners(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore subscriber error
    }
  });
}

function loadImageElement(
  dataUrl: string | null,
  slot: CustomSpriteSlot
): void {
  if (!dataUrl) {
    spriteImages[slot] = null;
    notifyListeners();
    return;
  }
  const img = new Image();
  img.onload = () => {
    // Only apply if still matching current dataUrl
    const currentUrl =
      slot === 'soul'
        ? spriteData.soulDataUrl
        : slot === 'arrowNormal'
        ? spriteData.arrowNormalDataUrl
        : slot === 'arrowHighlight'
        ? spriteData.arrowHighlightDataUrl
        : slot === 'arrowReverse'
        ? spriteData.arrowReverseDataUrl
        : spriteData.arrowShellDataUrl;
    if (currentUrl === dataUrl) {
      spriteImages[slot] = img;
      notifyListeners();
    }
  };
  img.onerror = () => {
    spriteImages[slot] = null;
    notifyListeners();
  };
  img.src = dataUrl;
}

function applySpriteData(next: CustomSpriteData): void {
  const prev = spriteData;
  spriteData = {
    soulDataUrl: next.soulDataUrl ?? null,
    arrowNormalDataUrl: next.arrowNormalDataUrl ?? null,
    arrowHighlightDataUrl: next.arrowHighlightDataUrl ?? null,
    arrowReverseDataUrl: next.arrowReverseDataUrl ?? null,
    arrowShellDataUrl: next.arrowShellDataUrl ?? null,
    arrowRotationDeg:
      next.arrowRotationDeg === 90 ||
      next.arrowRotationDeg === 180 ||
      next.arrowRotationDeg === 270
        ? next.arrowRotationDeg
        : 0,
  };
  spriteImages.arrowRotationDeg = spriteData.arrowRotationDeg;

  if (prev.soulDataUrl !== spriteData.soulDataUrl) {
    loadImageElement(spriteData.soulDataUrl, 'soul');
  }
  if (prev.arrowNormalDataUrl !== spriteData.arrowNormalDataUrl) {
    loadImageElement(spriteData.arrowNormalDataUrl, 'arrowNormal');
  }
  if (prev.arrowHighlightDataUrl !== spriteData.arrowHighlightDataUrl) {
    loadImageElement(spriteData.arrowHighlightDataUrl, 'arrowHighlight');
  }
  if (prev.arrowReverseDataUrl !== spriteData.arrowReverseDataUrl) {
    loadImageElement(spriteData.arrowReverseDataUrl, 'arrowReverse');
  }
  if (prev.arrowShellDataUrl !== spriteData.arrowShellDataUrl) {
    loadImageElement(spriteData.arrowShellDataUrl, 'arrowShell');
  }
  notifyListeners();
}

function openAssetsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open asset DB'));
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openAssetsDb();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openAssetsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to write asset DB'));
      };
    });
  } catch {
    // ignore storage errors
  }
}

async function idbDelete(key: string): Promise<void> {
  try {
    const db = await openAssetsDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}

export async function initCustomSprites(): Promise<CustomSpriteData> {
  if (initialized) return spriteData;
  initialized = true;
  const saved = await idbGet<CustomSpriteData>(KEY_SPRITES);
  if (saved && typeof saved === 'object') {
    applySpriteData(saved);
  }
  return spriteData;
}

export function getCustomSpriteSnapshot(): CustomSpriteImages {
  return spriteImages;
}

export function getCustomSpriteData(): CustomSpriteData {
  return spriteData;
}

export function subscribeCustomSprites(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function fileToSpriteDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) {
        reject(new Error('Empty image file.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        if (file.type === 'image/svg+xml' && file.size <= 320_000) {
          resolve(rawUrl);
          return;
        }
        // Normalize oversized images cleanly to <= 256px while preserving transparency
        const maxDim = 256;
        if (img.naturalWidth <= maxDim && img.naturalHeight <= maxDim && file.size <= 320_000) {
          resolve(rawUrl);
          return;
        }
        const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

export async function setCustomSpriteImage(
  slot: CustomSpriteSlot,
  dataUrl: string | null
): Promise<CustomSpriteData> {
  const next: CustomSpriteData = {
    ...spriteData,
    soulDataUrl: slot === 'soul' ? dataUrl : spriteData.soulDataUrl,
    arrowNormalDataUrl: slot === 'arrowNormal' ? dataUrl : spriteData.arrowNormalDataUrl,
    arrowHighlightDataUrl:
      slot === 'arrowHighlight' ? dataUrl : spriteData.arrowHighlightDataUrl,
    arrowReverseDataUrl: slot === 'arrowReverse' ? dataUrl : spriteData.arrowReverseDataUrl,
    arrowShellDataUrl: slot === 'arrowShell' ? dataUrl : spriteData.arrowShellDataUrl,
  };
  applySpriteData(next);
  await idbSet(KEY_SPRITES, next);
  return next;
}

export async function setArrowImageRotation(
  deg: ArrowImageRotation
): Promise<CustomSpriteData> {
  const next: CustomSpriteData = {
    ...spriteData,
    arrowRotationDeg: deg,
  };
  applySpriteData(next);
  await idbSet(KEY_SPRITES, next);
  return next;
}

export async function clearAllCustomSprites(): Promise<CustomSpriteData> {
  const next: CustomSpriteData = {
    soulDataUrl: null,
    arrowNormalDataUrl: null,
    arrowHighlightDataUrl: null,
    arrowReverseDataUrl: null,
    arrowShellDataUrl: null,
    arrowRotationDeg: 0,
  };
  applySpriteData(next);
  await idbDelete(KEY_SPRITES);
  return next;
}

export async function saveSoundFontRecord(
  fileName: string,
  buffer: ArrayBuffer
): Promise<void> {
  await idbSet<StoredSoundFontRecord>(KEY_SOUNDFONT, {
    fileName,
    buffer,
    updatedAt: Date.now(),
  });
}

export async function loadSoundFontRecord(): Promise<StoredSoundFontRecord | null> {
  return idbGet<StoredSoundFontRecord>(KEY_SOUNDFONT);
}

export async function clearSoundFontRecord(): Promise<void> {
  await idbDelete(KEY_SOUNDFONT);
}
