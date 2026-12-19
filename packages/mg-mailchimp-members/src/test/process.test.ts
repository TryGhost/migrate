import {URL} from 'node:url';
import {mkdtempSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {describe, it, before, after} from 'node:test';
import {join} from 'node:path';
import processCsv from '../index.js';
import {processData, normalizeSegments} from '../lib/process.js';

const __dirname = new URL('.', import.meta.url).pathname;
const fixturesPath = join(__dirname, '../../src/test/fixtures');
const inputPath = fixturesPath;
const zipDir = mkdtempSync(join(tmpdir(), 'mg-mailchimp-members-'));
const inputZipPath = join(zipDir, 'export.zip');

describe('Mailchimp Members CSV', () => {
    it('Can parse single CSV', async () => {
        const cleanedProcessed = await processCsv({
            pathToCsv: join(fixturesPath, 'cleaned.csv')
        });

        assert.equal(cleanedProcessed.length, 5);
    });

    it('Can parse multiple CSVs', async () => {
        const cleanedProcessed = await processCsv({
            pathToCsv: [
                join(fixturesPath, 'cleaned.csv'),
                join(fixturesPath, 'subscribed.csv'),
                join(fixturesPath, 'unsubscribed.csv')
            ],
            includeUnsubscribed: true
        });

        assert.equal(cleanedProcessed.length, 15);
    });

    it('Can get subscribed member values', async () => {
        const processed = await processCsv({
            pathToCsv: join(fixturesPath, 'subscribed.csv')
        });

        const member = processed[4];

        assert.equal(member.email, 's5@example.com');
        assert.equal(member.name, 'Dolor Simet');
        assert.equal(member.note, null);
        assert.equal(member.subscribed_to_emails, true);
        assert.equal(member.stripe_customer_id, null);
        assert.equal(member.complimentary_plan, false);
        assert.equal(member.labels.length, 1);
        assert.equal(member.labels[0], 'Lorem Editors');
        assert.deepEqual(member.created_at, '2018-02-05T19:28:22.000Z');
    });

    it('Can get unsubscribed member values', async () => {
        const processed = await processCsv({
            pathToCsv: join(fixturesPath, 'unsubscribed.csv'),
            includeUnsubscribed: true
        });

        const member = processed[2];

        assert.equal(member.email, 'u3@example.com');
        assert.equal(member.name, 'Lorem Ipsum');
        assert.equal(member.note, 'Unsubscribed to emails on 2022-12-05 21:01:47');
        assert.equal(member.subscribed_to_emails, false);
        assert.equal(member.stripe_customer_id, null);
        assert.equal(member.complimentary_plan, false);
        assert.equal(member.labels.length, 2);
        assert.equal(member.labels[0], 'Lorem Editors');
        assert.equal(member.labels[1], 'mailchimp-unsubscribed');
        assert.deepEqual(member.created_at, '2020-12-25T13:35:34.000Z');
    });

    it('Can count subscribed members', async () => {
        const cleanedProcessed = await processCsv({
            pathToCsv: [
                join(fixturesPath, 'cleaned.csv'),
                join(fixturesPath, 'subscribed.csv'),
                join(fixturesPath, 'unsubscribed.csv')
            ]
        });

        const isSubscribed = cleanedProcessed.filter(member => {
            return member.subscribed_to_emails === true;
        });

        const notSubscribed = cleanedProcessed.filter(member => {
            return member.subscribed_to_emails === false;
        });

        assert.equal(isSubscribed.length, 10);
        assert.equal(notSubscribed.length, 0);
    });

    it('Can add member label', async () => {
        const cleanedProcessed = await processCsv({
            pathToCsv: join(fixturesPath, 'cleaned.csv'),
            addLabel: 'Migrated Member, Old Site'
        });

        cleanedProcessed.forEach(member => {
            assert.equal(member.labels[0], 'Migrated Member');
            assert.equal(member.labels[1], 'Old Site');
        });
    });

    it('Can exclude unsubscribed members', async () => {
        const cleanedProcessed = await processCsv({
            pathToCsv: [
                join(fixturesPath, 'cleaned.csv'),
                join(fixturesPath, 'subscribed.csv'),
                join(fixturesPath, 'unsubscribed.csv')
            ],
            includeUnsubscribed: false
        });

        cleanedProcessed.forEach(member => {
            assert.equal(member.subscribed_to_emails, true);
        });
    });

    it('Different email key 1', async () => {
        const csvContent = `Email Address,First Name,Last Name
        c1@example.com,Dolor,`;

        const cleanedProcessed = await processData({
            csvContent: csvContent,
            includeUnsubscribed: false
        });

        assert.equal(cleanedProcessed.length, 1);
        assert.equal(cleanedProcessed[0].email, 'c1@example.com');
    });

    it('Different email key 2', async () => {
        const csvContent = `Deine E-Mail Adresse,First Name,Last Name
        c1@example.com,Dolor,`;

        const cleanedProcessed = await processData({
            csvContent: csvContent,
            includeUnsubscribed: false
        });

        assert.equal(cleanedProcessed.length, 1);
        assert.equal(cleanedProcessed[0].email, 'c1@example.com');
    });

    it('Different timestamp key 1', async () => {
        const csvContent = `Email,CONFIRM_TIME
        c1@example.com,2018-02-05 19:28:22`;

        const cleanedProcessed = await processData({
            csvContent: csvContent,
            includeUnsubscribed: false
        });

        assert.equal(cleanedProcessed.length, 1);
        assert.equal(cleanedProcessed[0].email, 'c1@example.com');
        assert.equal(cleanedProcessed[0].created_at, '2018-02-05T19:28:22.000Z');
    });

    it('Different timestamp key 2', async () => {
        const csvContent = `Email,OPTIN_TIME
        c1@example.com,2018-02-05 19:28:22`;

        const cleanedProcessed = await processData({
            csvContent: csvContent,
            includeUnsubscribed: false
        });

        assert.equal(cleanedProcessed.length, 1);
        assert.equal(cleanedProcessed[0].email, 'c1@example.com');
        assert.equal(cleanedProcessed[0].created_at, '2018-02-05T19:28:22.000Z');
    });

    it('Falls back to OPTIN_TIME when CONFIRM_TIME is invalid', async () => {
        const csvContent = `Email,CONFIRM_TIME,OPTIN_TIME
        c1@example.com,not a date,2018-02-05 19:28:22`;

        const cleanedProcessed = await processData({
            csvContent: csvContent,
            includeUnsubscribed: false
        });

        assert.equal(cleanedProcessed[0].created_at, '2018-02-05T19:28:22.000Z');
    });

    it('Throws a clear error when every signup date is invalid', async () => {
        const csvContent = `Email,CONFIRM_TIME,UNSUB_TIME
        c1@example.com,not a date,2018-03-01 10:00:00`;

        await assert.rejects(
            processData({
                csvContent: csvContent,
                includeUnsubscribed: true
            }),
            {
                name: 'ValidationError',
                message: 'Invalid signup date for c1@example.com: not a date'
            }
        );
    });
});

describe('Mailchimp Members segments', () => {
    const csvContent = `Email,Interests,Lorem Ipsum,Dolor Simet,TAGS
a@example.com,"Daily Brief, Weekly Digest",Yes,,
b@example.com,,no,Dolor Simet,VIP
c@example.com,,,,
d@example.com,Weekly Digest,1,"Weekly Digest, Dolor Simet",`;

    it('Normalizes segment column names', () => {
        assert.deepEqual(normalizeSegments(null), []);
        assert.deepEqual(normalizeSegments(undefined), []);
        assert.deepEqual(normalizeSegments('Interests, Lorem Ipsum'), ['Interests', 'Lorem Ipsum']);
        assert.deepEqual(normalizeSegments(['Interests', ' "Lorem Ipsum",Dolor Simet ', '']), [
            'Interests',
            'Lorem Ipsum',
            'Dolor Simet'
        ]);
    });

    it('Adds segment column values as labels', async () => {
        const processed = await processData({
            csvContent,
            segments: ['Interests', 'Lorem Ipsum', 'Dolor Simet'],
            includeUnsubscribed: false
        });

        assert.equal(processed.length, 4);

        // Comma-separated values become individual labels, and "Yes" uses the column name
        assert.deepEqual(processed[0].labels, ['Daily Brief', 'Weekly Digest', 'Lorem Ipsum']);

        // "no" is ignored, and segment labels are added after tags
        assert.deepEqual(processed[1].labels, ['VIP', 'Dolor Simet']);

        // No values, no labels
        assert.deepEqual(processed[2].labels, []);

        // Labels are not duplicated
        assert.deepEqual(processed[3].labels, ['Weekly Digest', 'Lorem Ipsum', 'Dolor Simet']);
    });

    it('Drops escaped commas in segment labels', async () => {
        const escapedCsv = [
            'Email,Interests',
            'a@example.com,"Dolor: Notes from Lorem\\, Ipsum\\, and Simet"',
            'b@example.com,"Lorem Ipsum, Dolor: Notes from Lorem\\, Ipsum\\, and Simet"'
        ].join('\n');

        const processed = await processData({
            csvContent: escapedCsv,
            segments: ['Interests'],
            includeUnsubscribed: false
        });

        assert.deepEqual(processed[0].labels, ['Dolor: Notes from Lorem Ipsum and Simet']);
        assert.deepEqual(processed[1].labels, ['Lorem Ipsum', 'Dolor: Notes from Lorem Ipsum and Simet']);
    });

    it('Accepts segments as a comma-separated string', async () => {
        const processed = await processData({
            csvContent,
            segments: 'Interests, Dolor Simet',
            includeUnsubscribed: false
        });

        assert.deepEqual(processed[0].labels, ['Daily Brief', 'Weekly Digest']);
        assert.deepEqual(processed[1].labels, ['VIP', 'Dolor Simet']);
    });

    it('Ignores segment columns that do not exist', async () => {
        const processed = await processData({
            csvContent,
            segments: ['Not A Column'],
            includeUnsubscribed: false
        });

        assert.deepEqual(processed[0].labels, []);
    });

    it('Does not add segment labels unless asked', async () => {
        const processed = await processData({
            csvContent,
            includeUnsubscribed: false
        });

        assert.deepEqual(processed[0].labels, []);
        assert.deepEqual(processed[1].labels, ['VIP']);
    });

    it('Passes segments through the main entry point', async () => {
        const processed = await processCsv({
            pathToCsv: join(fixturesPath, 'subscribed.csv'),
            segments: ['First Name']
        });

        assert.ok(processed[4].labels.includes('Dolor'));
    });
});

describe('Mailchimp Members ZIP', () => {
    before(function () {
        // Zip the CSV fixtures without going through a shell: list the entries
        // explicitly and pass them as an arguments array so no path is
        // interpolated into a command.
        const filesToZip = readdirSync(inputPath).filter(name => name.endsWith('.csv'));
        execFileSync('zip', ['-r', inputZipPath, ...filesToZip], {
            cwd: inputPath
        });
    });

    after(function () {
        rmSync(zipDir, {recursive: true, force: true});
    });

    it('Can parse single ZIP', async () => {
        const cleanedProcessed = await processCsv({
            pathToZip: inputZipPath
        });

        assert.equal(cleanedProcessed.length, 10);
    });

    it('Applies addLabel and includeUnsubscribed to a ZIP import', async () => {
        const cleanedProcessed = await processCsv({
            pathToZip: inputZipPath,
            addLabel: 'Migrated, Newsletter',
            includeUnsubscribed: true
        });

        assert.equal(cleanedProcessed.length, 15);
        assert.ok(cleanedProcessed.every(member => member.labels.includes('Migrated')));
        assert.ok(cleanedProcessed.every(member => member.labels.includes('Newsletter')));
        assert.equal(cleanedProcessed.filter(member => !member.subscribed_to_emails).length, 5);
    });
});
