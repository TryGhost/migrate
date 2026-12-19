import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import IndexShortcodes from '../index.js';
import Shortcodes from '../lib/Shortcodes.js';

describe('Package exports', function () {
    it('Exposes the Shortcodes class as the default export', function () {
        assert.equal(IndexShortcodes, Shortcodes);
    });
});
