import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {toGhostJSON, hydrate} from '../index.js';
import toGhostJSONImpl from '../lib/to-ghost-json/index.js';
import hydrateImpl from '../lib/to-ghost-json/hydrate.js';

describe('index', function () {
    it('exports toGhostJSON and hydrate', function () {
        assert.equal(toGhostJSON, toGhostJSONImpl);
        assert.equal(hydrate, hydrateImpl);
        assert.deepEqual(Object.keys(hydrate), ['users', 'tags', 'posts']);
    });
});
