import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import validate from '../lib/to-ghost-json/validate.js';

describe('validate', function () {
    it('returns input without posts unchanged', async function () {
        const input = {users: [{data: {email: 'not an email'}}]};

        assert.equal(await validate(input), input);
        assert.equal(input.users[0].data.email, 'not an email');
    });

    it('replaces invalid emails using the slug, then the name, then "author"', async function () {
        const output = await validate({
            posts: [],
            users: [
                {data: {slug: 'joe', name: 'Joe Bloggs', email: 'nope'}},
                {data: {name: 'Joe Bloggs', email: 'nope'}},
                {data: {email: 'nope'}}
            ]
        });

        assert.deepEqual(
            output.users.map((user: {data: {email: string}}) => user.data.email),
            ['joe@example.com', 'joe-bloggs@example.com', 'author@example.com']
        );
    });

    it('treats an email that cannot be validated as invalid', async function () {
        let email = 'unreadable';
        const data = {
            slug: 'joe',
            get email(): string {
                if (email === 'unreadable') {
                    throw new Error('Cannot read email');
                }
                return email;
            },
            set email(value: string) {
                email = value;
            }
        };

        await validate({posts: [], users: [{data}]});

        assert.equal(email, 'joe@example.com');
    });
});
