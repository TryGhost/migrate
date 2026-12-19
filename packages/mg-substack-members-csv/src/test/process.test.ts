import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {URL, fileURLToPath} from 'node:url';
import {join} from 'node:path';
import parseMembers, {parseCompGift} from '../index.js';
import processMembers from '../lib/process.js';
import parsedMembers from './fixtures/parsed.js';
import type {SubstackMembersContext} from '../index.js';

const __dirname = fileURLToPath(new URL('../../src/test/', import.meta.url));

const DEFAULT_OPTIONS: SubstackMembersContext = {
    options: {
        pathToFile: '',
        comp: {thresholdYearOrDate: 10, beforeThreshold: 'free'},
        gift: {thresholdYearOrDate: 10, beforeThreshold: 'free'},
        compLabel: 'substack-comp',
        giftLabel: 'substack-gift',
        freeLabel: 'substack-free',
        paidLabel: 'substack-paid'
    }
};

describe('Normalizes and processes Substack members', function () {
    it('only free with default options', async function () {
        const input = parsedMembers.free;

        const result = await processMembers(input, DEFAULT_OPTIONS);

        assert.ok(typeof result === 'object' && result !== null);
        assert.equal(result.free.length, 21);
    });

    it('subscribers with default options', async function () {
        const input = parsedMembers.subscribed;

        const result = await processMembers(input, DEFAULT_OPTIONS);

        assert.ok(typeof result === 'object' && result !== null);
        assert.equal(result.free.length, 11);
        assert.equal(result.comp.length, 1);
        assert.equal(result.paid.length, 9);
    });

    it('correctly switches the email subscription preferences', async function () {
        const input = [
            {
                email: 'edwinjeans@gmail.com',
                email_disabled: 'true',
                created_at: '2018-08-27T15: 22: 11.139Z',
                type: 'free'
            },
            {
                email: 'someNews@gmail.com',
                email_disabled: 'false',
                created_at: '2018-12-11T02: 25: 36.560Z',
                type: 'free'
            }
        ];

        const result = await processMembers(input, DEFAULT_OPTIONS);

        assert.ok(typeof result === 'object' && result !== null);
        assert.equal(result.free.length, 2);

        const [m1, m2] = result.free;

        assert.ok(!m1.subscribed_to_emails);
        assert.ok(m2.subscribed_to_emails);
    });

    it('with date or year threshold for comp and gift', async function () {
        const input = parsedMembers.subscribed;
        const options: SubstackMembersContext = {
            options: {
                pathToFile: '',
                comp: {thresholdYearOrDate: new Date('2020-12-31T00:00:00.000Z'), beforeThreshold: 'free'},
                gift: {thresholdYearOrDate: 1, beforeThreshold: 'none'},
                compLabel: 'substack-comp',
                giftLabel: 'substack-gift',
                freeLabel: 'substack-free',
                paidLabel: 'substack-paid'
            }
        };

        const result = await processMembers(input, options);
        assert.ok(typeof result === 'object' && result !== null);
        assert.equal(result.free.length, 5);
        assert.equal(result.paid.length, 9);
        assert.equal(result.comp.length, 3);
        assert.equal(result.skip.length, 4);
    });

    it('uses string values for comp and gift', async function () {
        const input = parsedMembers.subscribed;
        const options: SubstackMembersContext = {
            options: {
                pathToFile: '',
                comp: '0:free',
                gift: '0:free'
            }
        };

        const result = await processMembers(input, options);
        assert.ok(typeof result === 'object' && result !== null);
        assert.equal(result.free.length, 11);
        assert.equal(result.paid.length, 9);
        assert.equal(result.comp.length, 1);
    });

    it('includes expiry label comp and gift members', async function () {
        const input = parsedMembers.subscribed;
        const options: SubstackMembersContext = {
            options: {
                pathToFile: '',
                comp: {thresholdYearOrDate: new Date('2020-12-31T00:00:00.000Z'), beforeThreshold: 'free'},
                gift: {thresholdYearOrDate: new Date('2010-12-31T00:00:00.000Z'), beforeThreshold: 'free'},
                compLabel: 'substack-comp',
                giftLabel: 'substack-gift',
                freeLabel: 'substack-free',
                paidLabel: 'substack-paid'
            }
        };

        const result = await processMembers(input, options);
        assert.ok(typeof result === 'object' && result !== null);
        assert.equal(result.comp[0].email, 'maguirec086@comm.ca');
        assert.equal(result.comp[0].labels, 'exp-2025-06, substack-comp');
        assert.equal(result.comp[3].email, 'ömil@gmail.com');
        assert.equal(result.comp[3].labels, 'exp-2020-10, substack-gift');
    });

    it('skips delete requests', async function () {
        const input = [
            {
                email: '@deletion-request.substack.com',
                created_at: '2018-08-27T15:22:11.139Z',
                type: 'free'
            },
            {
                email: 'dumbledore@gmail.com',
                active_subscription: 'true',
                created_at: '2018-12-11T02:25:36.560Z',
                type: 'free'
            }
        ];

        const result = await processMembers(input, DEFAULT_OPTIONS);

        assert.ok(typeof result === 'object' && result !== null);
        assert.equal(result.free.length, 1);
        assert.equal(result.skip.length, 1);
    });

    it('detects and logs possible group memberships and imports as `free`', async function () {
        const input = [
            {
                email: 'harry_potter@gmail.com',
                active_subscription: 'true',
                created_at: '2018-08-27T15:22:11.139Z',
                type: 'paid'
            },
            {
                email: 'dumbledore@gmail.com',
                active_subscription: 'true',
                created_at: '2018-12-11T02:25:36.560Z',
                type: 'paid'
            }
        ];

        const result = await processMembers(input, DEFAULT_OPTIONS);

        assert.ok(typeof result === 'object' && result !== null);
        assert.equal(result.free.length, 2);

        const [m1, m2] = result.free;

        assert.match(m1.info as string, /possible group membership: harry_potter@gmail.com/);
        assert.match(m2.info as string, /possible group membership: dumbledore@gmail.com/);
    });

    it('moves the Stripe ID of free members into a note', async function () {
        const ctx: SubstackMembersContext = structuredClone(DEFAULT_OPTIONS);
        const result = await processMembers(
            [
                {
                    email: 'stripe@example.com',
                    created_at: '2018-08-27T15:22:11.139Z',
                    stripe_customer_id: 'cus_123',
                    type: 'free'
                }
            ],
            ctx
        );

        assert.equal(result.free.length, 1);
        assert.equal(result.free[0].stripe_customer_id, null);
        assert.equal(result.free[0].note, 'Previous Stripe Customer ID: cus_123');
        assert.equal(result.free[0].info, 'Previous Stripe Customer ID: cus_123');
        assert.equal(result.free[0].labels, 'substack-free');
        assert.deepEqual(ctx.logs, [
            {info: 'Previous Stripe Customer ID: cus_123', member: 'stripe@example.com', expiry: null}
        ]);
    });

    it('moves the Stripe ID of comp members below the threshold into a note', async function () {
        const ctx: SubstackMembersContext = structuredClone(DEFAULT_OPTIONS);
        ctx.options.comp = {thresholdYearOrDate: 500, beforeThreshold: 'free'};

        const result = await processMembers(
            [
                {
                    email: 'comp@example.com',
                    created_at: '2018-08-27T15:22:11.139Z',
                    expiry: '2118-09-11T12:14:56.557Z',
                    stripe_customer_id: 'cus_456',
                    type: 'comp'
                }
            ],
            ctx
        );

        assert.equal(result.free.length, 1);
        assert.equal(result.free[0].stripe_customer_id, null);
        assert.equal(result.free[0].note, 'Previous Stripe Customer ID: cus_456');
        assert.equal(result.free[0].labels, 'substack-comp');
        assert.equal(result.free[0].info, "comp member below threshold - importing as 'free': comp@example.com");
    });

    it('handles iOS app members like comp members', async function () {
        const ctx: SubstackMembersContext = structuredClone(DEFAULT_OPTIONS);
        ctx.options.comp = {thresholdYearOrDate: new Date('2020-12-31T00:00:00.000Z'), beforeThreshold: 'free'};

        const result = await processMembers(
            [
                {
                    email: 'ios@example.com',
                    created_at: '2018-08-27T15:22:11.139Z',
                    expiry: '2025-06-23T23:41:42.980Z',
                    type: 'ios_app'
                }
            ],
            ctx
        );

        assert.equal(result.comp.length, 1);
        assert.equal(result.comp[0].complimentary_plan, true);
        assert.equal(result.comp[0].labels, 'exp-2025-06, substack-ios');
        assert.equal(result.comp[0].note, 'Substack expiry date: 2025-06-23T23:41:42.980Z');
    });

    it('marks the context as having subscribers when a subscribers file is given', async function () {
        const ctx: SubstackMembersContext = structuredClone(DEFAULT_OPTIONS);
        ctx.options.subs = 'subscribers.csv';

        await processMembers([], ctx);

        assert.equal(ctx.options.hasSubscribers, true);
    });

    it('parses and processes the CSV files', async function () {
        const ctx: SubstackMembersContext = {
            options: {
                ...structuredClone(DEFAULT_OPTIONS.options),
                pathToFile: join(__dirname, '/fixtures/fixtures_signup_emails.csv'),
                subs: join(__dirname, '/fixtures/fixtures_subscriber_emails.csv')
            }
        };

        const result = await parseMembers(ctx);

        assert.equal(result.free.length, 11);
        assert.equal(result.paid.length, 9);
        assert.equal(result.comp.length, 1);
    });
});

describe('parseCompGift', function () {
    it('returns non-string values as they are', function () {
        const value = {thresholdYearOrDate: 10, beforeThreshold: 'free'};

        assert.equal(parseCompGift(value), value);
        assert.equal(parseCompGift(undefined), undefined);
    });

    it('parses a number of years', function () {
        assert.deepEqual(parseCompGift('18:none'), {thresholdYearOrDate: 18, beforeThreshold: 'none'});
    });

    it('parses a date', function () {
        assert.deepEqual(parseCompGift('20180510:free'), {
            thresholdYearOrDate: new Date('2018-05-10T12:00:00.000Z'),
            beforeThreshold: 'free'
        });
    });
});
