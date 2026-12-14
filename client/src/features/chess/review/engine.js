// Pembungkus Stockfish (UCI) untuk analisis review permainan.
// Engine berjalan di Web Worker di browser pemain, jadi server tidak ikut menanggung beban analisis.
// Transport dipisah agar modul yang sama bisa diuji di Node (child process) tanpa Worker.

export const ENGINE_URL = '/engine/stockfish-18-lite-single.js';

export function createWorkerTransport(url = ENGINE_URL) {
  const worker = new Worker(url);
  return {
    post: msg => worker.postMessage(msg),
    onLine(cb) {
      worker.onmessage = e => cb(String(e.data));
    },
    onError(cb) {
      worker.onerror = cb;
    },
    terminate: () => worker.terminate()
  };
}

// "info depth 12 ... multipv 1 score cp 34 ... pv e2e4 e7e5" -> { depth, multipv, cp | mate, pv }
export function parseInfoLine(line) {
  if (!line.startsWith('info ') || !line.includes(' pv ') || !line.includes(' score ')) return null;
  // Skor batas (lowerbound/upperbound) adalah hasil sementara, bukan nilai akhir
  if (line.includes('lowerbound') || line.includes('upperbound')) return null;
  const tokens = line.split(' ');
  const info = { depth: 0, multipv: 1, cp: null, mate: null, pv: [] };
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'depth') info.depth = Number(tokens[++i]);
    else if (t === 'multipv') info.multipv = Number(tokens[++i]);
    else if (t === 'score') {
      const kind = tokens[++i];
      const value = Number(tokens[++i]);
      if (kind === 'cp') info.cp = value;
      else if (kind === 'mate') info.mate = value;
    } else if (t === 'pv') {
      info.pv = tokens.slice(i + 1);
      break;
    }
  }
  return info;
}

export class StockfishAnalyser {
  constructor(transport) {
    this.transport = transport;
    this.handler = null;
    this.queue = Promise.resolve();
    this.closed = false;
    transport.onLine(text => {
      // Worker kadang mengirim beberapa baris sekaligus
      for (const line of text.split('\n')) {
        if (line && this.handler) this.handler(line.trim());
      }
    });
    transport.onError?.(err => this.fail(err));
    this.ready = this.waitFor('uci', l => l === 'uciok').then(() => {
      this.transport.post('setoption name MultiPV value 2');
      this.transport.post('setoption name Hash value 32');
      return this.waitFor('isready', l => l === 'readyok');
    });
  }

  fail(err) {
    if (this.reject) this.reject(err instanceof Error ? err : new Error('Engine analisis gagal dimuat.'));
  }

  waitFor(command, isDone, onLine) {
    return new Promise((resolve, reject) => {
      this.reject = reject;
      this.handler = line => {
        onLine?.(line);
        if (isDone(line)) {
          this.handler = null;
          this.reject = null;
          resolve(line);
        }
      };
      this.transport.post(command);
    });
  }

  // Analisis satu posisi. Skor dari sudut pandang pihak yang mendapat giliran.
  // Return { depth, lines: [{ cp, mate, pv }] } dengan lines[0] = langkah terbaik.
  analyse(fen, { depth = 14, movetime = 1500 } = {}) {
    const run = async () => {
      if (this.closed) throw new Error('Engine sudah ditutup.');
      await this.ready;
      const lines = [];
      let reached = 0;
      // Tanpa ucinewgame: posisi dalam satu permainan saling terkait, jadi hash dari posisi sebelumnya ikut mempercepat
      this.transport.post(`position fen ${fen}`);
      await this.waitFor(`go depth ${depth} movetime ${movetime}`, l => l.startsWith('bestmove'), line => {
        const info = parseInfoLine(line);
        if (!info || info.pv.length === 0) return;
        lines[info.multipv - 1] = { cp: info.cp, mate: info.mate, pv: info.pv };
        if (info.multipv === 1) reached = info.depth;
      });
      return { depth: reached, lines: lines.filter(Boolean) };
    };
    const task = this.queue.then(run, run);
    this.queue = task.catch(() => {});
    return task;
  }

  terminate() {
    this.closed = true;
    this.handler = null;
    this.transport.terminate();
  }
}
