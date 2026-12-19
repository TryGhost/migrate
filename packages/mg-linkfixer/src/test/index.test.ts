import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import LinkFixerDefault, {cleanURL} from '../index.js';
import LinkFixer from '../lib/LinkFixer.js';

describe('index', function () {
    it('Exports LinkFixer as the default export', function () {
        assert.equal(LinkFixerDefault, LinkFixer);
    });

    it('Exports cleanURL', function () {
        assert.equal(cleanURL('https://example.com/my-post/?ref=home'), 'example.com/my-post/');
    });
});
