import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// A slow or silent GitHub download must stop early enough for the checkout's three attempts, for every job.
for (const name of ['alpha-staging', 'alpha-focused-checks', 'alpha-staging-browser-checks']) {
  test(`${name}: every job gives up on a slow download and asks again`, () => {
    const text = readFileSync(new URL(`../workflows/${name}.yml`, import.meta.url), 'utf8');
    const env = /\nenv:\n((?:  .*\n)+)/.exec(text)?.[1] ?? '';
    assert.match(env, /^  GIT_HTTP_LOW_SPEED_LIMIT: '500000'$/m);
    assert.match(env, /^  GIT_HTTP_LOW_SPEED_TIME: '60'$/m);
    assert.equal(text.match(/GIT_HTTP_LOW_SPEED/g).length, 2, 'no job sets its own limit');
  });
}
