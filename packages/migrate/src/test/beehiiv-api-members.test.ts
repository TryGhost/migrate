import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';
import {mkdtemp, readFile, readdir, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import nock from 'nock';
import {ui} from '@tryghost/pretty-cli';
import fsUtils from '@tryghost/mg-fs-utils';
import source from '../sources/beehiiv-api-members.js';
import command from '../commands/beehiiv-api-members.js';

const PUB = 'pub_00000000-0000-0000-0000-000000000001';
const KEY = 'test-key';

const subscription = (id: string, extra = {}) => ({
    id,
    email: `${id}@example.com`,
    status: 'active',
    created: 1704067200,
    subscription_tier: 'free',
    subscription_premium_tier_names: [],
    stripe_customer_id: null,
    custom_fields: [],
    tags: [],
    ...extra
});

const SUBSCRIPTIONS = [
    subscription('free'),
    subscription('paid', {
        subscription_tier: 'premium',
        subscription_premium_tiers: [{id: 'tier', name: 'Gold', status: 'active'}],
        stripe_customer_id: 'cus_1234'
    })
];

/** Serve the publication and one page of its subscriptions from the beehiiv API. */
function beehiiv() {
    nock('https://api.beehiiv.com', {reqheaders: {authorization: `Bearer ${KEY}`}})
        .persist()
        .get(`/v2/publications/${PUB}`)
        .query(true)
        .reply(200, {data: {stats: {active_subscriptions: SUBSCRIPTIONS.length}}})
        .get(`/v2/publications/${PUB}/subscriptions`)
        .query(true)
        .reply(200, {data: SUBSCRIPTIONS, total_results: SUBSCRIPTIONS.length, has_more: false, next_cursor: null});
}

async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'beehiiv-api-members-cli-'));
    return {
        directory,
        options: {
            key: KEY,
            id: PUB,
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'test',
            zip: true,
            cache: true,
            includeStripe: true,
            renderer: 'silent'
        }
    };
}

const run = (options: any, context: any = {errors: []}) => source.getTaskRunner(options).run(context);

/** An outputStorage adapter that records the file names it was given. */
function storage() {
    const uploads: string[] = [];
    return {
        uploads,
        async upload({fileName}: {body: Buffer; fileName: string}) {
            uploads.push(fileName);
            return `https://storage.example/${fileName}`;
        }
    };
}

/** Run the command with its console output silenced, returning what it logged. */
async function runCommand(argv: any) {
    const logs = {info: 0, warn: 0, error: [] as unknown[][], table: [] as any[]};
    const info = mock.method(ui.log, 'info', () => logs.info++);
    const warn = mock.method(ui.log, 'warn', () => logs.warn++);
    const error = mock.method(ui.log, 'error', (...args: unknown[]) => logs.error.push(args));
    const table = mock.method(console, 'table', (data: unknown) => logs.table.push(data));
    const exit = mock.method(process, 'exit', (code: number) => {
        throw new Error(`exit ${code}`);
    });
    try {
        await command.run(argv);
        return logs;
    } finally {
        for (const method of [info, warn, error, table, exit]) {
            method.mock.restore();
        }
    }
}

describe('beehiiv API members pipeline', () => {
    beforeEach(() => {
        nock.disableNetConnect();
        beehiiv();
    });
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('writes a ZIP of free and paid member CSVs, with any logs', async () => {
        const fx = await setup();
        try {
            const context: any = {errors: [], logs: [{message: 'Updated'}]};
            await run(fx.options, context);
            assert.deepEqual([context.result.members.free.length, context.result.members.paid.length], [1, 1]);
            assert.equal(dirname(context.outputFile.path), fx.directory);
            const files: string[] = [];
            fsUtils.zip.read(context.outputFile.path, name => files.push(name.split('/').pop()!));
            assert.deepEqual(files.sort(), ['gh-members-free.csv', 'gh-members-paid.csv']);
            assert.ok((await readdir(context.fileCache.tmpDir)).some(name => name.endsWith('.logs.json')));
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('stops when a page of subscriptions fails, rather than writing the members it has', async () => {
        nock.cleanAll();
        nock('https://api.beehiiv.com')
            .get(`/v2/publications/${PUB}`)
            .query(true)
            .reply(200, {data: {stats: {active_subscriptions: 2}}})
            .get(`/v2/publications/${PUB}/subscriptions`)
            .query(({cursor}) => !cursor)
            .reply(200, {data: [SUBSCRIPTIONS[0]], has_more: true, next_cursor: 'next'})
            .get(`/v2/publications/${PUB}/subscriptions`)
            .query(({cursor}) => cursor === 'next')
            .reply(500);
        const fx = await setup();
        try {
            await assert.rejects(run(fx.options), /Request failed: 500/);
            const files = await readdir(fx.directory, {recursive: true});
            assert.deepEqual(
                files.filter(name => /\.(csv|zip)$/.test(name)),
                []
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('skips empty member types, names the cache after the publication and clears it without --cache', async () => {
        const fx = await setup();
        try {
            const context: any = {errors: []};
            await run({...fx.options, cacheName: undefined, cache: false, includeStripe: false}, context);
            assert.equal(context.options.cacheName, PUB);
            assert.equal(context.result.members.paid.length, 0);
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('uploads the ZIP to outputStorage and removes the local copy', async () => {
        const fx = await setup();
        try {
            const adapter = storage();
            const context: any = {errors: []};
            await run({...fx.options, outputStorage: adapter}, context);
            assert.deepEqual(adapter.uploads, ['gh-beehiiv-api-members-test.zip']);
            assert.equal(context.outputFile.path, 'https://storage.example/gh-beehiiv-api-members-test.zip');
            assert.deepEqual(
                (await readdir(fx.directory)).filter(name => name.endsWith('.zip')),
                []
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes the member CSVs to the output path without --zip', async () => {
        const fx = await setup();
        try {
            const context: any = {errors: []};
            await run({...fx.options, zip: false}, context);
            assert.deepEqual(context.outputFiles.sort(), [
                join(fx.directory, 'gh-members-free.csv'),
                join(fx.directory, 'gh-members-paid.csv')
            ]);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes one CSV of every member with --outputSingleCSV, locally or to outputStorage', async () => {
        const fx = await setup();
        try {
            const single = {...fx.options, zip: false, outputSingleCSV: true, writeCSV: true};
            const context: any = {errors: []};
            await run(single, context);
            assert.equal(context.allMembers.length, 2);
            assert.equal(context.outputFile.path, join(fx.directory, 'gh-beehiiv-api-members.csv'));
            const csv = await readFile(context.outputFile.path, 'utf8');
            assert.ok(csv.includes('free@example.com') && csv.includes('paid@example.com'));

            const adapter = storage();
            const uploaded: any = {errors: []};
            await run({...single, outputStorage: adapter}, uploaded);
            assert.deepEqual(adapter.uploads, ['gh-beehiiv-api-members-test.csv']);
            assert.equal(uploaded.outputFile.path, 'https://storage.example/gh-beehiiv-api-members-test.csv');
            await assert.rejects(stat(join(fx.directory, 'gh-beehiiv-api-members.csv')), /ENOENT/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes to the working directory without --outputPath', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            const options = {...fx.options, outputPath: undefined};
            const zipped: any = {errors: []};
            await run(options, zipped);
            assert.equal(dirname(zipped.outputFile.path), process.cwd());
            const files: any = {errors: []};
            await run({...options, zip: false}, files);
            assert.ok(files.outputFiles.every((path: string) => dirname(path) === process.cwd()));
            const single: any = {errors: []};
            await run({...options, zip: false, outputSingleCSV: true, writeCSV: true}, single);
            assert.equal(dirname(single.outputFile.path), process.cwd());
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records each failing step in ctx.errors', async () => {
        const fx = await setup();
        const failingStorage = {
            upload: async () => {
                throw new Error('upload failed');
            }
        };
        try {
            const toCSV = mock.method(fsUtils.csv, 'jsonToCSV', () => {
                throw new Error('bad CSV');
            });
            const batching: any = {errors: []};
            try {
                await assert.rejects(run(fx.options, batching), /bad CSV/);
            } finally {
                toCSV.mock.restore();
            }
            assert.equal(batching.errors[0].message, 'Failed to batch files');

            const zipping: any = {errors: []};
            await assert.rejects(run({...fx.options, outputStorage: failingStorage}, zipping), /upload failed/);
            assert.equal(zipping.errors[0].message, 'Failed to write and upload ZIP file');

            const copying: any = {errors: []};
            await assert.rejects(run({...fx.options, zip: false, outputPath: join(fx.directory, 'missing')}, copying));
            assert.equal(copying.errors[0].message, 'Failed to write CSV files to output path');

            const single: any = {errors: []};
            await assert.rejects(
                run(
                    {...fx.options, zip: false, outputSingleCSV: true, writeCSV: true, outputStorage: failingStorage},
                    single
                ),
                /upload failed/
            );
            assert.equal(single.errors[0].message, 'Failed to write and upload output file');

            const empty = mock.method(fsUtils.FileCache.prototype, 'emptyCurrentCacheDir', async () => {
                throw new Error('busy');
            });
            const clearing: any = {errors: []};
            try {
                await assert.rejects(run({...fx.options, cache: false}, clearing), /busy/);
            } finally {
                empty.mock.restore();
            }
            assert.equal(clearing.errors[0].message, 'Failed to clear cache');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('beehiiv API members command', () => {
    beforeEach(() => nock.disableNetConnect());
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('registers every option with sywac', () => {
        const flags: string[] = [];
        const sywac: any = {
            option(option: any) {
                flags.push(option.flags);
                return sywac;
            }
        };
        command.setup(sywac);
        assert.ok(flags.includes('--key'));
        assert.ok(flags.includes('--segments'));
    });

    it('lists publications and exits when no --id is given', async () => {
        nock('https://api.beehiiv.com')
            .get('/v2/publications')
            .query(true)
            .reply(200, {
                data: [
                    {id: PUB, name: 'Example', created: 1704067200, stats: {active_subscriptions: 12}},
                    {id: 'pub_2', name: 'Other', created: 1704067200}
                ]
            });
        const result = await runCommand({key: KEY});
        assert.deepEqual(
            result.table[0].map((pub: any) => [pub.id, pub.subscribers]),
            [
                [PUB, 12],
                ['pub_2', '-']
            ]
        );
        assert.equal(result.warn, 1);
        // The stubbed process.exit throws, which the command logs as a failure.
        assert.match(String(result.error[0][0]), /exit 0/);
    });

    it('logs an error when there are no publications', async () => {
        nock('https://api.beehiiv.com').get('/v2/publications').query(true).reply(200, {data: []});
        const empty = await runCommand({key: KEY});
        assert.deepEqual(empty.error, [['Error fetching publications:', 'No publications found']]);

        nock('https://api.beehiiv.com').get('/v2/publications').query(true).reply(200, {});
        const missing = await runCommand({key: KEY});
        assert.deepEqual(missing.error, [['Error fetching publications:', 'No publications found']]);
    });

    it('runs a migration, logging the result when verbose', async () => {
        const fx = await setup();
        try {
            beehiiv();
            assert.equal((await runCommand({...fx.options})).info, 0);
            assert.equal((await runCommand({...fx.options, verbose: true})).info, 1);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs a failed migration', async () => {
        const fx = await setup();
        try {
            nock('https://api.beehiiv.com').get(/.*/).query(true).reply(500, {});
            const result = await runCommand({...fx.options});
            assert.equal(result.error.length, 1);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});
