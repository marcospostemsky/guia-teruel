// Voz del sistema (Web Speech API). En iOS la primera frase tiene que salir de un toque.
const synth = window.speechSynthesis;
let voice = null;
let lang = 'es';
let unlocked = false;
let pending = [];
let timer = 0;
let problem = null;

/** Se llama cuando el teléfono no llega a empezar a hablar. */
export const onProblem = fn => { problem = fn; };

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

function enqueue(parts, turn) {
  for (const text of parts) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang || (lang === 'en' ? 'en-GB' : 'es-ES');
    if (voice) u.voice = voice;
    u.rate = 0.98;
    u.turn = turn;
    const done = () => { pending = pending.filter(x => x !== u); };
    u.onstart = () => clearTimeout(timer);
    u.onend = () => { clearTimeout(timer); done(); };
    u.onerror = e => {
      done();
      if (e.error === 'not-allowed' || e.error === 'synthesis-failed') problem?.();
    };
    pending.push(u);
    synth.speak(u);
  }
}

/* Si no arranca, se reintenta con la voz por defecto del teléfono; si tampoco, se avisa. */
function watchStart(retried) {
  clearTimeout(timer);
  const first = pending[0];
  timer = setTimeout(() => {
    if (!pending.includes(first) || document.hidden) return;
    const parts = pending.map(u => u.text), turn = first.turn;
    stop();
    if (retried) return problem?.();
    voice = null;
    enqueue(parts, turn);
    watchStart(true);
  }, 3000);
}

/** Habla frase por frase (iOS y Chrome cortan los textos largos). */
export function say(text, { interrupt = false, turn = false } = {}) {
  if (!synth) return;
  unlocked = true;
  if (interrupt) stop();
  // iOS puede dejar la voz en pausa al volver de segundo plano.
  synth.resume?.();
  // Que suene aunque el iPhone esté en silencio, donde el navegador lo permite.
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  const idle = !pending.length;
  // El punto corta la frase solo si después hay un espacio (no en "1.5").
  const parts = text.match(/.+?(?:[.!?]+(?=\s|$)|$)/gs) || [text];
  enqueue(parts.map(p => p.trim()).filter(Boolean), turn);
  if (idle) watchStart(false);
}

export function stop() {
  clearTimeout(timer);
  pending = [];
  if (synth && (synth.speaking || synth.pending || synth.paused)) synth.cancel();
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
