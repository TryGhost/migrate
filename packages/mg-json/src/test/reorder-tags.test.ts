import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import reorderTags from '../lib/to-ghost-json/reorder-tags.js';

describe('reorderTags', function () {
    it('returns input without posts unchanged', function () {
        const input = {users: []};

        assert.equal(reorderTags(input), input);
    });

    it('sets an empty tag list on posts without tags', function () {
        const output = reorderTags({posts: [{data: {title: 'Post'}}]});

        assert.deepEqual(output.posts[0].data.tags, []);
    });
});
