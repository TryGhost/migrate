import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {removeEmptyUsers} from '../lib/to-ghost-json/remove-empty.js';

describe('removeEmptyUsers', function () {
    it('removes users without posts', function () {
        const output = removeEmptyUsers({
            users: [{id: 'a'}, {id: 'b'}, {id: ''}, {name: 'No ID'}],
            posts_authors: [{post_id: 'p', author_id: 'a'}]
        });

        assert.deepEqual(output.users, [{id: 'a'}]);
        assert.equal(output.roles_users, undefined);
    });

    it('gives users without an id a temporary one', function () {
        const users = [{id: ''}, {name: 'No ID'}];
        removeEmptyUsers({users: [...users], posts_authors: []});

        for (const user of users) {
            assert.match(user.id!, /^temp-id-[0-9a-z]+$/);
        }
    });

    it('removes role associations of users without posts', function () {
        const output = removeEmptyUsers({
            users: [{id: 'a'}, {id: 'b'}],
            posts_authors: [{post_id: 'p', author_id: 'a'}],
            roles_users: [
                {user_id: 'a', role_id: 'r'},
                {user_id: 'b', role_id: 'r'}
            ]
        });

        assert.deepEqual(output.roles_users, [{user_id: 'a', role_id: 'r'}]);
    });
});
