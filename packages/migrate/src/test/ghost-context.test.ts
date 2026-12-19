import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';
import {mkdtemp, readdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {Readable} from 'node:stream';
import {MigrateContext} from '@tryghost/mg-context';
import AssetScraper from '@tryghost/mg-assetscraper-db';
import {ui} from '@tryghost/pretty-cli';
import ghostSource from '../sources/ghost.js';
import command from '../commands/ghost.js';
import nock from 'nock';

describe('Ghost API context lifecycle', function () {
    it('reuses originals, remaps every run, stages rereads, and preserves the asset cache', async function () {
        const tmpPath = await mkdtemp(join(tmpdir(), 'mg-ghost-context-test-'));
        const options = {
            url: 'https://example.com',
            scrape: ['assets'],
            batch: 0,
            tmpPath,
            cacheName: 'test-ghost-source'
        };
        const task: any = {title: 'Initializing Workspace'};
        assert.equal(
            ghostSource.getFullTaskList(options).some(step => step.title === 'Prepare data for export'),
            false
        );

        try {
            const first: any = {};
            await ghostSource.getFullTaskList(options)[0].task(first, task);
            await first.migrateContext.sources.ingest({}, (stage: any) => {
                stage.put({
                    kind: 'post',
                    key: 'ghost-post-1',
                    format: 'json',
                    content: JSON.stringify({
                        id: 'ghost-post-1',
                        url: 'https://example.com/ghost-post/',
                        title: 'Original Ghost post',
                        slug: 'ghost-post',
                        html: '<p>Original HTML</p>',
                        created_at: '2026-01-01T00:00:00.000Z'
                    })
                });
            });
            await ghostSource
                .getFullTaskList(options)
                .find(step => step.title === 'Map stored Ghost content')!
                .task(first, {} as any);
            first.migrateContext.addLink('example.com/old/', '/new/');
            const cacheMarker = join(first.fileCache.tmpDir, 'assets-cache', 'marker.txt');
            await writeFile(cacheMarker, 'cached asset');
            first.assetScraper.close();
            await first.migrateContext.close();

            const info: any = {};
            await ghostSource.getInfoTaskList(options)[0].task(info, task);
            assert.equal(info.migrateContext, undefined);
            assert.equal(info.assetScraper, undefined);

            const second: any = {};
            await ghostSource.getFullTaskList(options)[0].task(second, task);
            assert.equal(second.hasStoredSource, true);
            assert.equal((ghostSource.getFullTaskList(options)[1].skip as any)(second), true);
            assert.equal((await second.migrateContext.getAllPosts())[0].data.html, '<p>Original HTML</p>');
            assert.equal(await readFile(cacheMarker, 'utf8'), 'cached asset');
            const [changed] = await second.migrateContext.getAllPosts();
            changed.set('title', 'Changed mapping');
            changed.save(second.migrateContext.db);
            await ghostSource
                .getFullTaskList(options)
                .find(step => step.title === 'Map stored Ghost content')!
                .task(second, {} as any);
            assert.equal((await second.migrateContext.getAllPosts())[0].data.title, 'Original Ghost post');
            second.assetScraper.close();
            await second.migrateContext.close();

            const third: any = {};
            await ghostSource.getFullTaskList({...options, rereadSource: true})[0].task(third, task);
            assert.equal(third.migrateContext.sources.hasCompletedIngestion, true);
            assert.equal((await third.migrateContext.getAllPosts())[0].data.title, 'Original Ghost post');
            assert.equal((ghostSource.getFullTaskList({...options, rereadSource: true})[1].skip as any)(third), false);
            assert.equal(await readFile(cacheMarker, 'utf8'), 'cached asset');
            third.assetScraper.close();
            await third.migrateContext.close();
        } finally {
            await rm(tmpPath, {recursive: true, force: true});
        }
    });
});

it('ingests Ghost API records once and remaps stored content without more API requests', async () => {
    const tmpPath = await mkdtemp(join(tmpdir(), 'mg-ghost-fetch-'));
    const url = 'https://ghost-source.example';
    const options = {
        url,
        apikey: '0123456789abcdef01234567:' + 'ab'.repeat(32),
        scrape: [],
        batch: 0,
        limit: 2,
        posts: true,
        pages: false,
        tmpPath,
        cacheName: 'api-replay',
        renderer: 'silent',
        zip: false,
        cache: true
    };
    const post = {
        id: '0123456789abcdef01234567',
        url: `${url}/post/`,
        title: 'Original',
        slug: 'post',
        html: '<p>Original HTML</p>',
        created_at: '2024-01-01T00:00:00Z'
    };
    const scope = nock(url)
        .get('/ghost/api/admin/posts/')
        .query(true)
        .reply(200, {posts: [post], meta: {pagination: {pages: 1, total: 1}}})
        .get('/ghost/api/admin/users/')
        .query(true)
        .reply(200, {users: []})
        .get('/ghost/api/admin/posts/')
        .query(true)
        .reply(200, {posts: [post], meta: {pagination: {pages: 1, total: 1}}});
    try {
        const first: any = {errors: [], warnings: []};
        await ghostSource.getTaskRunner(options).run(first);
        assert.ok(scope.isDone());
        assert.throws(() => first.migrateContext.db, /not initialized/);
        assert.equal(first.assetScraper, undefined);
        const initial = JSON.parse(await readFile(join(first.fileCache.zipDir, 'ghost-import.json'), 'utf8'));
        assert.equal(initial.data.posts[0].id, post.id);
        const second: any = {errors: [], warnings: []};
        await ghostSource.getTaskRunner(options).run(second);
        assert.equal(second.hasStoredSource, true);
        const replayed = JSON.parse(await readFile(join(second.fileCache.zipDir, 'ghost-import.json'), 'utf8'));
        assert.equal(replayed.data.posts[0].id, post.id);
        assert.equal(replayed.data.posts[0].html, post.html);
        assert.throws(() => second.migrateContext.db, /not initialized/);
    } finally {
        nock.cleanAll();
        await rm(tmpPath, {recursive: true, force: true});
    }
});

it('rewrites source links, publishes a ZIP with a report, and writes a failed report when a reread fails', async () => {
    const tmpPath = await mkdtemp(join(tmpdir(), 'mg-ghost-output-'));
    const url = 'https://ghost-source.example';
    const options = {
        url,
        apikey: '0123456789abcdef01234567:' + 'ab'.repeat(32),
        scrape: [],
        batch: 0,
        limit: 2,
        posts: true,
        pages: false,
        tmpPath,
        outputPath: tmpPath,
        cacheName: 'output',
        report: true,
        renderer: 'silent'
    };
    const posts = [
        {
            id: '0123456789abcdef01234567',
            url: `${url}/blog/first/`,
            title: 'First',
            slug: 'first',
            html: `<p><a href="${url}/blog/second/">Second</a> <a href="https://elsewhere.example/">Away</a></p>`,
            created_at: '2024-01-01T00:00:00Z'
        },
        {
            id: '0123456789abcdef01234568',
            url: `${url}/blog/second/`,
            title: 'Second',
            slug: 'second',
            html: '<p>Second</p>',
            created_at: '2024-01-02T00:00:00Z'
        }
    ];
    const scope = nock(url)
        .get('/ghost/api/admin/posts/')
        .query(true)
        .reply(200, {posts, meta: {pagination: {pages: 1, total: 2}}})
        .get('/ghost/api/admin/users/')
        .query(true)
        .reply(200, {users: []})
        .get('/ghost/api/admin/posts/')
        .query(true)
        .reply(200, {posts, meta: {pagination: {pages: 1, total: 2}}});
    try {
        const first: any = {errors: [], warnings: []};
        await ghostSource.getTaskRunner(options).run(first);
        assert.ok(scope.isDone());
        assert.deepEqual(first.summary, {selected: 2, imported: 2, skipped: 0});
        assert.equal(first.exportedFiles, 1);
        assert.equal(first.outputFile.path, join(tmpPath, first.outputName));
        assert.ok((await stat(first.outputFile.path)).size > 0);
        const report = JSON.parse(await readFile(first.reportFile.path, 'utf8'));
        assert.equal(report.summary.status, 'complete');
        assert.equal(report.summary.imported, 2);
        const exported = JSON.parse(await readFile(join(first.fileCache.zipDir, 'ghost-import.json'), 'utf8'));
        const html = exported.data.posts.find((post: any) => post.slug === 'first').html;
        assert.match(html, /href="\/blog\/second\/"/);
        assert.match(html, /href="https:\/\/elsewhere\.example\/"/);
        assert.deepEqual(
            (await readdir(first.fileCache.zipDir)).filter(name => name.endsWith('.json')),
            ['ghost-import.json']
        );

        nock(url)
            .get('/ghost/api/admin/posts/')
            .query(true)
            .reply(500, {errors: [{message: 'Down'}]});
        const failed: any = {errors: [], warnings: []};
        await assert.rejects(ghostSource.getTaskRunner({...options, rereadSource: true}).run(failed));
        assert.equal(dirname(failed.failedReport), tmpPath);
        assert.match(failed.failedReport, /\.failed-report\.json$/);
        assert.equal(JSON.parse(await readFile(failed.failedReport, 'utf8')).summary.status, 'failed');
        assert.throws(() => failed.migrateContext.db, /not initialized/);

        // Without --report, neither a report nor a failed report is written.
        const reports = async () => (await readdir(tmpPath)).filter(name => name.endsWith('.json')).sort();
        const before = await reports();
        const quiet: any = {errors: [], warnings: []};
        await ghostSource.getTaskRunner({...options, report: false}).run(quiet);
        assert.equal(quiet.reportFile, undefined);
        assert.equal(quiet.summary.imported, 2);
        nock(url)
            .get('/ghost/api/admin/posts/')
            .query(true)
            .reply(500, {errors: [{message: 'Down'}]});
        const quietFailure: any = {errors: [], warnings: []};
        await assert.rejects(
            ghostSource.getTaskRunner({...options, report: false, rereadSource: true}).run(quietFailure)
        );
        assert.equal(quietFailure.failedReport, undefined);
        assert.deepEqual(await reports(), before);
    } finally {
        nock.cleanAll();
        await rm(tmpPath, {recursive: true, force: true});
    }
});

const GHOST = 'https://ghost-source.example';
const APIKEY = '0123456789abcdef01234567:' + 'ab'.repeat(32);

/** A Ghost Admin API post, overridden by `values`. */
const ghostPost = (id: number, values: Record<string, unknown> = {}) => ({
    id: `0123456789abcdef0123456${id}`,
    url: `${GHOST}/blog/post-${id}/`,
    title: `Post ${id}`,
    slug: `post-${id}`,
    html: '<p>Body</p>',
    created_at: '2024-01-01T00:00:00Z',
    ...values
});

/** Serve `posts` and no pages or users from the source site's Admin API, for every request. */
function ghostApi(posts: any[]) {
    const meta = (total: number) => ({pagination: {pages: total ? 1 : 0, total}});
    return nock(GHOST)
        .persist()
        .get('/ghost/api/admin/posts/')
        .query(true)
        .reply(200, {posts, meta: meta(posts.length)})
        .get('/ghost/api/admin/pages/')
        .query(true)
        .reply(200, {pages: [], meta: meta(0)})
        .get('/ghost/api/admin/users/')
        .query(true)
        .reply(200, {users: [], meta: meta(0)});
}

async function setupGhost() {
    const directory = await mkdtemp(join(tmpdir(), 'mg-ghost-edge-'));
    return {
        directory,
        options: {
            url: GHOST,
            apikey: APIKEY,
            scrape: [] as string[],
            batch: 0,
            limit: 2,
            posts: true,
            pages: false,
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'edge',
            report: true,
            renderer: 'silent'
        }
    };
}

function closed(context: any) {
    assert.throws(() => context.migrateContext.db, /not initialized/);
}

/** Run the command with its console output silenced, returning what it logged and the exit code it set. */
async function runCommand(argv: any) {
    const logs = {info: [] as string[], error: [] as unknown[][]};
    const info = mock.method(ui.log, 'info', (...args: unknown[]) => logs.info.push(args.join(' ')));
    const error = mock.method(ui.log, 'error', (...args: unknown[]) => logs.error.push(args));
    try {
        await command.run(argv);
        return {...logs, exitCode: process.exitCode};
    } finally {
        info.mock.restore();
        error.mock.restore();
        process.exitCode = undefined;
    }
}

describe('Ghost API context pipeline edge cases', () => {
    beforeEach(() => nock.disableNetConnect());
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('links tag, author and renamed post URLs, and ignores URLs that are not web pages', async () => {
        const fx = await setupGhost();
        try {
            ghostApi([
                ghostPost(1, {
                    html: `<p><a href="${GHOST}/tag/news/">News</a> <a href="${GHOST}/author/writer/">Writer</a> <a href="${GHOST}/blog/again/post-1/">Again</a></p>`,
                    tags: [
                        {name: 'News', slug: 'news', url: `${GHOST}/tag/news/`},
                        {name: 'Plain', slug: 'plain'}
                    ],
                    authors: [
                        {name: 'Writer', slug: 'writer', email: 'writer@example.com', url: `${GHOST}/author/writer/`}
                    ]
                }),
                // A second post-1 is saved as post-1-2, so links to its source URL follow the new slug.
                ghostPost(2, {url: `${GHOST}/blog/again/post-1/`, slug: 'post-1'}),
                ghostPost(3, {url: 'not a url'}),
                ghostPost(4, {url: 'mailto:person@example.com'}),
                ghostPost(5, {url: undefined}),
                ghostPost(6, {url: `${GHOST}/blog/unnamed/`, slug: ''})
            ]);
            const context: any = {};
            await ghostSource.getTaskRunner({...fx.options, zip: false}).run(context);
            assert.equal(context.summary.imported, 6);
            const {data} = JSON.parse(await readFile(join(context.fileCache.zipDir, 'ghost-import.json'), 'utf8'));
            const first = data.posts.find((post: any) => post.title === 'Post 1');
            const renamed = data.posts.find((post: any) => post.title === 'Post 2');
            assert.match(first.html, /href="\/tag\/news\/"/);
            assert.match(first.html, /href="\/author\/writer\/"/);
            assert.equal(renamed.slug, 'post-1-2');
            assert.match(first.html, /href="\/blog\/again\/post-1-2\/"/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('rejects an invalid --postsPerFile before fetching', async () => {
        const fx = await setupGhost();
        try {
            const context: any = {};
            await assert.rejects(
                ghostSource.getTaskRunner({...fx.options, postsPerFile: 0}).run(context),
                /--postsPerFile must be a positive integer/
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('names the cache after the URL, labels batches and writes to the working directory without --outputPath', async () => {
        const fx = await setupGhost();
        const cwd = process.cwd();
        try {
            ghostApi([ghostPost(1)]);
            process.chdir(fx.directory);
            const context: any = {};
            const runner = ghostSource.getTaskRunner({
                ...fx.options,
                cacheName: undefined,
                outputPath: undefined,
                batch: 1,
                cache: false
            });
            await runner.run(context);
            assert.match(runner.tasks[0].title!, / batch 1$/);
            assert.equal(dirname(context.outputFile.path), process.cwd());
            assert.equal(dirname(context.reportFile.path), process.cwd());
            assert.notEqual(context.options.cacheName, 'edge');
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes the report into the cache when not zipping', async () => {
        const fx = await setupGhost();
        try {
            ghostApi([ghostPost(1)]);
            const context: any = {};
            await ghostSource.getTaskRunner({...fx.options, zip: false}).run(context);
            assert.equal(dirname(context.reportFile.path), context.fileCache.cacheDir);
            assert.equal(context.outputFile.type, 'directory');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('streams ZIP and report uploads, with or without a report', async () => {
        const fx = await setupGhost();
        try {
            ghostApi([ghostPost(1)]);
            for (const report of [true, false]) {
                const uploaded: string[] = [];
                const context: any = {};
                await ghostSource
                    .getTaskRunner({
                        ...fx.options,
                        report,
                        cacheName: `upload-${report}`,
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
                assert.equal(uploaded.length, report ? 2 : 1);
                assert.ok(uploaded[0].endsWith('.zip'));
                assert.match(context.outputFile.path, /^https:\/\/storage\.example\//);
                if (report) {
                    assert.match(context.reportFile.path, /^https:\/\/storage\.example\/.+\.report\.json$/);
                }
                closed(context);
            }
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('rejects storage adapters that resolve without consuming their readable body', async () => {
        const fx = await setupGhost();
        try {
            ghostApi([ghostPost(1)]);
            const context: any = {};
            await assert.rejects(
                ghostSource
                    .getTaskRunner({...fx.options, outputStorage: {upload: async () => 'ignored-stream'}})
                    .run(context),
                /consume the readable body/
            );
            assert.ok((await stat(context.recoveryFile)).size > 0);
            assert.ok((await stat(context.failedReport)).size > 0);
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps the original failure when the failed report cannot be written', async () => {
        const fx = await setupGhost();
        const write = mock.method(MigrateContext.prototype, 'writeMigrationReport', async () => {
            throw new Error('report write failed');
        });
        try {
            ghostApi([ghostPost(1)]);
            const context: any = {};
            await assert.rejects(
                ghostSource
                    .getTaskRunner({...fx.options, outputStorage: {upload: async () => 'ignored-stream'}})
                    .run(context),
                /report write failed/
            );
            assert.equal(context.failedReport, undefined);
            closed(context);
        } finally {
            write.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('reports failed asset downloads as warnings and closes the asset scraper', async () => {
        const fx = await setupGhost();
        try {
            ghostApi([ghostPost(1, {html: `<p><img src="${GHOST}/content/images/missing.jpg"></p>`})]);
            const image = nock(GHOST).get('/content/images/missing.jpg').reply(404);
            const context: any = {};
            await ghostSource.getTaskRunner({...fx.options, zip: false, scrape: ['assets']}).run(context);
            assert.ok(image.isDone());
            assert.equal(context.warningCount, 1);
            assert.throws(() => context.assetScraper.db.prepare('SELECT 1'));
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('labels asset progress by title, name or Ghost ID when an entity has no slug', async () => {
        const fx = await setupGhost();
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
            ghostApi([ghostPost(1)]);
            const context: any = {};
            await ghostSource.getTaskRunner({...fx.options, zip: false, scrape: ['all']}).run(context);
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

    it('reports content totals with --info, and records discovery failures', async () => {
        const fx = await setupGhost();
        try {
            ghostApi([ghostPost(1), ghostPost(2)]);
            const context: any = {errors: []};
            await ghostSource.getTaskRunner({...fx.options, info: true, cache: false}).run(context);
            assert.deepEqual(context.info.totals, {posts: 2, pages: 0, users: 0});
            assert.equal(context.migrateContext, undefined);
            assert.ok((await stat(context.fileCache.cacheDir)).isDirectory());

            nock.cleanAll();
            nock(GHOST)
                .get(/.*/)
                .reply(500, {errors: [{message: 'Down'}]});
            const failed: any = {errors: []};
            await ghostSource.getTaskRunner({...fx.options, info: true}).run(failed);
            assert.equal(failed.info, undefined);
            assert.equal(failed.errors[0].message, 'Failed to get content from Ghost API');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('Ghost API command', () => {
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
        assert.ok(flags.includes('--url'));
        assert.ok(flags.includes('--report'));
    });

    it('runs a migration, logging the summary and report', async () => {
        const fx = await setupGhost();
        try {
            ghostApi([ghostPost(1)]);
            const argv: any = {...fx.options, zip: false, veryVerbose: true};
            const result = await runCommand(argv);
            assert.equal(argv.verbose, true);
            assert.equal(result.exitCode, undefined);
            assert.equal(result.info[0], `Migrating from Ghost at ${GHOST}`);
            assert.match(result.info[1], /^1 imported, 0 warnings\. Report: .+\.report\.json$/);

            const quiet = await runCommand({...fx.options, zip: false, report: false, batch: 1});
            assert.deepEqual(quiet.info, ['Running batch 1 (groups of 2 posts)', '1 imported, 0 warnings.']);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs batch info with --info, and nothing more when discovery fails', async () => {
        const fx = await setupGhost();
        try {
            ghostApi([ghostPost(1)]);
            const result = await runCommand({...fx.options, info: true});
            assert.deepEqual(result.info, ['Batch info: 1 posts 1 batches.']);

            nock.cleanAll();
            nock(GHOST)
                .get(/.*/)
                .reply(500, {errors: [{message: 'Down'}]});
            const failed = await runCommand({...fx.options, info: true});
            assert.deepEqual(failed.info, []);
            assert.equal(failed.exitCode, undefined);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs failures and sets the exit code', async () => {
        const fx = await setupGhost();
        try {
            const result = await runCommand({...fx.options, postsPerFile: 0});
            assert.equal(result.exitCode, 1);
            assert.match(String(result.error[0][0]), /--postsPerFile must be a positive integer/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});
