import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';
import {mkdtemp, readFile, readdir, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {Readable} from 'node:stream';
import nock from 'nock';
import {ui} from '@tryghost/pretty-cli';
import fsUtils from '@tryghost/mg-fs-utils';
import AssetScraper from '@tryghost/mg-assetscraper-db';
import {MigrateContext} from '@tryghost/mg-context';
import source from '../sources/beehiiv-api.js';
import command from '../commands/beehiiv-api.js';

const PUB = 'pub_00000000-0000-0000-0000-000000000001';
const KEY = 'test-key';
const SITE = 'https://example.beehiiv.com';

const post = (id: any, extra = {}) => ({
    id,
    title: `Title ${id}`,
    subtitle: null,
    slug: id,
    web_url: `${SITE}/p/${id}`,
    status: 'confirmed',
    platform: 'both',
    publish_date: 1704067200,
    created: 1704067200,
    thumbnail_url: '',
    authors: ['Jane Doe'],
    content_tags: ['News'],
    web_targets: [{tier: 'free'}],
    content: {premium: {web: `<div id="content-blocks"><p><a href="${SITE}/p/post-2">Next</a></p></div>`}},
    ...extra
});

/** Serve `posts` from the beehiiv posts endpoint, requiring the API key; returns the requested query strings. */
function beehiiv(posts: any) {
    const requests: string[] = [];
    nock('https://api.beehiiv.com', {reqheaders: {authorization: `Bearer ${KEY}`}})
        .persist()
        .get(`/v2/publications/${PUB}/posts`)
        .query(true)
        .reply((request: any) => {
            const url = new URL(request.url);
            requests.push(url.search);
            const limit = Number(url.searchParams.get('limit'));
            const page = Number(url.searchParams.get('page') ?? 1);
            return [200, {data: posts.slice((page - 1) * limit, page * limit), total_results: posts.length}];
        });
    return requests;
}

async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'beehiiv-api-cli-'));
    return {
        directory,
        options: {
            key: KEY,
            id: PUB,
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'test',
            scrape: ['none'],
            report: true,
            renderer: 'silent'
        }
    };
}

function closed(context: any) {
    assert.throws(() => context.migrateContext.db, /not initialized/);
}

function zipImports(path: any) {
    const files: any = {};
    fsUtils.zip.read(path, (name, entry) => {
        if (/ghost-import(?:-\d+)?\.json$/.test(name)) {
            files[name.split('/').pop()!] = JSON.parse(entry.getData().toString());
        }
    });
    return files;
}

const imported = async (context: any) =>
    JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8')).data;

describe('beehiiv API context pipeline', () => {
    beforeEach(() => nock.disableNetConnect());
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('registers rereading, chunking, cache naming and report options', () => {
        assert.equal(command.defaults.rereadSource, false);
        assert.equal(command.defaults.postsPerFile, 2000);
        assert.equal(command.defaults.cacheName, null);
        assert.equal(command.defaults.report, false);
        assert.equal('fallBackHTMLCard' in command.defaults, false);
    });

    it('writes no report or failed report unless asked', async () => {
        const fx = await setup();
        try {
            beehiiv([post('post-1')]);
            const context: any = {};
            await source.getTaskRunner({...fx.options, report: false}).run(context);
            assert.equal(context.reportFile, undefined);
            assert.equal(context.summary.imported, 1);
            nock.cleanAll();
            nock('https://api.beehiiv.com')
                .get(/.*/)
                .reply(500, {errors: [{message: 'Server down'}]});
            const failed: any = {};
            await assert.rejects(source.getTaskRunner({...fx.options, report: false, rereadSource: true}).run(failed));
            assert.equal(failed.failedReport, undefined);
            assert.deepEqual(
                (await readdir(fx.directory)).filter(name => name.endsWith('.json')),
                []
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes linked HTML chunks, a report and a ZIP, then remaps stored records without fetching', async () => {
        const fx = await setup();
        try {
            const posts = Array.from({length: 11}, (_, index) => post(`post-${index + 1}`));
            posts.push(post('undated', {publish_date: null, created: null}));
            const requests = beehiiv(posts);
            const first: any = {};
            const runner = source.getTaskRunner({...fx.options, postsPerFile: 10});
            await runner.run(first);
            const fetching = runner.tasks.find(task => task.title === 'Fetching content')!;
            assert.equal(fetching.isCompleted(), true);
            assert.equal(fetching.output, null);
            closed(first);
            assert.deepEqual(first.summary, {selected: 12, imported: 11, skipped: 1});
            assert.equal(first.exportedFiles, 2);
            assert.match(first.outputName, /^gh-beehiiv-api-test-\d+\.zip$/);
            assert.deepEqual(requests, [
                '?limit=1',
                '?limit=10&expand=free_web_content&expand=premium_web_content&page=1',
                '?limit=10&expand=free_web_content&expand=premium_web_content&page=2'
            ]);

            const report = JSON.parse(await readFile(first.reportFile.path, 'utf8'));
            assert.equal(report.summary.status, 'complete');
            assert.equal(report.summary.warnings, 1);
            assert.ok(report.events.some((event: any) => event.details.reason === 'Invalid beehiiv post dates'));

            const imports = zipImports(first.outputFile.path);
            assert.deepEqual(Object.keys(imports).sort(), ['ghost-import-1.json', 'ghost-import-2.json']);
            const [firstPost] = imports['ghost-import-1.json'].data.posts;
            assert.equal(firstPost.slug, 'post-1');
            assert.equal(firstPost.html, '<p><a href="/post-2/">Next</a></p>');
            assert.equal(firstPost.lexical, undefined);
            assert.equal(firstPost.published_at, '2024-01-01T00:00:00.000Z');
            assert.deepEqual(
                imports['ghost-import-1.json'].data.tags.map((tag: any) => tag.name),
                ['News', '#beehiiv']
            );
            assert.deepEqual(
                imports['ghost-import-1.json'].data.users.map((user: any) => user.email),
                ['jane-doe@example.com']
            );

            // A second run maps the stored records again; the API is no longer reachable.
            nock.cleanAll();
            const reused: any = {};
            const reusedRunner = source.getTaskRunner({
                ...fx.options,
                zip: false,
                addTag: 'Rerun',
                postsAfter: '2025-01-01'
            });
            await reusedRunner.run(reused);
            assert.equal(reusedRunner.tasks.find(task => task.title === 'Fetching content')!.output, null);
            assert.deepEqual(reused.summary, {selected: 0, imported: 0, skipped: 0});
            const reusedAll: any = {};
            await source.getTaskRunner({...fx.options, zip: false, addTag: 'Rerun'}).run(reusedAll);
            const result = await imported(reusedAll);
            assert.equal(result.posts[0].id, firstPost.id);
            assert.ok(result.tags.some((tag: any) => tag.name === 'Rerun'));
            assert.equal(
                (await readdir(reusedAll.importDirectory)).some(name => /^ghost-import-\d+\.json$/.test(name)),
                false
            );

            // --rereadSource fetches again and replaces the stored source.
            beehiiv([post('post-12')]);
            const refreshed: any = {};
            await source.getTaskRunner({...fx.options, zip: false, rereadSource: true}).run(refreshed);
            assert.deepEqual(
                (await imported(refreshed)).posts.map((item: any) => item.slug),
                ['post-12']
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps publications in separate workspaces', async () => {
        const fx = await setup();
        try {
            beehiiv([post('post-1')]);
            const context: any = {};
            await source.getTaskRunner({...fx.options, cacheName: null, zip: false}).run(context);
            assert.equal(context.fileCache.originalName, `beehiiv-api-${PUB}`);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes a failed report when every selected post is invalid or the API fails', async () => {
        const fx = await setup();
        try {
            beehiiv([post('post-1', {publish_date: null, created: null})]);
            const invalid: any = {};
            await assert.rejects(source.getTaskRunner(fx.options).run(invalid), /Every selected beehiiv post/);
            const report = JSON.parse(await readFile(invalid.failedReport, 'utf8'));
            assert.equal(report.summary.status, 'failed');
            assert.ok(report.events.some((event: any) => event.type === 'operation:failed'));
            assert.equal(invalid.outputFile, undefined);
            closed(invalid);

            nock.cleanAll();
            nock('https://api.beehiiv.com')
                .get(/.*/)
                .reply(500, {errors: [{message: 'Server down'}]});
            const failed: any = {};
            const runner = source.getTaskRunner({...fx.options, rereadSource: true});
            await assert.rejects(runner.run(failed), /Request failed: 500/);
            assert.equal(runner.tasks.find(task => task.title === 'Fetching content')!.hasFailed(), true);
            assert.ok((await stat(failed.failedReport)).size > 0);
            closed(failed);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('streams ZIP and report uploads and cleans the cache', async () => {
        const fx = await setup();
        const uploaded: string[] = [];
        try {
            beehiiv([post('post-1')]);
            const context: any = {};
            await source
                .getTaskRunner({
                    ...fx.options,
                    cache: false,
                    outputStorage: {
                        async upload({body, fileName, size}: {body: Readable; fileName: string; size: number}) {
                            assert.ok(body instanceof Readable);
                            let consumed = 0;
                            for await (const chunk of body) {
                                consumed += chunk.length;
                            }
                            assert.equal(consumed, size);
                            uploaded.push(fileName);
                            return `https://storage.example/${fileName}`;
                        }
                    }
                })
                .run(context);
            assert.deepEqual(uploaded, [context.outputName, context.outputName.replace(/\.zip$/, '.report.json')]);
            assert.match(context.outputFile.path, /^https:/);
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('downloads assets with Posts, Tags and Authors progress', async () => {
        const fx = await setup();
        try {
            beehiiv([
                post('post-1', {
                    thumbnail_url: 'https://media.beehiiv.com/uploads/asset/file/1/thumb.jpg',
                    content: {
                        premium: {
                            web: '<div id="content-blocks"><p>Text</p><div><img src="https://media.beehiiv.com/uploads/asset/file/2/body.jpg"></div></div>'
                        }
                    }
                })
            ]);
            const imageBytes = await readFile(
                new URL('../../../mg-assetscraper-db/src/test/fixtures/image.jpg', import.meta.url)
            );
            const images = nock('https://media.beehiiv.com')
                .get('/uploads/asset/file/1/thumb.jpg')
                .reply(200, imageBytes, {'Content-Type': 'image/jpeg'})
                .get('/uploads/asset/file/2/body.jpg')
                .reply(200, imageBytes, {'Content-Type': 'image/jpeg'});
            const context: any = {};
            const runner = source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']});
            await runner.run(context);
            assert.ok(images.isDone());
            const assets = runner.tasks.find(task => task.title === 'Fetch images via AssetScraper')!;
            assert.deepEqual(
                assets.subtasks.map(subtask => [subtask.title, subtask.output]),
                [
                    ['Posts (1/1)', null],
                    ['Tags (2/2)', null],
                    ['Authors (1/1)', null]
                ]
            );
            const [result] = (await imported(context)).posts;
            assert.match(result.feature_image, /^__GHOST_URL__\/content\/images\//);
            assert.ok(result.html.includes('__GHOST_URL__/content/images/'));
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('rejects an invalid --postsPerFile before fetching', async () => {
        const fx = await setup();
        try {
            await assert.rejects(
                source.getTaskRunner({...fx.options, postsPerFile: 0}).run({}),
                /--postsPerFile must be a positive integer/
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

const DESTINATION = 'https://destination.example.com';
const ADMIN_KEY = '0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/** Serve one page of destination Ghost users. */
const ghostUsers = (status: number, body: object) =>
    nock(DESTINATION).get('/ghost/api/admin/users/').query(true).reply(status, body);

/** Run the command with its console output silenced, returning what it logged and the exit code it set. */
async function runCommand(argv: any) {
    const logs = {info: [] as string[], warn: [] as string[], error: [] as unknown[][], table: [] as unknown[]};
    const info = mock.method(ui.log, 'info', (...args: unknown[]) => logs.info.push(args.join(' ')));
    const warn = mock.method(ui.log, 'warn', (...args: unknown[]) => logs.warn.push(args.join(' ')));
    const error = mock.method(ui.log, 'error', (...args: unknown[]) => logs.error.push(args));
    const table = mock.method(console, 'table', (data: unknown) => logs.table.push(data));
    const log = mock.method(console, 'log', () => {});
    const exit = mock.method(process, 'exit', (code: number) => {
        throw new Error(`exit ${code}`);
    });
    try {
        await command.run(argv);
        return {...logs, exitCode: process.exitCode};
    } finally {
        for (const method of [info, warn, error, table, log, exit]) {
            method.mock.restore();
        }
        process.exitCode = undefined;
    }
}

describe('beehiiv API context pipeline edge cases', () => {
    beforeEach(() => nock.disableNetConnect());
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('writes the ZIP and report to the working directory without --outputPath', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            beehiiv([post('post-1')]);
            process.chdir(fx.directory);
            const context: any = {};
            await source.getTaskRunner({...fx.options, outputPath: undefined}).run(context);
            assert.equal(dirname(context.outputFile.path), process.cwd());
            assert.equal(dirname(context.reportFile.path), process.cwd());
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('matches destination Ghost users, and reports fetch failures as warnings', async () => {
        const fx = await setup();
        const options = {...fx.options, zip: false, ghostApiUrl: DESTINATION, ghostAdminKey: ADMIN_KEY};
        try {
            beehiiv([post('post-1')]);
            const users = ghostUsers(200, {
                users: [{id: 'u1', name: 'Destination Editor', slug: 'editor', email: 'editor@example.com'}],
                meta: {pagination: {pages: 1}}
            });
            const matched: any = {};
            await source.getTaskRunner(options).run(matched);
            assert.ok(users.isDone());
            assert.equal(matched.warningCount, 0);

            ghostUsers(401, {errors: [{message: 'Unauthorized'}]});
            const unmatched: any = {};
            await source.getTaskRunner({...options, cacheName: 'unmatched'}).run(unmatched);
            assert.equal(unmatched.summary.imported, 1);
            const report = JSON.parse(await readFile(unmatched.reportFile.path, 'utf8'));
            assert.ok(report.events.some((event: any) => event.details.operation === 'Ghost author matching'));
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('propagates destination author failures that are not fetch failures', async () => {
        const fx = await setup();
        const original = fsUtils.FileCache.prototype.writeTmpFile;
        const write = mock.method(
            fsUtils.FileCache.prototype,
            'writeTmpFile',
            async function (this: any, data: any, filename: string, ...rest: any[]) {
                if (filename.startsWith('ghost-users-')) {
                    throw new Error('disk full');
                }
                return original.call(this, data, filename, ...rest);
            }
        );
        try {
            beehiiv([post('post-1')]);
            ghostUsers(200, {users: [], meta: {pagination: {pages: 1}}});
            const context: any = {};
            await assert.rejects(
                source
                    .getTaskRunner({...fx.options, zip: false, ghostApiUrl: DESTINATION, ghostAdminKey: ADMIN_KEY})
                    .run(context),
                /disk full/
            );
            closed(context);
        } finally {
            write.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('reports failed asset downloads as warnings', async () => {
        const fx = await setup();
        try {
            beehiiv([post('post-1', {thumbnail_url: 'https://media.beehiiv.com/uploads/asset/file/1/missing.jpg'})]);
            const image = nock('https://media.beehiiv.com').get('/uploads/asset/file/1/missing.jpg').reply(404);
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']}).run(context);
            assert.ok(image.isDone());
            assert.equal(context.warningCount, 1);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('labels asset progress by title, name or Ghost ID when an entity has no slug', async () => {
        const fx = await setup();
        const entities = [
            {get: () => '', data: {title: 'A title'}},
            {get: () => '', data: {name: 'A name'}},
            {get: () => '', data: {}, ghostId: 'a-ghost-id'}
        ];
        const forEach = mock.method(MigrateContext.prototype, 'forEachAuthor', async (callback: any) => {
            for (const entity of entities) {
                await callback(entity);
            }
        });
        const processAssets = mock.method(AssetScraper.prototype, 'processAssets', async () => {});
        try {
            beehiiv([post('post-1')]);
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']}).run(context);
            assert.deepEqual(
                processAssets.mock.calls.slice(-3).map(call => call.arguments[0]),
                entities
            );
        } finally {
            forEach.mock.restore();
            processAssets.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('rejects storage adapters that resolve without consuming their readable body', async () => {
        const fx = await setup();
        try {
            beehiiv([post('post-1')]);
            const context: any = {};
            await assert.rejects(
                source
                    .getTaskRunner({...fx.options, outputStorage: {upload: async () => 'ignored-stream'}})
                    .run(context),
                /consume the readable body/
            );
            assert.ok((await stat(context.recoveryFile)).size > 0);
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps the original failure when the failed report cannot be written', async () => {
        const fx = await setup();
        const write = mock.method(MigrateContext.prototype, 'writeMigrationReport', async () => {
            throw new Error('report write failed');
        });
        try {
            beehiiv([post('post-1', {publish_date: null, created: null})]);
            const context: any = {};
            await assert.rejects(source.getTaskRunner(fx.options).run(context), /Every selected beehiiv post/);
            assert.equal(context.failedReport, undefined);
            closed(context);
        } finally {
            write.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('beehiiv API command', () => {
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
        assert.ok(flags.includes('--report'));
    });

    it('lists publications and exits when no --id is given', async () => {
        nock('https://api.beehiiv.com')
            .get('/v2/publications')
            .query(true)
            .reply(200, {data: [{id: PUB, name: 'Example', created: 1704067200, stats: {}}]})
            .get(`/v2/publications/${PUB}/posts`)
            .query(true)
            .reply(200, {total_results: 3, data: [{web_url: `${SITE}/p/post-1`}]});
        const result = await runCommand({key: KEY});
        assert.equal((result.table[0] as any[])[0].id, PUB);
        assert.equal(result.warn.length, 1);
        // The stubbed process.exit throws, which the command logs as a failure.
        assert.match(String(result.error[0][0]), /exit 0/);
    });

    it('logs an error when there are no publications', async () => {
        nock('https://api.beehiiv.com').get('/v2/publications').query(true).reply(200, {data: []});
        const result = await runCommand({key: KEY});
        assert.equal(result.error[0][0], 'Error fetching publications:');
        assert.equal(result.exitCode, undefined);
    });

    it('runs a migration, trimming the URL and logging the summary and report', async () => {
        const fx = await setup();
        try {
            beehiiv([post('post-1')]);
            const argv: any = {...fx.options, url: `${SITE}/`, zip: false};
            const result = await runCommand(argv);
            assert.equal(argv.url, SITE);
            assert.equal(result.exitCode, undefined);
            assert.match(result.info[0], /^1 imported, 0 skipped, 0 warnings\. Report: .+\.report\.json$/);

            const quiet = await runCommand({...fx.options, url: SITE, zip: false, report: false});
            assert.deepEqual(quiet.info, ['1 imported, 0 skipped, 0 warnings.']);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs failures, sets the exit code and shows the cache when verbose', async () => {
        const fx = await setup();
        try {
            beehiiv([post('post-1', {publish_date: null, created: null})]);
            const failed = await runCommand({...fx.options, zip: false, verbose: true});
            assert.equal(failed.exitCode, 1);
            assert.equal(failed.error.length, 1);
            assert.match(failed.info.at(-1)!, /^Cached files can be found at /);

            const early = await runCommand({...fx.options, verbose: true, postsPerFile: 0});
            assert.equal(early.exitCode, 1);
            assert.deepEqual(early.info, []);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});
