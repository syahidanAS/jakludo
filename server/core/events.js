// Bus event sinkron antar-modul (calon kernel/events). Menggantikan impor balik antar-domain:
// penerbit cukup mengumumkan kejadian, pendengar mendaftar tanpa membuat penerbit bergantung padanya.
// Sinkron dan dalam satu proses: urutan handler sama dengan urutan pemanggilan langsung sebelumnya.
'use strict';

const handlers = new Map();

function on(name, handler) {
  if (typeof handler !== 'function') throw new TypeError('handler event harus fungsi');
  let set = handlers.get(name);
  if (!set) {
    set = new Set();
    handlers.set(name, set);
  }
  set.add(handler);
  return () => off(name, handler);
}

function off(name, handler) {
  const set = handlers.get(name);
  if (!set) return;
  set.delete(handler);
  if (set.size === 0) handlers.delete(name);
}

// Error satu handler tidak boleh menjatuhkan pemanggil (gameplay) maupun handler lain.
function emit(name, payload) {
  const set = handlers.get(name);
  if (!set) return;
  for (const handler of [...set]) {
    try {
      handler(payload);
    } catch (err) {
      console.error(`[events] handler "${name}" gagal:`, err);
    }
  }
}

function listenerCount(name) {
  return handlers.get(name)?.size || 0;
}

function reset() {
  handlers.clear();
}

module.exports = { on, off, emit, listenerCount, reset };
