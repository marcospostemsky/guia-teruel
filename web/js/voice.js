// Voz del sistema (Web Speech API). En iOS la primera frase tiene que salir de un toque.
const synth = window.speechSynthesis;
let voice = null;
let lang = 'es';
let unlocked = false;
let pending = [];

function pickVoice() {
  const voices = synth.getVoices().filter(v => v.lang.toLowerCase().startsWith(lang));
  const score = v => (/premium|enhanced|mejorada/i.test(v.name + v.voiceURI) ? 4 : 0) +
    (/es[-_]ES|en[-_]GB/i.test(v.lang) ? 2 : 0) + (v.localService ? 1 : 0);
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
export function say(text, { interrupt = false, turn = false } = {}) {
  if (!synth) return;
  if (interrupt) stop();
  // El punto corta la frase solo si después hay un espacio (no en "1.5").
  for (const part of text.match(/.+?(?:[.!?]+(?=\s|$)|$)/gs) || [text]) {
    const u = new SpeechSynthesisUtterance(part.trim());
    u.lang = voice?.lang || (lang === 'en' ? 'en-GB' : 'es-ES');
    if (voice) u.voice = voice;
    u.rate = 0.98;
    u.onend = u.onerror = () => { pending = pending.filter(x => x !== u); };
    u.turn = turn;
    pending.push(u);
    synth.speak(u);
  }
}

export function stop() {
  pending = [];
  synth?.cancel();
}

export function setLang(code) {
  lang = code;
  if (synth) pickVoice();
}

/** Un giro no puede esperar: se dice ya y después se retoma lo que se estaba contando. */
export function urgent(text) {
  // Un giro anterior ya quedó viejo: no se repite.
  const rest = pending.filter(u => !u.turn).map(u => u.text);
  stop();
  say(text, { turn: true });
  for (const t of rest) say(t);
}
