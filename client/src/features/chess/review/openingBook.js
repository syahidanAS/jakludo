// Buku pembukaan ringkas untuk label "Teori" pada review. Setiap baris adalah urutan SAN dari posisi awal;
// semua posisi di sepanjang baris dianggap teori dan diberi nama pembukaan terdekat.
import { Chess } from 'chess.js';

const LINES = [
  ['Pembukaan Pion Raja', 'e4'],
  ['Pembukaan Pion Menteri', 'd4'],
  ['Pembukaan Inggris', 'c4'],
  ['Pembukaan Réti', 'Nf3'],
  ['Pembukaan Bird', 'f4'],
  ['Pembukaan Larsen', 'b3'],
  ['Pembukaan Raja Pion Ganda', 'e4 e5'],
  ['Pembukaan Italia', 'e4 e5 Nf3 Nc6 Bc4'],
  ['Ruy López', 'e4 e5 Nf3 Nc6 Bb5'],
  ['Pertahanan Prancis', 'e4 e6'],
  ['Pertahanan Caro-Kann', 'e4 c6'],
  ['Pertahanan Skandinavia', 'e4 d5'],
  ['Pembukaan Pion Menteri Tertutup', 'd4 d5'],
  ['Pertahanan India', 'd4 Nf6'],
  ['Pertahanan India Raja', 'd4 Nf6 c4 g6'],
  ['Pembukaan Kuda Raja', 'e4 e5 Nf3'],
  ['Pertahanan Petrov', 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5'],
  ['Pertahanan Philidor', 'e4 e5 Nf3 d6 d4 exd4'],
  ['Pembukaan Italia', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O'],
  ['Giuoco Piano', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+'],
  ['Gambit Evans', 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5'],
  ['Pertahanan Dua Kuda', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5'],
  ['Pertahanan Dua Kuda', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O'],
  ['Ruy López', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O'],
  ['Ruy López: Pertahanan Berlin', 'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5'],
  ['Ruy López: Variasi Tukar', 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6'],
  ['Pembukaan Skotlandia', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6'],
  ['Pembukaan Skotlandia', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6'],
  ['Pembukaan Empat Kuda', 'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O'],
  ['Pembukaan Wina', 'e4 e5 Nc3 Nf6 f4 d5'],
  ['Gambit Raja', 'e4 e5 f4 exf4 Nf3 g5'],
  ['Gambit Raja Ditolak', 'e4 e5 f4 Bc5 Nf3 d6'],
  ['Pembukaan Gajah', 'e4 e5 Bc4 Nf6 d3 c6'],
  ['Pertahanan Sisilia', 'e4 c5'],
  ['Sisilia: Najdorf', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5'],
  ['Sisilia: Najdorf', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6'],
  ['Sisilia: Naga', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O'],
  ['Sisilia: Klasik', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5 e6'],
  ['Sisilia: Sveshnikov', 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6'],
  ['Sisilia: Taimanov', 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7'],
  ['Sisilia: Kan', 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3 Nf6'],
  ['Sisilia: Variasi Alapin', 'e4 c5 c3 Nf6 e5 Nd5 d4 cxd4'],
  ['Sisilia: Variasi Alapin', 'e4 c5 c3 d5 exd5 Qxd5 d4 Nf6'],
  ['Sisilia: Variasi Tertutup', 'e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6'],
  ['Sisilia: Rossolimo', 'e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7'],
  ['Pertahanan Prancis', 'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7'],
  ['Prancis: Winawer', 'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7'],
  ['Prancis: Variasi Maju', 'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6'],
  ['Prancis: Tarrasch', 'e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7'],
  ['Prancis: Variasi Tukar', 'e4 e6 d4 d5 exd5 exd5 Nf3 Nf6'],
  ['Pertahanan Caro-Kann', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6'],
  ['Caro-Kann: Variasi Maju', 'e4 c6 d4 d5 e5 Bf5 Nf3 e6'],
  ['Caro-Kann: Variasi Tukar', 'e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6'],
  ['Pertahanan Skandinavia', 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 Bf5'],
  ['Pertahanan Skandinavia', 'e4 d5 exd5 Nf6 d4 Nxd5 Nf3 g6'],
  ['Pertahanan Pirc', 'e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O'],
  ['Pertahanan Modern', 'e4 g6 d4 Bg7 Nc3 d6'],
  ['Pertahanan Alekhine', 'e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4'],
  ['Pertahanan Owen', 'e4 b6 d4 Bb7'],
  ['Gambit Menteri', 'd4 d5 c4'],
  ['Gambit Menteri Ditolak', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6'],
  ['Gambit Menteri Diterima', 'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5'],
  ['Pertahanan Slavia', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5'],
  ['Pertahanan Semi-Slavia', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7'],
  ['Sistem London', 'd4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3 Nc6'],
  ['Sistem London', 'd4 Nf6 Bf4 g6 e3 Bg7 Nf3 O-O'],
  ['Sistem London', 'd4 d5 Nf3 Nf6 Bf4 c5 e3 Nc6'],
  ['Sistem Colle', 'd4 d5 Nf3 Nf6 e3 e6 Bd3 c5 c3 Nc6'],
  ['Pembukaan Pion Menteri Ganda', 'd4 d5 Nf3 Nf6 e3 Bf5'],
  ['Pertahanan India Raja', 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5'],
  ['Pertahanan Grünfeld', 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7'],
  ['Pertahanan Nimzo-India', 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5'],
  ['Pertahanan Nimzo-India', 'd4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3'],
  ['Pertahanan India Menteri', 'd4 Nf6 c4 e6 Nf3 b6 g3 Ba6'],
  ['Pembukaan Katalan', 'd4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O'],
  ['Pertahanan Bogo-India', 'd4 Nf6 c4 e6 Nf3 Bb4+ Bd2 Qe7'],
  ['Gambit Benko', 'd4 Nf6 c4 c5 d5 b5 cxb5 a6'],
  ['Pertahanan Benoni', 'd4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6'],
  ['Pertahanan Belanda', 'd4 f5 g3 Nf6 Bg2 e6 Nf3 Be7'],
  ['Pertahanan Belanda', 'd4 f5 c4 Nf6 Nc3 g6'],
  ['Serangan Trompowsky', 'd4 Nf6 Bg5 Ne4 Bf4 c5'],
  ['Pembukaan Inggris', 'c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5 Bg2 Nb6'],
  ['Pembukaan Inggris', 'c4 Nf6 Nc3 e6 Nf3 d5 d4 Be7'],
  ['Pembukaan Inggris', 'c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7'],
  ['Pembukaan Réti', 'Nf3 d5 c4 e6 g3 Nf6 Bg2 Be7 O-O O-O'],
  ['Serangan India Raja', 'Nf3 d5 g3 Nf6 Bg2 c6 O-O Bg4 d3 Nbd7']
];

// Kunci posisi: penempatan bidak, giliran, hak rokade, dan en passant (tanpa penghitung langkah)
export function positionKey(fen) {
  return String(fen).split(' ').slice(0, 4).join(' ');
}

let book = null;

function buildBook() {
  const names = new Map(); // kunci -> Set nama baris yang melewati posisi ini
  const endpoints = new Map(); // kunci -> nama baris yang berakhir tepat di posisi ini
  for (const [name, line] of LINES) {
    const chess = new Chess();
    const sans = line.split(' ');
    sans.forEach((san, idx) => {
      chess.move(san);
      const key = positionKey(chess.fen());
      if (!names.has(key)) names.set(key, new Set());
      names.get(key).add(name);
      if (idx === sans.length - 1) endpoints.set(key, name);
    });
  }
  return { names, endpoints };
}

// Posisi (setelah langkah) ada di buku: return nama pembukaannya, atau '' bila posisi dilewati beberapa
// pembukaan sekaligus (nama terakhir yang jelas dipakai pemanggil). Posisi di luar buku: null.
export function lookupOpening(fen) {
  if (!book) book = buildBook();
  const key = positionKey(fen);
  const set = book.names.get(key);
  if (!set) return null;
  if (book.endpoints.has(key)) return book.endpoints.get(key);
  return set.size === 1 ? [...set][0] : '';
}
