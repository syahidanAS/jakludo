// Kontrak bus event: sinkron, berurutan, dan satu handler gagal tidak menjatuhkan yang lain.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const events = require('./events');

test.afterEach(() => events.reset());

test('emit memanggil handler sesuai urutan pendaftaran', () => {
  const calls = [];
  events.on('demo', payload => calls.push(`a:${payload.value}`));
  events.on('demo', payload => calls.push(`b:${payload.value}`));

  events.emit('demo', { value: 1 });

  assert.deepEqual(calls, ['a:1', 'b:1']);
});

test('off dan fungsi pelepas menghentikan handler', () => {
  const calls = [];
  const handler = () => calls.push('handler');
  events.on('demo', handler);
  events.on('demo', () => calls.push('lain'));

  events.off('demo', handler);
  events.emit('demo', {});

  assert.deepEqual(calls, ['lain']);
});

test('handler yang dilepas saat emit tidak mengganggu handler lain', () => {
  const calls = [];
  const unbind = events.on('demo', () => {
    calls.push('pertama');
    unbind();
  });
  events.on('demo', () => calls.push('kedua'));

  events.emit('demo', {});
  events.emit('demo', {});

  assert.deepEqual(calls, ['pertama', 'kedua', 'kedua']);
});

test('handler yang melempar tidak menghentikan handler lain maupun pemanggil', () => {
  const originalError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args);
  try {
    const calls = [];
    events.on('demo', () => {
      throw new Error('gagal');
    });
    events.on('demo', () => calls.push('setelah error'));

    assert.doesNotThrow(() => events.emit('demo', {}));
    assert.deepEqual(calls, ['setelah error']);
    assert.equal(errors.length, 1);
  } finally {
    console.error = originalError;
  }
});

test('emit tanpa listener adalah no-op dan listenerCount akurat', () => {
  assert.doesNotThrow(() => events.emit('tidak-ada', {}));
  assert.equal(events.listenerCount('tidak-ada'), 0);

  const unbind = events.on('demo', () => {});
  assert.equal(events.listenerCount('demo'), 1);
  unbind();
  assert.equal(events.listenerCount('demo'), 0);
});
