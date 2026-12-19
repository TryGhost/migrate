import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {URL, fileURLToPath} from 'node:url';
import {join} from 'node:path';
import parseMembers from '../lib/parse-members-csv.js';
import type {SubstackMembersContext} from '../index.js';

const __dirname = fileURLToPath(new URL('../../src/test/', import.meta.url));

describe('Parses Substack members files', function () {
    it('only signups', async function () {
        const ctx: SubstackMembersContext = {
            options: {
                pathToFile: join(__dirname, '/fixtures/fixtures_signup_emails.csv')
            }
        };

        const result = await parseMembers(ctx);

        assert.equal(result.length, 21);

        const free = result.filter(i => i.type === 'free');

        assert.equal(free.length, 21);
    });

    it('signups and subscribers', async function () {
        const ctx: SubstackMembersContext = {
            options: {
                pathToFile: join(__dirname, '/fixtures/fixtures_signup_emails.csv'),
                subs: join(__dirname, '/fixtures/fixtures_subscriber_emails.csv')
            }
        };

        const result = await parseMembers(ctx);

        assert.equal(ctx.options.hasSubscribers, true);
        assert.equal(result.length, 21);

        const free = result.filter(i => i.type === 'free');
        const comp = result.filter(i => i.type === 'comp');
        const gift = result.filter(i => i.type === 'gift');
        const paid = result.filter(i => i.type === 'paid');

        assert.equal(free.length, 5);
        assert.equal(comp.length, 3);
        assert.equal(gift.length, 4);
        assert.equal(paid.length, 9);
    });

    it('treats active signups missing from the subscribers file as free', async function () {
        const ctx: SubstackMembersContext = {
            options: {
                pathToFile: join(__dirname, '/fixtures/fixtures_signup_emails.csv'),
                subs: join(__dirname, '/fixtures/fixtures_subscriber_emails_partial.csv')
            }
        };

        const result = await parseMembers(ctx);

        assert.equal(result.length, 21);

        const paid = result.filter(i => i.type === 'paid');
        const free = result.filter(i => i.type === 'free');

        assert.equal(paid.length, 1);
        assert.equal(paid[0].email, 'herroooo@substack.com');
        assert.equal(paid[0].stripe_customer_id, 'cus_KJ896GHY09KJG');
        assert.equal(free.length, 20);
        assert.ok(free.every(i => i.stripe_customer_id === null));
    });
});
