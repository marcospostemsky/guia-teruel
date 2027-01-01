// Voz del sistema (Web Speech API). En iOS la primera frase tiene que salir de un toque.
const synth = window.speechSynthesis;
let voice = null;
let unlocked = false;
let pending = [];

function pickVoice() {
  const voices = synth.getVoices().filter(v => /^es/i.test(v.lang));
  const score = v => (/premium|enhanced|mejorada/i.test(v.name + v.voiceURI) ? 4 : 0) +
    (/es[-_]ES/i.test(v.lang) ? 2 : 0) + (v.localService ? 1 : 0);
  voice = voices.sort((a, b) => score(b) - score(a))[0] || null;
}
if (synth) {
  pickVoice();
  synth.addEventListener?.('voiceschanged', pickVoice);
}

export const available = Boolean(synth);
export const speaking = () => Boolean(synth?.speaking);

export function unlock() {
  if (!synth || unlocked) return;
  unlocked = true;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  synth.speak(u);
}

/** Habla frase por frase (iOS y Chrome cortan los textos largos). */
export function say(text, { interrupt = false } = {}) {
  if (!synth) return;
  if (interrupt) stop();
  for (const part of text.match(/[^.!?]+[.!?]*/g) || [text]) {
    const u = new SpeechSynthesisUtterance(part.trim());
    u.lang = voice?.lang || 'es-ES';
    if (voice) u.voice = voice;
    u.rate = 0.98;
    u.onend = u.onerror = () => { pending = pending.filter(x => x !== u); };
    pending.push(u);
    synth.speak(u);
  }
}

export function stop() {
  pending = [];
  synth?.cancel();
}
