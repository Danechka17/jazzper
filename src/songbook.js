// Song Forest: a few old tunes whose copyright has run out (traditional melodies, Beethoven, and
// "Good Morning to All", the tune of Happy Birthday), entered here note by note for Jazzper. Only
// the melody line, so they are free to sing, share and ship. Any other song: the singer adds its
// notes as a MIDI file.
// Each note: [beats, length in beats, MIDI note]; one beat lasts 60 / bpm seconds. The key does
// not matter: what you sing is matched to the melody in your own key, octave and tempo.
'use strict';

const C4 = 60, D4 = 62, E4 = 64, F4 = 65, Fs4 = 66, G4 = 67, Gs4 = 68, A4 = 69, B4 = 71, C5 = 72, D5 = 74, E5 = 76, F5 = 77, G3 = 55, G5 = 79;

// Durations in a row → [start, length, note].
function seq(bpm, pairs) {
    let b = 0;
    const out = [];
    for (const [m, d] of pairs) { if (m != null) out.push([+(b * 60 / bpm).toFixed(3), +(d * 60 / bpm * 0.92).toFixed(3), m]); b += d; }
    return out;
}

const SONGS = [
    {
        id: 'ode', title: 'Ode to Joy', part: 'first verse', by: 'Beethoven, 1824',
        notes: seq(100, [
            [E4, 1], [E4, 1], [F4, 1], [G4, 1], [G4, 1], [F4, 1], [E4, 1], [D4, 1], [C4, 1], [C4, 1], [D4, 1], [E4, 1], [E4, 1.5], [D4, 0.5], [D4, 2],
            [E4, 1], [E4, 1], [F4, 1], [G4, 1], [G4, 1], [F4, 1], [E4, 1], [D4, 1], [C4, 1], [C4, 1], [D4, 1], [E4, 1], [D4, 1.5], [C4, 0.5], [C4, 2],
        ]),
    },
    {
        id: 'jacques', title: 'Frère Jacques', part: 'whole song', by: 'traditional',
        notes: seq(104, [
            [C4, 1], [D4, 1], [E4, 1], [C4, 1], [C4, 1], [D4, 1], [E4, 1], [C4, 1],
            [E4, 1], [F4, 1], [G4, 2], [E4, 1], [F4, 1], [G4, 2],
            [G4, 0.5], [A4, 0.5], [G4, 0.5], [F4, 0.5], [E4, 1], [C4, 1], [G4, 0.5], [A4, 0.5], [G4, 0.5], [F4, 0.5], [E4, 1], [C4, 1],
            [C4, 1], [G3, 1], [C4, 2], [C4, 1], [G3, 1], [C4, 2],
        ]),
    },
    {
        id: 'twinkle', title: 'Twinkle, Twinkle, Little Star', part: 'whole song', by: 'traditional',
        notes: seq(92, [
            [C4, 1], [C4, 1], [G4, 1], [G4, 1], [A4, 1], [A4, 1], [G4, 2], [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 1], [D4, 1], [C4, 2],
            [G4, 1], [G4, 1], [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 2], [G4, 1], [G4, 1], [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 2],
            [C4, 1], [C4, 1], [G4, 1], [G4, 1], [A4, 1], [A4, 1], [G4, 2], [F4, 1], [F4, 1], [E4, 1], [E4, 1], [D4, 1], [D4, 1], [C4, 2],
        ]),
    },
    {
        id: 'grace', title: 'Amazing Grace', part: 'first two lines', by: 'traditional (New Britain)',
        notes: seq(84, [
            [D4, 1], [G4, 2], [B4, 0.5], [G4, 0.5], [B4, 2], [A4, 1], [G4, 2], [E4, 1], [D4, 2],
            [D4, 1], [G4, 2], [B4, 0.5], [G4, 0.5], [B4, 2], [A4, 1], [D5, 3],
        ]),
    },
    {
        id: 'greensleeves', title: 'Greensleeves', part: 'first verse', by: 'traditional',
        notes: seq(160, [
            [A4, 1], [C5, 2], [D5, 1], [E5, 1.5], [F5, 0.5], [E5, 1], [D5, 2], [B4, 1], [G4, 1.5], [A4, 0.5], [B4, 1],
            [C5, 2], [A4, 1], [A4, 1.5], [Gs4, 0.5], [A4, 1], [B4, 2], [Gs4, 1], [E4, 2], [A4, 1],
            [C5, 2], [D5, 1], [E5, 1.5], [F5, 0.5], [E5, 1], [D5, 2], [B4, 1], [G4, 1.5], [A4, 0.5], [B4, 1],
            [C5, 1.5], [B4, 0.5], [A4, 1], [Gs4, 1.5], [Fs4, 0.5], [Gs4, 1], [A4, 3],
        ]),
    },
    {
        id: 'birthday', title: 'Happy Birthday', part: 'whole song', by: 'Hill sisters, 1893',
        notes: seq(96, [
            [G4, 0.75], [G4, 0.25], [A4, 1], [G4, 1], [C5, 1], [B4, 2],
            [G4, 0.75], [G4, 0.25], [A4, 1], [G4, 1], [D5, 1], [C5, 2],
            [G4, 0.75], [G4, 0.25], [G5, 1], [E5, 1], [C5, 1], [B4, 1], [A4, 1],
            [F5, 0.75], [F5, 0.25], [E5, 1], [C5, 1], [D5, 1], [C5, 2],
        ]),
    },
];

// The melody in the form a loaded MIDI file is kept in (data.melodies[key]).
const asMelody = (s) => ({ file: `Jazzper songbook · ${s.title}`, songbook: s.id, track: 0, tracks: [{ name: 'Melody', notes: s.notes.map((n) => [...n]) }] });

module.exports = { SONGS, asMelody, seq };
