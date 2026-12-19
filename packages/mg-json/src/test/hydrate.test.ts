import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import hydrate from '../lib/to-ghost-json/hydrate.js';

describe('hydrate.users', function () {
    it('fills in a name, slug, email and role when there are none', function () {
        const user = hydrate.users({});

        assert.deepEqual(user, {
            name: 'Example User',
            slug: 'example-user',
            email: 'example-user@example.com',
            roles: ['Contributor']
        });
    });

    it('builds the name from the slug', function () {
        const user = hydrate.users({slug: 'joe-bloggs'});

        assert.equal(user.name, 'Joe Bloggs');
        assert.equal(user.slug, 'joe-bloggs');
        assert.equal(user.email, 'joe-bloggs@example.com');
    });

    it('uses the email domain from options', function () {
        const user = hydrate.users({name: 'Joe Bloggs'}, {email: 'mysite.com'});

        assert.equal(user.email, 'joe-bloggs@mysite.com');
    });

    it('falls back to the kebab-cased name when the name slugifies to nothing', function () {
        const user = hydrate.users({name: '!!!'});

        assert.equal(user.slug, '');
        assert.equal(user.email, '!!!@example.com');
    });

    it('keeps the values it is given', function () {
        const input = {name: 'Joe', slug: 'joe', email: 'joe@mysite.com', bio: 'Short bio', roles: ['Author']};
        const user = hydrate.users({...input});

        assert.deepEqual(user, input);
    });

    it('truncates a bio longer than 200 characters', function () {
        const user = hydrate.users({name: 'Joe', bio: 'a'.repeat(250)});

        assert.equal(user.bio, 'a'.repeat(200));
    });
});

describe('hydrate.tags', function () {
    it('slugifies the name when there is no slug', function () {
        assert.equal(hydrate.tags({name: 'My Tag'}).slug, 'my-tag');
    });

    it('keeps a given slug', function () {
        assert.equal(hydrate.tags({name: 'My Tag', slug: 'custom'}).slug, 'custom');
    });

    it('prefixes the slug of internal tags with hash-', function () {
        assert.equal(hydrate.tags({name: '#Internal', slug: 'internal'}).slug, 'hash-internal');
    });

    it('does not double-prefix an internal tag slug', function () {
        assert.equal(hydrate.tags({name: '#Internal', slug: 'hash-internal'}).slug, 'hash-internal');
    });
});

describe('hydrate.posts', function () {
    it('uses the title from options when there is none', function () {
        assert.equal(hydrate.posts({}, {title: 'Fallback'}).title, 'Fallback');
    });

    it('uses a placeholder title when there is none', function () {
        assert.equal(hydrate.posts({}, {}).title, '(Untitled)');
    });

    it('decodes HTML entities in the title', function () {
        assert.equal(hydrate.posts({title: 'Tom &amp; Jerry&#8217;s'}, {}).title, 'Tom & Jerry’s');
    });

    it('keeps a valid status', function () {
        for (const status of ['published', 'draft', 'scheduled']) {
            assert.equal(hydrate.posts({title: 'Post', status}, {}).status, status);
        }
    });

    it('sets an unknown or missing status to draft', function () {
        assert.equal(hydrate.posts({title: 'Post', status: 'sent'}, {}).status, 'draft');
        assert.equal(hydrate.posts({title: 'Post'}, {}).status, 'draft');
    });
});
