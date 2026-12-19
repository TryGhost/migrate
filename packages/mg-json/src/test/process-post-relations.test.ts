import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import processPostRelations from '../lib/to-ghost-json/process-post-relations.js';
import type {GhostResourceData} from '../lib/types.js';

describe('processPostRelations', function () {
    it('sets up empty relations when there are no posts', function () {
        assert.deepEqual(processPostRelations({}), {
            users: [],
            tags: [],
            posts_authors: [],
            posts_tags: [],
            posts_meta: []
        });
    });

    it('keeps existing users and tags', function () {
        const users = [{data: {id: 'u1'}}];
        const tags = [{data: {id: 't1'}}];
        const output = processPostRelations({users, tags});

        assert.equal(output.users, users);
        assert.equal(output.tags, tags);
    });

    it('handles flat posts', function () {
        const post: GhostResourceData = {
            id: 'p1',
            title: 'Post',
            meta_title: 'Meta',
            author: {slug: 'joe', name: 'Joe'},
            tags: [{data: {id: 't1', name: 'Tag'}}]
        };
        const output = processPostRelations({posts: [post]});

        assert.deepEqual(output.posts, [{id: 'p1', title: 'Post'}]);
        assert.deepEqual(output.posts_meta, [{post_id: 'p1', meta_title: 'Meta'}]);
        assert.deepEqual(output.posts_tags, [{post_id: 'p1', tag_id: 't1'}]);
        assert.equal(output.users.length, 1);
        assert.deepEqual(output.users[0].data.name, 'Joe');
        assert.equal(output.users[0].url, 'joe');
    });

    it('generates post ids', function () {
        const output = processPostRelations({posts: [{data: {title: 'Post'}}]});

        assert.match(output.posts[0].data.id.toString(), /^[0-9a-f]{24}$/);
    });

    it('skips empty authors', function () {
        const output = processPostRelations({posts: [{data: {id: 'p1', authors: [null, undefined]}}]});

        assert.deepEqual(output.users, []);
        assert.deepEqual(output.posts_authors, []);
    });

    it('removes every author alias from the post', function () {
        const output = processPostRelations({
            posts: [{data: {id: 'p1', author: {data: {id: 'u1'}}, primary_author: 'x', author_id: 'y'}}]
        });

        assert.deepEqual(output.posts[0].data, {id: 'p1'});
        assert.deepEqual(output.posts_authors, [{post_id: 'p1', author_id: 'u1'}]);
    });

    it('normalises flat authors, using the url, then the slug, then an empty string', function () {
        const output = processPostRelations({
            posts: [
                {
                    data: {
                        id: 'p1',
                        authors: [{url: '/joe/', name: 'Joe'}, {slug: 'ann', name: 'Ann'}, {name: 'Bob'}]
                    }
                }
            ]
        });

        assert.deepEqual(
            output.users.map((user: GhostResourceData) => [user.url, user.data.name]),
            [
                ['/joe/', 'Joe'],
                ['ann', 'Ann'],
                ['', 'Bob']
            ]
        );
        assert.equal(output.posts_authors.length, 3);
    });

    it('turns an author whose data is not an object into a user wrapping that author', function () {
        // normaliseAuthor wraps it as {url, data: null}, so the new user's data is that wrapper
        const output = processPostRelations({
            posts: [{data: {id: 'p1', author: {url: '/joe/', data: null, slug: 'joe'}}}]
        });

        assert.equal(output.users.length, 1);
        assert.equal(output.users[0].url, '');
        assert.equal(output.users[0].data.url, '/joe/');
        assert.equal(output.users[0].data.data, null);
        assert.ok(output.users[0].data.id);
        assert.deepEqual(output.posts_authors, [{post_id: 'p1', author_id: output.users[0].data.id}]);
    });

    it('matches authors to existing users by id, slug, name or url', function () {
        const users: GhostResourceData[] = [
            {url: '/a/', data: {id: 'u1'}},
            {url: '/b/', data: {id: 'u2', slug: 'bee'}},
            {url: '/c/', data: {id: 'u3', name: 'Cee'}},
            {url: '/d/', data: {id: 'u4'}}
        ];
        const output = processPostRelations({
            users,
            posts: [
                {
                    data: {
                        id: 'p1',
                        authors: [
                            {data: {id: 'u1'}},
                            {data: {slug: 'bee'}},
                            {data: {name: 'Cee'}},
                            {url: '/d/', data: {name: 'Dee'}}
                        ]
                    }
                }
            ]
        });

        assert.equal(output.users.length, 4);
        assert.deepEqual(
            output.posts_authors.map((pa: GhostResourceData) => pa.author_id),
            ['u1', 'u2', 'u3', 'u4']
        );
    });

    it('does not match on missing urls', function () {
        const output = processPostRelations({
            users: [{data: {id: 'u1'}}],
            posts: [{data: {id: 'p1', author: {data: {name: 'New'}}}}]
        });

        assert.equal(output.users.length, 2);
    });

    it('gives matched users without an id one, for wrapped and flat users', function () {
        const output = processPostRelations({
            users: [{url: '/a/', data: {slug: 'a'}}, {slug: 'b'}],
            posts: [{data: {id: 'p1', authors: [{data: {slug: 'a'}}, {data: {slug: 'b'}}]}}]
        });

        assert.ok(output.users[0].data.id);
        assert.ok(output.users[1].id);
        assert.deepEqual(
            output.posts_authors.map((pa: GhostResourceData) => pa.author_id),
            [output.users[0].data.id, output.users[1].id]
        );
    });

    it('adds new tags and matches existing ones, giving them ids', function () {
        const output = processPostRelations({
            tags: [
                {url: '/old/', data: {slug: 'old'}},
                {url: '/known/', data: {id: 't9', slug: 'known'}}
            ],
            posts: [
                {
                    data: {
                        id: 'p1',
                        tags: [
                            {data: {slug: 'old'}},
                            {data: {slug: 'known'}},
                            {data: {slug: 'new'}},
                            {data: {id: 't5', slug: 'with-id'}}
                        ]
                    }
                }
            ]
        });

        assert.equal(output.tags.length, 4);
        assert.ok(output.tags[0].data.id);
        assert.ok(output.tags[2].data.id);
        assert.deepEqual(
            output.posts_tags.map((pt: GhostResourceData) => pt.tag_id),
            [output.tags[0].data.id, 't9', output.tags[2].data.id, 't5']
        );
    });

    it('takes a single tag', function () {
        const output = processPostRelations({posts: [{data: {id: 'p1', tag: {data: {id: 't1'}}}}]});

        assert.deepEqual(output.posts_tags, [{post_id: 'p1', tag_id: 't1'}]);
    });

    it('adds the post url to errors', function () {
        assert.throws(() => processPostRelations({posts: [{url: '/broken/', data: {id: 'p1', tags: [{}]}}]}), {
            name: 'TypeError',
            reference: '/broken/'
        });
    });
});
