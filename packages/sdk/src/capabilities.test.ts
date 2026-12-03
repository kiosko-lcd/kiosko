import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as sdk from './index.ts';
import { CAPABILITY_SINCE, SDK_CAPABILITIES, capabilitiesIn, hasCapability, kioskoFor, missingCapabilities, typesIn } from './capabilities.ts';
import { SDK_VERSION } from './plugin.ts';
import { compareVersions } from './semver.ts';

test('capabilities: what exists today is named, and hasCapability says so', () => {
  for (const c of ['capabilities', 'profiles', 'alerts', 'animation', 'empty', 'presence', 'key-choices', 'choices', 'interlude-input', 'background', 'image-scaled', 'source-deps', 'jobs', 'devices', 'animation-sync', 'touch', 'trend-colors']) assert.ok(hasCapability(c), c);
  assert.equal(hasCapability('teleport'), false);
  assert.deepEqual([...SDK_CAPABILITIES].sort(), Object.keys(CAPABILITY_SINCE).sort());
  // From the package root, for `sdk.hasCapability?.(…)`.
  assert.equal(sdk.hasCapability, hasCapability);
});

// Against the next release (`touch` and `trend-colors` come with 0.2.24) until its release commit bumps SDK_VERSION.
test('capabilities: each came with a Kiosko no newer than the next release', () => {
  for (const [c, since] of Object.entries(CAPABILITY_SINCE)) assert.ok(/^\d+\.\d+\.\d+$/.test(since) && compareVersions(since, '0.2.24') <= 0 && compareVersions('0.2.0', since) <= 0, `${c} ${since} (this SDK: ${SDK_VERSION})`);
});

test('requires: capabilities are the entries without a slash, types those with one', () => {
  const req = ['agents/sessions', 'jobs', 'profiles', 'jobs'];
  assert.deepEqual(capabilitiesIn(req), ['jobs', 'profiles']);
  assert.deepEqual(typesIn(req), ['agents/sessions']);
  assert.deepEqual(capabilitiesIn(undefined), []);
});

test('missingCapabilities and kioskoFor: what a Kiosko lacks, and the first one that has it', () => {
  assert.deepEqual(missingCapabilities(['jobs', 'agents/sessions']), []);
  assert.deepEqual(missingCapabilities(['jobs', 'profiles', 'teleport'], ['profiles']), ['jobs', 'teleport']);
  assert.equal(kioskoFor(['profiles', 'alerts']), '0.2.12');
  assert.equal(kioskoFor(['jobs']), CAPABILITY_SINCE.jobs);
  assert.equal(kioskoFor(['teleport']), null, 'newer than this SDK: it can\'t tell');
});
