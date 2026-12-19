import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import stripMeta, {resetSlugs} from '../lib/to-ghost-json/meta-to-ghost.js';

describe('stripMeta', function () {
    beforeEach(function () {
        resetSlugs();
    });

    it('unwraps resources and skips unknown keys', function () {
        const output = stripMeta(
            {
                posts_tags: [{post_id: 1, tag_id: 2}],
                tags: [{url: '/tag/', data: {name: 'Tag'}}],
                comments: [{id: 1}]
            },
            {}
        );

        assert.deepEqual(output, {
            posts_tags: [{post_id: 1, tag_id: 2}],
            tags: [{name: 'Tag', slug: 'tag'}]
        });
    });

    it('converts singular keys to plural and wraps single values in an array', function () {
        const output = stripMeta({user: {data: {name: 'Joe', email: 'joe@mysite.com'}}}, {});

        assert.deepEqual(output.users, [{name: 'Joe', slug: 'joe', email: 'joe@mysite.com', roles: ['Contributor']}]);
    });

    it('passes options to the hydrators', function () {
        const output = stripMeta({posts: [{data: {}}]}, {title: 'Fallback'});

        assert.equal(output.posts[0].title, 'Fallback');
    });

    it('deduplicates slugs per resource type', function () {
        const output = stripMeta(
            {
                posts: [{data: {slug: 'same', title: 'One'}}, {data: {slug: 'same', title: 'Two'}}],
                tags: [{data: {slug: 'same', name: 'Same'}}]
            },
            {}
        );

        assert.equal(output.posts[0].slug, 'same');
        assert.match(output.posts[1].slug, /^same-[0-9a-f]{24}$/);
        assert.equal(output.tags[0].slug, 'same');
    });

    it('resetSlugs clears the slugs seen so far', function () {
        stripMeta({posts: [{data: {slug: 'same', title: 'One'}}]}, {});
        resetSlugs();
        const output = stripMeta({posts: [{data: {slug: 'same', title: 'Two'}}]}, {});

        assert.equal(output.posts[0].slug, 'same');
    });
});
