import {URL, fileURLToPath} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import parseMembers from '../index.js';
import processMembers from '../lib/process.js';
import type {CuratedMembersContext} from '../index.js';

const __dirname = fileURLToPath(new URL('../../src/test/', import.meta.url));

describe('Parses Curated subscribers file', function () {
    it('only signups', async function () {
        const ctx: CuratedMembersContext = {
            options: {
                pathToFile: join(__dirname, 'fixtures/subscribers.csv')
            }
        };

        const result = await parseMembers(ctx);
        const subs = result.free;

        assert.equal(subs.length, 20);
        assert.deepEqual(ctx.logs, []);

        assert.equal(subs[0].email, 'herroooo@curated.com');
        assert.equal(subs[0].subscribed_to_emails, true);
        assert.equal(subs[0].complimentary_plan, false);
        assert.equal(subs[0].stripe_customer_id, null);
        assert.equal(subs[0].created_at.toISOString(), '2021-02-04T07:55:20.000Z');
        assert.equal(subs[0].expiry, null);
        assert.equal(subs[0].type, 'free');
        assert.equal(subs[0].labels, undefined);

        assert.equal(subs[19].email, 'maïbes@gmail.com');
        assert.equal(subs[19].subscribed_to_emails, true);
        assert.equal(subs[19].complimentary_plan, false);
        assert.equal(subs[19].stripe_customer_id, null);
        assert.equal(subs[19].created_at.toISOString(), '2021-01-30T13:54:19.000Z');
        assert.equal(subs[19].expiry, null);
        assert.equal(subs[19].type, 'free');
    });

    it('applies the free label', async function () {
        const ctx: CuratedMembersContext = {
            options: {
                pathToFile: join(__dirname, 'fixtures/subscribers.csv'),
                freeLabel: 'curated-free'
            }
        };

        const result = await parseMembers(ctx);

        assert.equal(result.free.length, 20);
        assert.ok(result.free.every(member => member.labels === 'curated-free'));
    });

    it('uses the current date when no subscribed date is given', async function () {
        const before = Date.now();
        const result = await processMembers([{'Email Address': 'nodate@example.com'}], {
            options: {pathToFile: ''}
        });
        const after = Date.now();

        assert.equal(result.free.length, 1);
        assert.equal(result.free[0].email, 'nodate@example.com');
        assert.ok(result.free[0].created_at.getTime() >= before);
        assert.ok(result.free[0].created_at.getTime() <= after);
    });
});
