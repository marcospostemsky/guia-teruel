// Brújula del teléfono. En iOS hay que pedir permiso desde un toque.
let listening = false;
let got = false;
let smooth = null;

export const active = () => got;

export async function start(onHeading) {
  if (listening || !window.DeviceOrientationEvent) return;
  listening = true;
  try {
    if (typeof DeviceOrientationEvent.requestPermission === 'function' &&
        await DeviceOrientationEvent.requestPermission() !== 'granted') {
      listening = false;
      return;
    }
  } catch {
    listening = false;
    return;
  }
  const handle = e => {
    let deg = e.webkitCompassHeading;
    if (deg === undefined) {
      if (!e.absolute || e.alpha === null) return;
      deg = 360 - e.alpha;
    }
    deg = (deg + (screen.orientation?.angle || 0)) % 360;
    got = true;
    // Promedio circular para que la flecha no tiemble.
    smooth = smooth === null ? deg : (smooth + (((deg - smooth + 540) % 360) - 180) * 0.25 + 360) % 360;
    onHeading(smooth);
  };
  window.addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', handle);
}
