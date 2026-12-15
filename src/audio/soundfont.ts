// Pure TypeScript SoundFont (.sf2 / RIFF sfbk) parser and Web Audio voice player

export interface Sf2SampleHeader {
  name: string;
  start: number;
  end: number;
  startLoop: number;
  endLoop: number;
  sampleRate: number;
  originalPitch: number;
  pitchCorrection: number;
  sampleLink: number;
  sampleType: number;
}

export interface Sf2Zone {
  keyLow: number;
  keyHigh: number;
  velLow: number;
  velHigh: number;
  pan: number; // -1..1
  attenuationDb: number;
  coarseTune: number;
  fineTune: number;
  scaleTuning: number;
  overridingRootKey: number; // -1 if unset
  sampleMode: number; // 0 = no loop, 1 = loop continuous, 3 = loop + release
  attackSec: number;
  holdSec: number;
  decaySec: number;
  sustainLevel: number; // 0..1
  releaseSec: number;
  targetIndex: number; // instrument index (for preset zone) or sample index (for inst zone)
}

export interface Sf2Instrument {
  name: string;
  globalZone: Partial<Sf2Zone>;
  zones: Sf2Zone[];
}

export interface Sf2Preset {
  name: string;
  preset: number;
  bank: number;
  globalZone: Partial<Sf2Zone>;
  zones: Sf2Zone[];
}

export interface SoundFontBank {
  name: string;
  fileName: string;
  sampleCount: number;
  presetCount: number;
  pcmData: Float32Array;
  samples: Sf2SampleHeader[];
  instruments: Sf2Instrument[];
  presets: Sf2Preset[];
  presetLookup: Map<string, Sf2Preset>;
  sampleBuffers: WeakMap<AudioContext, Map<number, AudioBuffer>>;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    const code = view.getUint8(offset + i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out.trim();
}

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function timecentsToSeconds(tc: number, fallback: number): number {
  if (tc <= -11900) return fallback;
  const sec = Math.pow(2, tc / 1200);
  return Math.max(0.002, Math.min(8, sec));
}

function makeDefaultZone(): Sf2Zone {
  return {
    keyLow: 0,
    keyHigh: 127,
    velLow: 0,
    velHigh: 127,
    pan: 0,
    attenuationDb: 0,
    coarseTune: 0,
    fineTune: 0,
    scaleTuning: 100,
    overridingRootKey: -1,
    sampleMode: 0,
    attackSec: 0.006,
    holdSec: 0.004,
    decaySec: 0.4,
    sustainLevel: 1.0,
    releaseSec: 0.16,
    targetIndex: -1,
  };
}

interface RawGen {
  oper: number;
  valU16: number;
  valI16: number;
  lo: number;
  hi: number;
}

function applyGensToZone(
  gens: RawGen[],
  zone: Sf2Zone,
  targetOper: number
): { hasTarget: boolean } {
  let hasTarget = false;
  for (const g of gens) {
    switch (g.oper) {
      case 17: // pan (-500..+500 tenth-percent)
        zone.pan = Math.max(-1, Math.min(1, g.valI16 / 500));
        break;
      case 33: // attackVolEnv
        zone.attackSec = timecentsToSeconds(g.valI16, 0.004);
        break;
      case 34: // holdVolEnv
        zone.holdSec = timecentsToSeconds(g.valI16, 0);
        break;
      case 35: // decayVolEnv
        zone.decaySec = timecentsToSeconds(g.valI16, 0.35);
        break;
      case 36: // sustainVolEnv (centibels of attenuation 0..1000)
        zone.sustainLevel = Math.max(0.02, Math.min(1, Math.pow(10, -Math.max(0, g.valI16) / 250)));
        break;
      case 38: // releaseVolEnv
        zone.releaseSec = Math.max(0.03, Math.min(2.5, timecentsToSeconds(g.valI16, 0.14)));
        break;
      case 43: // keyRange
        zone.keyLow = g.lo;
        zone.keyHigh = g.hi;
        break;
      case 44: // velRange
        zone.velLow = g.lo;
        zone.velHigh = g.hi;
        break;
      case 48: // initialAttenuation (centibels * 0.4 in SF2 2.04)
        zone.attenuationDb = Math.max(0, Math.min(48, (g.valI16 * 0.4) / 10));
        break;
      case 51: // coarseTune (semitones)
        zone.coarseTune = g.valI16;
        break;
      case 52: // fineTune (cents)
        zone.fineTune = g.valI16;
        break;
      case 54: // sampleModes
        zone.sampleMode = g.valU16 & 0x3;
        break;
      case 56: // scaleTuning
        zone.scaleTuning = Math.max(0, Math.min(200, g.valI16));
        break;
      case 58: // overridingRootKey
        if (g.valI16 >= 0 && g.valI16 <= 127) {
          zone.overridingRootKey = g.valI16;
        }
        break;
      default:
        if (g.oper === targetOper) {
          zone.targetIndex = g.valU16;
          hasTarget = true;
        }
        break;
    }
  }
  return { hasTarget };
}

export function parseSoundFont(buffer: ArrayBuffer, fileName: string): SoundFontBank {
  if (buffer.byteLength < 64) {
    throw new Error('SoundFont file is too small or empty.');
  }

  const view = new DataView(buffer);
  if (readFourCC(view, 0) !== 'RIFF' || readFourCC(view, 8) !== 'sfbk') {
    throw new Error('Not a valid SoundFont 2 (.sf2) file.');
  }

  let bankName = fileName.replace(/\.sf2$/i, '');
  let smplOffset = 0;
  let smplSize = 0;
  const pdtaChunks = new Map<string, { offset: number; size: number }>();

  const walkList = (start: number, end: number) => {
    let pos = start;
    while (pos + 8 <= end) {
      const id = readFourCC(view, pos);
      const size = view.getUint32(pos + 4, true);
      const dataStart = pos + 8;
      const dataEnd = Math.min(end, dataStart + size);

      if (id === 'LIST' && dataStart + 4 <= dataEnd) {
        const listType = readFourCC(view, dataStart);
        if (listType === 'INFO' || listType === 'sdta' || listType === 'pdta') {
          walkList(dataStart + 4, dataEnd);
        }
      } else if (id === 'INAM') {
        const n = readAscii(view, dataStart, dataEnd - dataStart);
        if (n) bankName = n;
      } else if (id === 'smpl') {
        smplOffset = dataStart;
        smplSize = dataEnd - dataStart;
      } else {
        pdtaChunks.set(id, { offset: dataStart, size: dataEnd - dataStart });
      }

      pos = dataStart + size + (size % 2);
    }
  };

  walkList(12, buffer.byteLength);

  if (!smplSize || !pdtaChunks.has('phdr') || !pdtaChunks.has('shdr')) {
    throw new Error('SoundFont is missing required sample or preset tables.');
  }

  // Convert raw 16-bit PCM into normalized Float32Array
  const sampleFrameCount = Math.floor(smplSize / 2);
  const pcmData = new Float32Array(sampleFrameCount);
  for (let i = 0; i < sampleFrameCount; i++) {
    pcmData[i] = view.getInt16(smplOffset + i * 2, true) / 32768;
  }

  // Parse shdr (46 bytes each, ends with EOS)
  const shdrChunk = pdtaChunks.get('shdr')!;
  const shdrCount = Math.floor(shdrChunk.size / 46);
  const samples: Sf2SampleHeader[] = [];
  for (let i = 0; i < shdrCount - 1; i++) {
    const o = shdrChunk.offset + i * 46;
    samples.push({
      name: readAscii(view, o, 20),
      start: view.getUint32(o + 20, true),
      end: view.getUint32(o + 24, true),
      startLoop: view.getUint32(o + 28, true),
      endLoop: view.getUint32(o + 32, true),
      sampleRate: view.getUint32(o + 36, true) || 44100,
      originalPitch: view.getUint8(o + 40),
      pitchCorrection: view.getInt8(o + 41),
      sampleLink: view.getUint16(o + 42, true),
      sampleType: view.getUint16(o + 44, true),
    });
  }

  const parseGens = (chunkName: string): RawGen[] => {
    const c = pdtaChunks.get(chunkName);
    if (!c) return [];
    const count = Math.floor(c.size / 4);
    const out: RawGen[] = [];
    for (let i = 0; i < count; i++) {
      const o = c.offset + i * 4;
      out.push({
        oper: view.getUint16(o, true),
        valU16: view.getUint16(o + 2, true),
        valI16: view.getInt16(o + 2, true),
        lo: view.getUint8(o + 2),
        hi: view.getUint8(o + 3),
      });
    }
    return out;
  };

  const parseBags = (chunkName: string): Array<{ genIdx: number }> => {
    const c = pdtaChunks.get(chunkName);
    if (!c) return [];
    const count = Math.floor(c.size / 4);
    const out: Array<{ genIdx: number }> = [];
    for (let i = 0; i < count; i++) {
      const o = c.offset + i * 4;
      out.push({ genIdx: view.getUint16(o, true) });
    }
    return out;
  };

  const igens = parseGens('igen');
  const ibags = parseBags('ibag');
  const pgens = parseGens('pgen');
  const pbags = parseBags('pbag');

  // Parse inst (22 bytes each, last is EOI)
  const instChunk = pdtaChunks.get('inst')!;
  const instCount = Math.floor(instChunk.size / 22);
  const instruments: Sf2Instrument[] = [];

  for (let i = 0; i < instCount - 1; i++) {
    const o = instChunk.offset + i * 22;
    const name = readAscii(view, o, 20);
    const bagStart = view.getUint16(o + 20, true);
    const bagEnd = view.getUint16(o + 20 + 22, true);

    const zones: Sf2Zone[] = [];
    let globalDefaults = makeDefaultZone();

    for (let b = bagStart; b < bagEnd && b + 1 < ibags.length; b++) {
      const gStart = ibags[b].genIdx;
      const gEnd = ibags[b + 1].genIdx;
      const gens = igens.slice(gStart, gEnd);

      if (b === bagStart) {
        const probe = { ...makeDefaultZone() };
        const { hasTarget } = applyGensToZone(gens, probe, 53); // 53 = sampleID
        if (!hasTarget) {
          globalDefaults = probe;
          continue;
        }
      }

      const zone = { ...globalDefaults };
      const { hasTarget } = applyGensToZone(gens, zone, 53);
      if (hasTarget && zone.targetIndex < samples.length) {
        zones.push(zone);
      }
    }

    instruments.push({ name, globalZone: globalDefaults, zones });
  }

  // Parse phdr (38 bytes each, last is EOP)
  const phdrChunk = pdtaChunks.get('phdr')!;
  const phdrCount = Math.floor(phdrChunk.size / 38);
  const presets: Sf2Preset[] = [];
  const presetLookup = new Map<string, Sf2Preset>();

  for (let i = 0; i < phdrCount - 1; i++) {
    const o = phdrChunk.offset + i * 38;
    const name = readAscii(view, o, 20);
    const presetNum = view.getUint16(o + 20, true);
    const bankNum = view.getUint16(o + 22, true);
    const bagStart = view.getUint16(o + 24, true);
    const bagEnd = view.getUint16(o + 24 + 38, true);

    const zones: Sf2Zone[] = [];
    let globalDefaults = makeDefaultZone();

    for (let b = bagStart; b < bagEnd && b + 1 < pbags.length; b++) {
      const gStart = pbags[b].genIdx;
      const gEnd = pbags[b + 1].genIdx;
      const gens = pgens.slice(gStart, gEnd);

      if (b === bagStart) {
        const probe = { ...makeDefaultZone() };
        const { hasTarget } = applyGensToZone(gens, probe, 41); // 41 = instrument
        if (!hasTarget) {
          globalDefaults = probe;
          continue;
        }
      }

      const zone = { ...globalDefaults };
      const { hasTarget } = applyGensToZone(gens, zone, 41);
      if (hasTarget && zone.targetIndex < instruments.length) {
        zones.push(zone);
      }
    }

    const pObj: Sf2Preset = {
      name,
      preset: presetNum,
      bank: bankNum,
      globalZone: globalDefaults,
      zones,
    };
    presets.push(pObj);
    const key = `${bankNum}:${presetNum}`;
    if (!presetLookup.has(key)) {
      presetLookup.set(key, pObj);
    }
  }

  if (presets.length === 0 || samples.length === 0) {
    throw new Error('SoundFont contains no usable presets or audio samples.');
  }

  return {
    name: bankName,
    fileName,
    sampleCount: samples.length,
    presetCount: presets.length,
    pcmData,
    samples,
    instruments,
    presets,
    presetLookup,
    sampleBuffers: new WeakMap(),
  };
}

function getOrCreateSampleBuffer(
  bank: SoundFontBank,
  ctx: AudioContext,
  sampleIndex: number
): AudioBuffer | null {
  let ctxCache = bank.sampleBuffers.get(ctx);
  if (!ctxCache) {
    ctxCache = new Map();
    bank.sampleBuffers.set(ctx, ctxCache);
  }
  const existing = ctxCache.get(sampleIndex);
  if (existing) return existing;

  const sh = bank.samples[sampleIndex];
  if (!sh || sh.end <= sh.start || sh.sampleRate < 4000 || sh.sampleRate > 192000) {
    return null;
  }
  const clampedStart = Math.max(0, sh.start);
  const clampedEnd = Math.min(bank.pcmData.length, sh.end);
  const length = clampedEnd - clampedStart;
  if (length <= 16) return null;

  const audioBuf = ctx.createBuffer(1, length, sh.sampleRate);
  audioBuf.copyToChannel(new Float32Array(bank.pcmData.subarray(clampedStart, clampedEnd)), 0);
  ctxCache.set(sampleIndex, audioBuf);
  return audioBuf;
}

function resolvePreset(bank: SoundFontBank, isDrum: boolean, program: number): Sf2Preset | null {
  const bankNum = isDrum ? 128 : 0;
  return (
    bank.presetLookup.get(`${bankNum}:${program}`) ??
    bank.presetLookup.get(`${bankNum}:0`) ??
    (isDrum ? bank.presetLookup.get('0:0') : undefined) ??
    bank.presets.find((p) => p.bank === bankNum) ??
    bank.presets[0] ??
    null
  );
}

export function playSoundFontNote(
  bank: SoundFontBank,
  ctx: AudioContext,
  destination: AudioNode,
  opts: {
    midi: number;
    velocity: number;
    when: number;
    duration: number;
    isDrum: boolean;
    program: number;
    gainScale: number;
  }
): AudioBufferSourceNode | null {
  const preset = resolvePreset(bank, opts.isDrum, opts.program);
  if (!preset) return null;

  const velByte = Math.max(1, Math.min(127, Math.round(opts.velocity * 127)));
  let chosenInstZone: Sf2Zone | null = null;
  let chosenPresetZone: Sf2Zone | null = null;

  for (const pz of preset.zones) {
    if (
      opts.midi < pz.keyLow ||
      opts.midi > pz.keyHigh ||
      velByte < pz.velLow ||
      velByte > pz.velHigh
    ) {
      continue;
    }
    const inst = bank.instruments[pz.targetIndex];
    if (!inst) continue;

    for (const iz of inst.zones) {
      if (
        opts.midi >= iz.keyLow &&
        opts.midi <= iz.keyHigh &&
        velByte >= iz.velLow &&
        velByte <= iz.velHigh
      ) {
        chosenInstZone = iz;
        chosenPresetZone = pz;
        break;
      }
    }
    if (chosenInstZone) break;
  }

  // Fallback to first playable zone in preset if keyRange missed slightly
  if (!chosenInstZone && preset.zones.length > 0) {
    for (const pz of preset.zones) {
      const inst = bank.instruments[pz.targetIndex];
      if (inst && inst.zones.length > 0) {
        chosenPresetZone = pz;
        chosenInstZone = inst.zones[0];
        break;
      }
    }
  }

  if (!chosenInstZone || !chosenPresetZone) return null;
  const sampleIdx = chosenInstZone.targetIndex;
  const sh = bank.samples[sampleIdx];
  const sampleBuffer = getOrCreateSampleBuffer(bank, ctx, sampleIdx);
  if (!sh || !sampleBuffer) return null;

  const src = ctx.createBufferSource();
  src.buffer = sampleBuffer;

  const rootKey =
    chosenInstZone.overridingRootKey >= 0
      ? chosenInstZone.overridingRootKey
      : sh.originalPitch <= 127
      ? sh.originalPitch
      : 60;
  const scaleTuning = chosenInstZone.scaleTuning / 100;
  const totalSemis =
    (opts.midi - rootKey) * scaleTuning +
    chosenInstZone.coarseTune +
    (chosenInstZone.fineTune + sh.pitchCorrection) / 100;

  const playbackRate = Math.max(0.08, Math.min(8, Math.pow(2, totalSemis / 12)));
  src.playbackRate.setValueAtTime(playbackRate, opts.when);

  const shouldLoop =
    (chosenInstZone.sampleMode === 1 || chosenInstZone.sampleMode === 3) &&
    sh.endLoop > sh.startLoop &&
    sh.startLoop >= sh.start &&
    sh.endLoop <= sh.end;

  if (shouldLoop) {
    src.loop = true;
    src.loopStart = (sh.startLoop - sh.start) / sh.sampleRate;
    src.loopEnd = (sh.endLoop - sh.start) / sh.sampleRate;
  }

  const attenuationGain = Math.pow(
    10,
    -(chosenInstZone.attenuationDb + chosenPresetZone.attenuationDb) / 20
  );
  const peakGain = Math.max(
    0.01,
    Math.min(0.85, opts.velocity * opts.gainScale * attenuationGain)
  );

  const env = ctx.createGain();
  const attack = Math.min(0.15, chosenInstZone.attackSec);
  const release = opts.isDrum ? Math.min(0.28, chosenInstZone.releaseSec) : Math.min(0.35, chosenInstZone.releaseSec);
  const holdEnd = opts.when + Math.max(0.03, opts.duration);
  const sustainVol = Math.max(0.002, peakGain * chosenInstZone.sustainLevel);

  env.gain.setValueAtTime(0.0008, opts.when);
  env.gain.linearRampToValueAtTime(peakGain, opts.when + attack);
  if (holdEnd > opts.when + attack + 0.02) {
    env.gain.exponentialRampToValueAtTime(
      Math.max(0.002, sustainVol),
      Math.min(holdEnd, opts.when + attack + chosenInstZone.holdSec + chosenInstZone.decaySec)
    );
  }
  env.gain.setValueAtTime(sustainVol, holdEnd);
  env.gain.exponentialRampToValueAtTime(0.0005, holdEnd + release);

  if (typeof ctx.createStereoPanner === 'function' && Math.abs(chosenInstZone.pan) > 0.04) {
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(chosenInstZone.pan, opts.when);
    src.connect(env);
    env.connect(panner);
    panner.connect(destination);
  } else {
    src.connect(env);
    env.connect(destination);
  }

  const naturalStop = shouldLoop
    ? holdEnd + release + 0.02
    : Math.min(holdEnd + release + 0.02, opts.when + sampleBuffer.duration / playbackRate + 0.02);

  src.start(opts.when);
  src.stop(Math.max(opts.when + 0.03, naturalStop));
  return src;
}
