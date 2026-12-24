import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const root = new URL('../../../browser/', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('mobile controls use the public noVNC viewport API', () => {
  const source = read('client/src/remote-desktop.tsx');
  const api = read('client/src/novnc.d.ts');
  assert.match(source, /rfb\.dragViewport = true/);
  assert.match(source, /rfb\.clipViewport = true/);
  assert.match(source, /rfb\.scaleViewport = true/);
  assert.match(api, /dragViewport: boolean/);
  assert.match(api, /clipViewport: boolean/);
});

test('iOS keyboard accepts composition and DOM input, not just keydown', () => {
  const source = read('client/src/remote-desktop.tsx');
  assert.match(source, /onCompositionEnd=/);
  assert.match(source, /onChange=\{onMobileInput\}/);
  assert.match(source, /input\.value\s*=\s*(?:""|\x27\x27)/);
  assert.match(read('client/src/styles.css'), /font-size: 16px/);
});

test('Chrome is maximized without relaxing sandbox or wiping profile', () => {
  const launch = read('scripts/launch.sh');
  assert.match(launch, /--start-maximized/);
  assert.match(launch, /--user-data-dir=\/data\/profiles\/default/);
  assert.doesNotMatch(launch, /--no-sandbox/);
  assert.doesNotMatch(launch, /rm -rf/);
});
