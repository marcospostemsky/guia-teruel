import { fmtDist } from './geo.js';

const FOV = 55; // campo visual horizontal aproximado, en grados
const rel = (brg, heading) => ((brg - heading + 540) % 360) - 180;

/** Vista de cámara: señala en qué dirección queda cada lugar usando GPS y brújula (no reconoce imágenes). */
export class CameraView {
  constructor(root, { scene, onPick }) {
    this.root = root;
    this.video = root.querySelector('video');
    this.marks = root.querySelector('.marks');
    this.scene = scene;
    this.onPick = onPick;
    this.heading = null;
    root.querySelector('.close').addEventListener('click', e => { e.stopPropagation(); this.close(); });
  }

  setHeading(deg) { this.heading = deg; }

  async open() {
    this.root.hidden = false;
    this.failed = '';
    this.timer = setInterval(() => this.draw(), 200);
    this.draw();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (this.root.hidden) return stream.getTracks().forEach(t => t.stop());
      this.video.srcObject = stream;
      await this.video.play();
    } catch {
      this.failed = 'No pude abrir la cámara. Revisá el permiso en Ajustes. La flecha sigue funcionando.';
    }
  }

  close() {
    clearInterval(this.timer);
    this.video.srcObject?.getTracks().forEach(t => t.stop());
    this.video.srcObject = null;
    this.root.hidden = true;
  }

  draw() {
    const { places = [], goal, message } = this.scene();
    const text = this.root.querySelector('.guide b'), sub = this.root.querySelector('.guide small');
    const arrow = this.root.querySelector('.guide svg');
    const ready = goal && this.heading !== null;
    arrow.style.display = ready ? '' : 'none';
    text.textContent = message || (this.heading === null ? 'Esperando la brújula: mové el teléfono en forma de ocho.' : goal.text);
    let hint = '';
    if (ready) {
      const a = rel(goal.brg, this.heading);
      arrow.style.transform = `rotate(${a}deg)`;
      hint = `${fmtDist(goal.d)} · ${Math.abs(a) < 20 ? 'seguí derecho' : Math.abs(a) > 140 ? 'date vuelta' : a > 0 ? 'girá a la derecha' : 'girá a la izquierda'}`;
    }
    sub.textContent = this.failed || hint;
    this.place(ready ? places : []);
  }

  place(places) {
    const width = this.root.clientWidth;
    const visible = places.map(p => ({ ...p, a: rel(p.brg, this.heading) }))
      .filter(p => Math.abs(p.a) < FOV / 2).sort((a, b) => a.d - b.d).slice(0, 5);
    const keys = new Set(visible.map(p => p.kind + p.name));
    for (const el of [...this.marks.children]) if (!keys.has(el.dataset.key)) el.remove();
    let top = 90;
    visible.forEach(p => {
      const key = p.kind + p.name;
      // Se reutiliza el botón para que un toque no se pierda entre un dibujo y el siguiente.
      let el = [...this.marks.children].find(m => m.dataset.key === key);
      if (!el) {
        el = document.createElement('button');
        el.dataset.key = key;
        el.className = `mark ${p.kind}`;
        el.append(document.createElement('b'), document.createElement('small'));
        this.marks.append(el);
      }
      el.onclick = p.kind === 'curio' ? e => { e.stopPropagation(); this.onPick(p); } : null;
      el.children[0].textContent = p.name;
      el.children[1].textContent = fmtDist(p.d) + (p.kind === 'curio' ? ' · tocá para saber' : '');
      // Entero dentro de la pantalla y sin pisar al de arriba.
      const half = el.offsetWidth / 2 + 6;
      const x = width / 2 + (p.a / (FOV / 2)) * (width / 2);
      el.style.left = `${Math.max(half, Math.min(width - half, x))}px`;
      el.style.top = `${top}px`;
      top += el.offsetHeight + 8;
    });
  }
}
