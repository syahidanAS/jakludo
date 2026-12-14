// Tes parser link undangan room (roomInviteLink.js). Teksnya sama dengan yang dikirim server ke chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRoomInviteLink } from './roomInviteLink.js';

const BASE = 'https://playgo.test';

function inviteText(linkGame, code, name = 'Budi', gameName = 'JakLudo') {
  return `${name} mengajakmu main ${gameName} di PlayGo! Masuk room: ${code}\n${BASE}/?game=${linkGame}&room=${code}`;
}

test('mengenali link undangan tiap game dan memetakan ke gameType klien', () => {
  assert.deepEqual(parseRoomInviteLink(inviteText('ludo', 'ABCDE')), { code: 'ABCDE', gameType: 'ludo' });
  assert.deepEqual(parseRoomInviteLink(inviteText('quiz', 'K7MQ2')), { code: 'K7MQ2', gameType: 'quiz' });
  assert.deepEqual(parseRoomInviteLink(inviteText('chess', 'PX4Y9')), { code: 'PX4Y9', gameType: 'chess' });
  assert.deepEqual(parseRoomInviteLink(inviteText('snakes', 'HJKLM')), { code: 'HJKLM', gameType: 'snakes' });
  assert.deepEqual(parseRoomInviteLink(inviteText('echo', '23456')), { code: '23456', gameType: 'echo_race' });
});

test('kode room di-uppercase dan domain tidak dibatasi', () => {
  const text = 'Masuk room\nhttps://staging.example.org/?game=ludo&room=abcde';
  assert.deepEqual(parseRoomInviteLink(text), { code: 'ABCDE', gameType: 'ludo' });
});

test('mengabaikan game tak dikenal', () => {
  assert.equal(parseRoomInviteLink(`${BASE}/?game=poker&room=ABCDE`), null);
  assert.equal(parseRoomInviteLink(`${BASE}/?room=ABCDE`), null);
});

test('menolak kode yang tidak sesuai alfabet atau panjang room', () => {
  // Huruf I, O, 0, 1 tidak ada di alfabet kode room.
  assert.equal(parseRoomInviteLink(`${BASE}/?game=ludo&room=ABCDI`), null);
  assert.equal(parseRoomInviteLink(`${BASE}/?game=ludo&room=ABCD0`), null);
  assert.equal(parseRoomInviteLink(`${BASE}/?game=ludo&room=ABCD`), null);
  assert.equal(parseRoomInviteLink(`${BASE}/?game=ludo&room=ABCDEF`), null);
  assert.equal(parseRoomInviteLink(`${BASE}/?game=ludo&room=`), null);
  assert.equal(parseRoomInviteLink(`${BASE}/?game=ludo`), null);
});

test('mengabaikan teks biasa, protokol selain http(s), dan input bukan string', () => {
  assert.equal(parseRoomInviteLink('halo, apa kabar?'), null);
  assert.equal(parseRoomInviteLink(''), null);
  assert.equal(parseRoomInviteLink(null), null);
  assert.equal(parseRoomInviteLink(undefined), null);
  assert.equal(parseRoomInviteLink('javascript:alert(1)?game=ludo&room=ABCDE'), null);
  assert.equal(parseRoomInviteLink('ftp://playgo.test/?game=ludo&room=ABCDE'), null);
});

test('memakai link valid pertama bila teks punya beberapa URL', () => {
  const text = `lihat https://contoh.test/ dulu, lalu ${BASE}/?game=chess&room=PX4Y9`;
  assert.deepEqual(parseRoomInviteLink(text), { code: 'PX4Y9', gameType: 'chess' });
});
