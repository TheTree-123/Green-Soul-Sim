import { Midi } from '@tonejs/midi';
import { MidiNoteEvent, ParsedSong, ParsedTrack } from '../types/game';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function midiToName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

// Compute multiple complementary lead tracks so silent sections in one instrument
// are automatically covered by other melodic/harmonic tracks.
function computeRecommendedLeads(tracks: ParsedTrack[], duration: number): {
  primary: number;
  leads: number[];
  secondary: number | null;
} {
  const melodicCandidates = tracks
    .map((t) => {
      const pitchSpread = t.maxPitch - t.minPitch;
      const drumPenalty = t.isDrum ? 0.08 : 1;
      const pitchWeight = t.avgPitch >= 52 && t.avgPitch <= 90 ? 1.35 : 0.9;
      const score = t.noteCount * (1 + pitchSpread * 0.03) * drumPenalty * pitchWeight;
      return { track: t, score };
    })
    .sort((a, b) => b.score - a.score);

  const primary = melodicCandidates[0]?.track.index ?? 0;
  const leads: number[] = [primary];

  // Bucket song into 1-second windows and find windows uncovered by current leads
  const totalBuckets = Math.max(1, Math.ceil(duration));
  const covered = new Uint8Array(totalBuckets);

  const markCovered = (track: ParsedTrack) => {
    for (const n of track.notes) {
      const b = Math.min(totalBuckets - 1, Math.max(0, Math.floor(n.time)));
      covered[b] = 1;
    }
  };

  if (tracks[primary]) {
    markCovered(tracks[primary]);
  }

  // Greedily add up to 2 more non-drum tracks (or any track if few) that fill empty gaps
  for (const candidate of melodicCandidates.slice(1)) {
    if (leads.length >= 3) break;
    if (candidate.track.isDrum && melodicCandidates.some((c) => !c.track.isDrum)) continue;

    let newlyCovered = 0;
    for (const n of candidate.track.notes) {
      const b = Math.min(totalBuckets - 1, Math.max(0, Math.floor(n.time)));
      if (!covered[b]) newlyCovered++;
    }

    // Include if it fills >= 3 uncovered seconds OR covers at least 15% of remaining silence
    if (newlyCovered >= 3 || (candidate.track.noteCount >= 16 && newlyCovered >= 1)) {
      leads.push(candidate.track.index);
      markCovered(candidate.track);
    }
  }

  // If still only 1 track and there is another melodic track with solid activity, include top 2
  if (leads.length === 1 && melodicCandidates.length > 1 && !melodicCandidates[1].track.isDrum) {
    leads.push(melodicCandidates[1].track.index);
  }

  const secondary =
    melodicCandidates.find((c) => c.track.index !== primary)?.track.index ?? null;

  return { primary, leads, secondary };
}

export function parseMidiBuffer(buffer: ArrayBuffer, fileName: string): ParsedSong {
  const midi = new Midi(buffer);
  const cleanTitle =
    fileName.replace(/\.(mid|midi)$/i, '').replace(/[_-]+/g, ' ').trim() || 'Untitled MIDI';

  const bpm =
    midi.header.tempos && midi.header.tempos.length > 0
      ? Math.round(midi.header.tempos[0].bpm)
      : 120;

  const tracks: ParsedTrack[] = [];

  midi.tracks.forEach((track, idx) => {
    if (!track.notes || track.notes.length === 0) return;

    const isDrum = track.channel === 9 || /drum|perc/i.test(track.name || '');
    const program =
      typeof track.instrument?.number === 'number' ? track.instrument.number : 0;
    const notes: MidiNoteEvent[] = track.notes
      .map((n) => ({
        midi: n.midi,
        name: n.name || midiToName(n.midi),
        time: Math.max(0, n.time),
        duration: Math.max(0.05, n.duration),
        velocity: Math.min(1, Math.max(0.15, n.velocity)),
        trackIndex: idx,
        isDrum,
        program,
      }))
      .sort((a, b) => a.time - b.time);

    if (notes.length === 0) return;

    let sum = 0;
    let minPitch = 127;
    let maxPitch = 0;
    for (const n of notes) {
      sum += n.midi;
      if (n.midi < minPitch) minPitch = n.midi;
      if (n.midi > maxPitch) maxPitch = n.midi;
    }

    tracks.push({
      index: tracks.length,
      name: track.name?.trim() || (isDrum ? 'Percussion Track' : `Track ${tracks.length + 1}`),
      instrument: track.instrument?.name || (isDrum ? 'Drums' : 'Synth'),
      program,
      channel: track.channel,
      isDrum,
      noteCount: notes.length,
      avgPitch: Math.round(sum / notes.length),
      minPitch,
      maxPitch,
      notes,
    });
  });

  if (tracks.length === 0) {
    throw new Error('This MIDI file contains no playable note events.');
  }

  tracks.forEach((t, newIdx) => {
    t.index = newIdx;
    for (const n of t.notes) {
      n.trackIndex = newIdx;
    }
  });

  const duration = Math.max(
    midi.duration || 0,
    ...tracks.flatMap((t) =>
      t.notes.length > 0
        ? [t.notes[t.notes.length - 1].time + t.notes[t.notes.length - 1].duration]
        : [0]
    )
  );

  const { primary, leads, secondary } = computeRecommendedLeads(tracks, duration);
  const rawCopy = new Uint8Array(buffer.slice(0));

  return {
    id: `midi-${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.round(duration * 10)}`,
    title: cleanTitle,
    source: 'midi',
    bpm: Math.max(40, Math.min(300, bpm)),
    duration: duration + 1.5,
    tracks,
    recommendedTrackIndex: primary,
    recommendedLeadTracks: leads,
    secondaryTrackIndex: secondary,
    originalFileName: fileName,
    rawMidiData: rawCopy,
  };
}
