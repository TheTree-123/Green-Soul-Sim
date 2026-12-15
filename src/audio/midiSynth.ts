import {
  HitSoundStyle,
  MidiNoteEvent,
  ParsedSong,
  SynthPreset,
  TrackAudioMix,
} from '../types/game';
import { playSoundFontNote, SoundFontBank } from './soundfont';

interface ScheduledEvent {
  note: MidiNoteEvent;
  isMelodyTrack: boolean;
}

export class MidiAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private song: ParsedSong | null = null;
  private events: ScheduledEvent[] = [];
  private nextEventIdx = 0;

  private isPlaying = false;
  private isPaused = false;
  private songStartCtxTime = 0; // AudioContext time when songTime === 0
  private pausedSongTime = 0;
  private schedulerTimer: number | null = null;

  private synthPreset: SynthPreset = 'chiptune';
  private soundFontBank: SoundFontBank | null = null;
  private musicVolume = 0.72;
  private sfxVolume = 0.75;
  private tempoMultiplier = 1.0;
  private mutedTracks = new Set<number>();
  private trackMix: Record<number, TrackAudioMix> = {};
  private activeOscillators = new Set<AudioScheduledSourceNode>();

  private isMenuPreview = false;
  private menuSongId: string | null = null;
  private snippetDuckUntil = 0;

  public setSoundFont(bank: SoundFontBank | null): void {
    this.soundFontBank = bank;
  }

  public getSoundFont(): SoundFontBank | null {
    return this.soundFontBank;
  }

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.musicGain.gain.value = this.musicVolume;
      this.sfxGain.gain.value = this.sfxVolume;

      // Subtle master compressor to prevent clipping on dense MIDI chords
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.15;

      this.musicGain.connect(compressor);
      this.sfxGain.connect(compressor);
      compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 0.5;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public setConfig(opts: {
    preset?: SynthPreset;
    musicVolume?: number;
    sfxVolume?: number;
    mutedTracks?: Set<number>;
    trackMix?: Record<number, TrackAudioMix>;
  }): void {
    if (opts.preset) this.synthPreset = opts.preset;
    if (typeof opts.musicVolume === 'number') {
      this.musicVolume = opts.musicVolume;
      if (this.musicGain && this.ctx) {
        this.musicGain.gain.setTargetAtTime(this.musicVolume, this.ctx.currentTime, 0.02);
      }
    }
    if (typeof opts.sfxVolume === 'number') {
      this.sfxVolume = opts.sfxVolume;
      if (this.sfxGain && this.ctx) {
        this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.02);
      }
    }
    if (opts.mutedTracks) {
      this.mutedTracks = new Set(opts.mutedTracks);
    }
    if (opts.trackMix !== undefined) {
      this.trackMix = { ...opts.trackMix };
    }
  }

  private getTrackMixMultiplier(trackIndex: number): number {
    if (this.mutedTracks.has(trackIndex)) return 0;
    const mix = this.trackMix[trackIndex];
    if (!mix) return 1;
    if (mix.muted) return 0;
    return Math.max(0, Math.min(1.5, mix.volume));
  }

  public startSong(
    song: ParsedSong,
    leadTrackIndices: number[],
    leadInSeconds = 1.6,
    tempoMultiplier = 1.0
  ): void {
    this.stop();
    const ctx = this.ensureContext();
    this.song = song;
    this.isMenuPreview = false;
    this.menuSongId = null;
    this.tempoMultiplier = Math.max(0.5, Math.min(2.5, tempoMultiplier));
    const leadSet = new Set(leadTrackIndices);

    const allEvents: ScheduledEvent[] = [];
    for (const track of song.tracks) {
      for (const note of track.notes) {
        allEvents.push({
          note,
          isMelodyTrack: leadSet.has(track.index),
        });
      }
    }
    allEvents.sort((a, b) => a.note.time - b.note.time);

    this.events = allEvents;
    this.nextEventIdx = 0;
    this.isPlaying = true;
    this.isPaused = false;
    this.songStartCtxTime = ctx.currentTime + leadInSeconds;

    this.schedulerTimer = window.setInterval(() => this.tickScheduler(), 25);
    this.tickScheduler();
  }

  public startMenuPreview(
    song: ParsedSong,
    leadTrackIndices: number[],
    tempoMultiplier = 1.0
  ): void {
    const leadSet = new Set(leadTrackIndices);
    const clampedTempo = Math.max(0.5, Math.min(2.0, tempoMultiplier));

    // Keep playback position seamless if already previewing this song
    if (this.isPlaying && this.isMenuPreview && this.menuSongId === song.id) {
      this.tempoMultiplier = clampedTempo;
      for (const ev of this.events) {
        ev.isMelodyTrack = leadSet.has(ev.note.trackIndex);
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    this.stop();
    const ctx = this.ensureContext();
    this.song = song;
    this.isMenuPreview = true;
    this.menuSongId = song.id;
    this.tempoMultiplier = clampedTempo;

    const allEvents: ScheduledEvent[] = [];
    for (const track of song.tracks) {
      if (track.isDrum || track.channel === 9) continue;
      for (const note of track.notes) {
        if (note.isDrum) continue;
        allEvents.push({
          note,
          isMelodyTrack: leadSet.has(track.index),
        });
      }
    }
    allEvents.sort((a, b) => a.note.time - b.note.time);

    if (allEvents.length === 0) {
      this.isMenuPreview = false;
      this.menuSongId = null;
      return;
    }

    this.events = allEvents;
    this.nextEventIdx = 0;
    this.isPlaying = true;
    this.isPaused = false;
    this.songStartCtxTime = ctx.currentTime + 0.14;

    this.schedulerTimer = window.setInterval(() => this.tickScheduler(), 30);
    this.tickScheduler();
  }

  public stopMenuPreview(): void {
    if (this.isMenuPreview) {
      this.stop();
    }
  }

  public unlockIfNeeded(): void {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => {
        if (this.ctx && this.isPlaying && this.isMenuPreview && this.nextEventIdx === 0) {
          this.songStartCtxTime = this.ctx.currentTime + 0.1;
          this.tickScheduler();
        }
      });
    }
  }

  public pause(): void {
    if (!this.isPlaying || this.isPaused || !this.ctx) return;
    this.pausedSongTime = this.getSongTime();
    this.isPaused = true;
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.stopActiveVoices();
  }

  public resume(): void {
    if (!this.isPlaying || !this.isPaused) return;
    const ctx = this.ensureContext();
    this.songStartCtxTime = ctx.currentTime - this.pausedSongTime / this.tempoMultiplier;
    this.isPaused = false;
    while (
      this.nextEventIdx < this.events.length &&
      this.events[this.nextEventIdx].note.time < this.pausedSongTime - 0.02
    ) {
      this.nextEventIdx++;
    }
    this.schedulerTimer = window.setInterval(() => this.tickScheduler(), 25);
    this.tickScheduler();
  }

  public stop(): void {
    this.isPlaying = false;
    this.isPaused = false;
    this.isMenuPreview = false;
    this.menuSongId = null;
    this.snippetDuckUntil = 0;
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.stopActiveVoices();
    this.events = [];
    this.nextEventIdx = 0;
  }

  private stopActiveVoices(): void {
    const now = this.ctx?.currentTime ?? 0;
    this.activeOscillators.forEach((osc) => {
      try {
        osc.stop(now + 0.01);
      } catch {
        // Ignore already stopped oscillators
      }
    });
    this.activeOscillators.clear();
  }

  public getSongTime(): number {
    if (!this.ctx) return 0;
    if (this.isPaused) return this.pausedSongTime;
    if (!this.isPlaying) return 0;
    return (this.ctx.currentTime - this.songStartCtxTime) * this.tempoMultiplier;
  }

  public previewTrackSnippet(song: ParsedSong, trackIndex: number): void {
    const ctx = this.ensureContext();
    const track = song.tracks[trackIndex];
    if (!track || track.notes.length === 0) return;

    if (this.isMenuPreview) {
      this.stopActiveVoices();
      this.snippetDuckUntil = ctx.currentTime + 3.1;
    }

    const snippetNotes = track.notes.slice(0, 12);
    const firstTime = snippetNotes[0].time;
    const now = ctx.currentTime + 0.04;
    const mix = this.trackMix[trackIndex];
    const auditionScale =
      mix && mix.volume > 0.001 ? Math.min(1.5, mix.volume) : 1.0;

    for (const n of snippetNotes) {
      const rel = n.time - firstTime;
      if (rel > 3.0) break;
      this.scheduleMidiNote(n, now + rel, true, 1.0, auditionScale);
    }
  }

  private tickScheduler(): void {
    if (!this.ctx || !this.isPlaying || this.isPaused) return;
    if (this.ctx.state === 'suspended') return;

    const lookahead = 0.16;
    const songHorizon = this.getSongTime() + lookahead * this.tempoMultiplier;
    const isDucked = this.isMenuPreview && this.ctx.currentTime < this.snippetDuckUntil;
    const baseVelScale = this.isMenuPreview ? 0.22 : 1.0;

    while (
      this.nextEventIdx < this.events.length &&
      this.events[this.nextEventIdx].note.time <= songHorizon
    ) {
      const ev = this.events[this.nextEventIdx];
      this.nextEventIdx++;

      if (this.isMenuPreview && ev.note.isDrum) continue;
      if (isDucked) continue;
      const trackMult = this.getTrackMixMultiplier(ev.note.trackIndex);
      if (trackMult <= 0.001) continue;

      const playAt = this.songStartCtxTime + ev.note.time / this.tempoMultiplier;
      if (playAt >= this.ctx.currentTime - 0.03) {
        this.scheduleMidiNote(
          ev.note,
          Math.max(this.ctx.currentTime, playAt),
          ev.isMelodyTrack,
          this.tempoMultiplier,
          baseVelScale * trackMult
        );
      }
    }

    if (
      this.isMenuPreview &&
      this.song &&
      this.events.length > 0 &&
      this.nextEventIdx >= this.events.length &&
      this.getSongTime() >= Math.max(1.5, this.song.duration) + 0.8
    ) {
      this.nextEventIdx = 0;
      this.songStartCtxTime = this.ctx.currentTime + 0.35;
    }
  }

  private midiToFreq(midi: number): number {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  private scheduleMidiNote(
    note: MidiNoteEvent,
    when: number,
    isLead: boolean,
    tempoMult = 1.0,
    velScale = 1.0
  ): void {
    if (!this.ctx || !this.musicGain) return;

    const dur = Math.min(1.6, Math.max(0.05, note.duration / tempoMult));

    if (this.synthPreset === 'soundfont' && this.soundFontBank) {
      if (note.isDrum && this.isMenuPreview) return;
      const program =
        typeof note.program === 'number'
          ? note.program
          : this.song?.tracks[note.trackIndex]?.program ?? 0;
      const gainScale = (isLead ? 0.34 : 0.24) * velScale;
      const sfVoice = playSoundFontNote(this.soundFontBank, this.ctx, this.musicGain, {
        midi: note.midi,
        velocity: note.velocity,
        when,
        duration: dur,
        isDrum: note.isDrum,
        program,
        gainScale,
      });
      if (sfVoice) {
        this.trackVoice(sfVoice);
        return;
      }
    }

    if (note.isDrum) {
      if (this.isMenuPreview) return;
      this.scheduleDrum(note.midi, when, note.velocity * velScale);
      return;
    }

    const freq = this.midiToFreq(note.midi);
    const vel = Math.max(0.002, note.velocity * (isLead ? 0.22 : 0.13) * velScale);
    const cutoffScale = this.isMenuPreview ? 0.68 : 1.0;

    const env = this.ctx.createGain();
    env.connect(this.musicGain);

    const osc = this.ctx.createOscillator();
    osc.frequency.setValueAtTime(freq, when);

    if (this.synthPreset === 'chiptune' || this.synthPreset === 'soundfont') {
      if (note.midi < 52) {
        osc.type = 'triangle';
        env.gain.setValueAtTime(0.001, when);
        env.gain.linearRampToValueAtTime(vel * 1.4, when + 0.008);
        env.gain.exponentialRampToValueAtTime(0.001, when + dur + 0.04);
      } else {
        osc.type = isLead ? 'square' : 'sawtooth';
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime((isLead ? 3600 : 2100) * cutoffScale, when);
        osc.disconnect();
        osc.connect(filter);
        filter.connect(env);

        env.gain.setValueAtTime(0.001, when);
        env.gain.linearRampToValueAtTime(vel * 0.78, when + 0.006);
        env.gain.exponentialRampToValueAtTime(Math.max(0.0012, vel * 0.45), when + dur * 0.7);
        env.gain.exponentialRampToValueAtTime(0.001, when + dur + 0.05);
        osc.start(when);
        osc.stop(when + dur + 0.06);
        this.trackVoice(osc);
        return;
      }
    } else if (this.synthPreset === 'synthwave') {
      osc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(isLead ? 2800 : 1200, when);
      filter.frequency.exponentialRampToValueAtTime(550, when + dur);
      osc.connect(filter);
      filter.connect(env);

      env.gain.setValueAtTime(0.001, when);
      env.gain.linearRampToValueAtTime(vel, when + 0.015);
      env.gain.exponentialRampToValueAtTime(0.001, when + dur + 0.12);
      osc.start(when);
      osc.stop(when + dur + 0.14);
      this.trackVoice(osc);
      return;
    } else if (this.synthPreset === 'piano') {
      osc.type = 'triangle';
      env.gain.setValueAtTime(0.001, when);
      env.gain.linearRampToValueAtTime(vel * 1.25, when + 0.005);
      env.gain.exponentialRampToValueAtTime(0.001, when + Math.min(1.1, dur + 0.25));
    } else {
      // musicbox
      osc.type = 'sine';
      env.gain.setValueAtTime(0.001, when);
      env.gain.linearRampToValueAtTime(vel * 1.3, when + 0.003);
      env.gain.exponentialRampToValueAtTime(0.001, when + Math.min(0.9, dur + 0.35));
    }

    osc.connect(env);
    osc.start(when);
    osc.stop(when + dur + 0.15);
    this.trackVoice(osc);
  }

  private trackVoice(voice: AudioScheduledSourceNode): void {
    this.activeOscillators.add(voice);
    voice.onended = () => {
      this.activeOscillators.delete(voice);
    };
  }

  private scheduleDrum(midi: number, when: number, velocity: number): void {
    if (!this.ctx || !this.musicGain) return;
    const vol = velocity * 0.22;

    if (midi === 35 || midi === 36) {
      // Kick
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, when);
      osc.frequency.exponentialRampToValueAtTime(42, when + 0.11);
      gain.gain.setValueAtTime(vol * 1.5, when);
      gain.gain.exponentialRampToValueAtTime(0.001, when + 0.13);
      osc.connect(gain);
      gain.connect(this.musicGain);
      osc.start(when);
      osc.stop(when + 0.14);
      this.trackVoice(osc);
    } else if (midi === 38 || midi === 40) {
      // Snare (noise burst + low body)
      if (this.noiseBuffer) {
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.setValueAtTime(900, when);
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(vol * 0.9, when);
        gain.gain.exponentialRampToValueAtTime(0.001, when + 0.11);
        noise.connect(filter);
        filter.connect(gain);
        gain.connect(this.musicGain);
        noise.start(when);
        noise.stop(when + 0.12);
      }
    } else if (this.noiseBuffer) {
      // Hi-hat / cymbal
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(5200, when);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(vol * 0.45, when);
      gain.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      noise.start(when);
      noise.stop(when + 0.06);
    }
  }

  public playShieldBlock(perfect: boolean, style: HitSoundStyle): void {
    if (style === 'silent') return;
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const now = ctx.currentTime;

    if (style === 'clank') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(perfect ? 1046 : 784, now);
      osc.frequency.exponentialRampToValueAtTime(perfect ? 1568 : 988, now + 0.045);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.07);
    } else if (style === 'percussion') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(perfect ? 620 : 480, now);
      osc.frequency.exponentialRampToValueAtTime(160, now + 0.04);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.05);
    } else {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(perfect ? 1318 : 987, now);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.075);
    }
  }

  public playSoulDamage(): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(170, now);
    osc.frequency.linearRampToValueAtTime(65, now + 0.16);
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  public playShellBounce(bouncesLeft: number, style: HitSoundStyle): void {
    if (style === 'silent') return;
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = style === 'clank' ? 'triangle' : 'sine';
    const baseFreq = bouncesLeft > 1 ? 520 : 680;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.48, now + 0.055);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.07);
  }
}

export const midiAudio = new MidiAudioEngine();
