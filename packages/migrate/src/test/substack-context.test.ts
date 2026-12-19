import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {Readable} from 'node:stream';
import nock from 'nock';
import fsUtils from '@tryghost/mg-fs-utils';
import WebScraper from '@tryghost/mg-webscraper';
import AssetScraper from '@tryghost/mg-assetscraper-db';
import {MigrateContext} from '@tryghost/mg-context';
import {ui} from '@tryghost/pretty-cli';
import source, {postProcessor, scrapeConfig} from '../sources/substack.js';
import command from '../commands/substack.js';

/** A listr context, as these tests read it back after a run. */
type Ctx = Record<string, any>;

/** Ghost import JSON tables, by name. */
type GhostData = Record<string, Ctx[]>;

/** A migration report, as the runner writes it. */
interface Report {
    summary: Ctx;
    events: {type: string; details: Ctx}[];
}

interface RowOptions {
    date?: string;
    published?: string;
    type?: string;
}

const SITE = 'https://example.substack.com';
const HEADER = 'post_id,post_date,is_published,email_sent_at,type,audience,title,subtitle,podcast_url';

const row = (
    id: string,
    {date = '2024-01-01T00:00:00.000Z', published = 'true', type = 'newsletter'}: RowOptions = {}
) => `${id},${date},${published},,${type},everyone,Title ${id},,`;
const html = `<p><a href="${SITE}/p/second">Next</a></p>`;

/** Write a Substack export zip of `rows` with an HTML file for each ID in `withHtml`. */
async function writeExport(path: string, rows: string[], withHtml = rows.map(line => line.split(',')[0])) {
    const content = await mkdtemp(join(tmpdir(), 'substack-export-'));
    try {
        await mkdir(join(content, 'export', 'posts'), {recursive: true});
        await writeFile(join(content, 'export', 'posts.csv'), `${HEADER}\n${rows.join('\n')}\n`);
        for (const id of withHtml) {
            await writeFile(join(content, 'export', 'posts', `${id}.html`), html);
        }
        await mkdir(dirname(path), {recursive: true});
        await rm(path, {force: true});
        await fsUtils.zip.write(dirname(path), content, path.split('/').pop()!);
    } finally {
        await rm(content, {recursive: true, force: true});
    }
}

async function setup(rows = [row('1.first'), row('2.second')]) {
    const directory = await mkdtemp(join(tmpdir(), 'substack-cli-'));
    const pathToZip = join(directory, 'input', 'export.zip');
    await writeExport(pathToZip, rows);
    return {
        directory,
        pathToZip,
        options: {
            pathToZip,
            url: SITE,
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'test',
            scrape: ['none'],
            report: true,
            renderer: 'silent'
        }
    };
}

function closed(context: Ctx) {
    assert.throws(() => context.migrateContext.db, /not initialized/);
}

function zipImports(path: string) {
    const files: Record<string, {data: GhostData}> = {};
    fsUtils.zip.read(path, (name, entry) => {
        if (/ghost-import(?:-\d+)?\.json$/.test(name)) {
            files[name.split('/').pop()!] = JSON.parse(entry.getData().toString());
        }
    });
    return files;
}

const imported = async (context: Ctx): Promise<GhostData> =>
    JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8')).data;

describe('Substack context pipeline', () => {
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
            const context: Ctx = {};
            await source.getTaskRunner({...fx.options, report: false}).run(context);
            assert.equal(context.reportFile, undefined);
            assert.equal(context.summary.imported, 2);
            assert.equal(context.warningCount, 0);
            await writeExport(fx.pathToZip, [row('3.third')], []);
            const failed: Ctx = {};
            await assert.rejects(
                source.getTaskRunner({...fx.options, report: false, rereadSource: true}).run(failed),
                /Every selected Substack post was invalid/
            );
            assert.equal(failed.failedReport, undefined);
            assert.deepEqual(
                (await readdir(fx.directory)).filter(name => name.endsWith('.json')),
                []
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes linked HTML chunks, a report and a ZIP, then remaps stored records without reading', async () => {
        const fx = await setup([row('1.first'), row('2.second'), row('3.bad', {date: 'never'})]);
        try {
            const first: Ctx = {};
            const runner = source.getTaskRunner({...fx.options, postsPerFile: 1});
            await runner.run(first);
            const fetching = runner.tasks.find(task => task.title === 'Fetching content')!;
            assert.equal(fetching.isCompleted(), true);
            assert.equal(fetching.output, null);
            closed(first);
            assert.deepEqual(first.summary, {selected: 3, imported: 2, skipped: 1});
            assert.equal(first.exportedFiles, 2);
            assert.match(first.outputName, /^gh-substack-test-\d+\.zip$/);

            const report: Report = JSON.parse(await readFile(first.reportFile.path, 'utf8'));
            assert.equal(report.summary.status, 'complete');
            assert.equal(report.summary.warnings, 1);
            assert.ok(report.events.some(event => event.type === 'record:skipped'));

            const imports = zipImports(first.outputFile.path);
            assert.deepEqual(Object.keys(imports).sort(), ['ghost-import-1.json', 'ghost-import-2.json']);
            const [firstPost] = imports['ghost-import-1.json'].data.posts;
            assert.equal(firstPost.slug, 'first');
            assert.equal(firstPost.html, '<p><a href="/second/">Next</a></p>');
            assert.equal(firstPost.lexical, undefined);
            assert.deepEqual(
                imports['ghost-import-1.json'].data.tags.map(tag => tag.name),
                ['Newsletter', '#substack', '#substack-type-newsletter', '#substack-access-everyone']
            );

            // A second run maps the stored records again, even when the export has gone.
            await rm(fx.pathToZip);
            const reused: Ctx = {};
            const reusedRunner = source.getTaskRunner({...fx.options, zip: false, addTag: 'Rerun'});
            await reusedRunner.run(reused);
            assert.equal(reusedRunner.tasks.find(task => task.title === 'Fetching content')!.output, null);
            assert.equal(reused.summary.imported, 2);
            const result = await imported(reused);
            assert.equal(result.posts[0].id, firstPost.id);
            assert.ok(result.tags.some(tag => tag.name === 'Rerun'));
            assert.equal(
                (await readdir(reused.importDirectory)).some(name => /^ghost-import-\d+\.json$/.test(name)),
                false
            );
            assert.ok(reused.reportFile.path.startsWith(reused.fileCache.cacheDir));

            // --rereadSource reads the export again and replaces the stored source.
            const missing: Ctx = {};
            const missingRunner = source.getTaskRunner({...fx.options, zip: false, rereadSource: true});
            await assert.rejects(missingRunner.run(missing), /Unable to read zip file/);
            assert.equal(missingRunner.tasks.find(task => task.title === 'Fetching content')!.hasFailed(), true);
            assert.ok((await stat(missing.failedReport)).size > 0);
            closed(missing);
            await writeExport(fx.pathToZip, [row('4.fourth')]);
            const refreshed: Ctx = {};
            await source.getTaskRunner({...fx.options, zip: false, rereadSource: true}).run(refreshed);
            assert.equal(refreshed.summary.imported, 1);
            assert.deepEqual(
                (await imported(refreshed)).posts.map(post => post.slug),
                ['fourth']
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps exports that share a file name in separate workspaces', async () => {
        const fx = await setup();
        try {
            const otherZip = join(fx.directory, 'other', 'export.zip');
            await writeExport(otherZip, [row('9.other')]);
            const options = {...fx.options, cacheName: null, zip: false};
            const one: Ctx = {};
            await source.getTaskRunner(options).run(one);
            const two: Ctx = {};
            await source.getTaskRunner({...options, pathToZip: otherZip}).run(two);
            assert.notEqual(one.fileCache.cacheDir, two.fileCache.cacheDir);
            assert.equal(one.fileCache.cacheName, 'substack-export');
            assert.deepEqual(
                (await imported(two)).posts.map(post => post.slug),
                ['other']
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes a failed report when every selected post is invalid', async () => {
        const fx = await setup([row('1.first')]);
        try {
            await writeExport(fx.pathToZip, [row('1.first')], []);
            const invalid: Ctx = {};
            await assert.rejects(source.getTaskRunner(fx.options).run(invalid), /Every selected/);
            const report: Report = JSON.parse(await readFile(invalid.failedReport, 'utf8'));
            assert.equal(report.summary.status, 'failed');
            assert.ok(report.events.some(event => event.type === 'operation:failed'));
            assert.ok(report.events.some(event => event.details.reason === 'No HTML file in the export for this post'));
            assert.equal(invalid.outputFile, undefined);
            closed(invalid);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('treats an intentionally empty selection as a valid import', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {};
            await source.getTaskRunner({...fx.options, zip: false, posts: false}).run(context);
            assert.equal(context.summary.selected, 0);
            assert.equal((await imported(context)).posts.length, 0);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('streams ZIP and report uploads and cleans the cache', async () => {
        const fx = await setup();
        const uploaded: string[] = [];
        try {
            const context: Ctx = {};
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

    it('rejects storage adapters that resolve without consuming their readable body', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {};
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

    it('scrapes published posts for tags, authors and metadata, and downloads assets', async () => {
        const fx = await setup([row('1.first'), row('2.second', {published: 'false'})]);
        const page = await readFile(
            new URL('../../src/test/fixtures/substack-e2e-scrape.html', import.meta.url),
            'utf8'
        );
        const imageBytes = await readFile(
            new URL('../../../mg-assetscraper-db/src/test/fixtures/image.jpg', import.meta.url)
        );
        nock.disableNetConnect();
        const web = nock(SITE).get('/p/first').reply(200, page, {'Content-Type': 'text/html'});
        const image = nock('https://substack-post-media.s3.amazonaws.com')
            .get('/public/images/og-image.jpg')
            .reply(200, imageBytes, {'Content-Type': 'image/jpeg'});
        try {
            const context: Ctx = {};
            const runner = source.getTaskRunner({...fx.options, zip: false, scrape: ['all'], wait_after_scrape: 1});
            await runner.run(context);
            assert.ok(web.isDone());
            assert.ok(image.isDone());
            const scraping = runner.tasks.find(task => task.title === 'Fetch missing data via WebScraper')!;
            assert.deepEqual(
                scraping.subtasks.map(subtask => [subtask.title, subtask.output]),
                [['Posts (2/2)', null]]
            );
            const assets = runner.tasks.find(task => task.title === 'Fetch images via AssetScraper')!;
            assert.deepEqual(
                assets.subtasks.map(subtask => [subtask.title, subtask.output]),
                [
                    ['Posts (2/2)', null],
                    ['Tags (6/6)', null],
                    ['Authors (1/1)', null]
                ]
            );

            const result = await imported(context);
            const post = result.posts.find(item => item.slug === 'first')!;
            assert.equal(
                post.feature_image,
                '__GHOST_URL__/content/images/substack-post-media-s3-amazonaws-com/public/images/og-image.jpg'
            );
            const meta = result.posts_meta.find(item => item.post_id === post.id)!;
            assert.equal(meta.meta_title, 'Plain Text - Test Author');
            const tags = result.posts_tags
                .filter(pt => pt.post_id === post.id)
                .sort((a, b) => a.sort_order - b.sort_order)
                .map(pt => result.tags.find(tag => tag.id === pt.tag_id)!.name);
            assert.deepEqual(tags, [
                'Tech',
                'Testing',
                'Newsletter',
                '#substack',
                '#substack-type-newsletter',
                '#substack-access-everyone'
            ]);
            assert.deepEqual(
                result.users.map(user => user.slug),
                ['testauthor']
            );
            assert.equal(result.posts_authors.length, 1);
            closed(context);
        } finally {
            nock.cleanAll();
            nock.enableNetConnect();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('reports remote scrape failures but propagates scraper cache and code failures', async () => {
        const fx = await setup([row('1.first')]);
        try {
            const change = mock.method(WebScraper.prototype, 'scrapeUrl', async () => {
                const error: Error & {errorType?: string} = new Error('optional fetch failure');
                error.errorType = 'ScrapeError';
                throw error;
            });
            try {
                const context: Ctx = {};
                await source.getTaskRunner({...fx.options, zip: false, scrape: ['web']}).run(context);
                assert.equal(context.summary.imported, 1);
                assert.equal(context.warningCount, 1);
                const report: Report = JSON.parse(await readFile(context.reportFile.path, 'utf8'));
                assert.ok(report.events.some(event => event.details.url === `${SITE}/p/first`));
            } finally {
                change.mock.restore();
            }
            const broken = mock.method(WebScraper.prototype, 'scrapeUrl', async () => {
                throw new Error('cache write failed');
            });
            try {
                const context: Ctx = {};
                await assert.rejects(
                    source.getTaskRunner({...fx.options, zip: false, scrape: ['web']}).run(context),
                    /cache write failed/
                );
                closed(context);
                assert.equal(context.outputFile, undefined);
            } finally {
                broken.mock.restore();
            }
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('reports optional destination author fetch failures without dropping valid posts', async () => {
        const fx = await setup([row('1.first')]);
        nock.disableNetConnect();
        const request = nock('https://destination.example.com')
            .get('/ghost/api/admin/users/')
            .query(true)
            .reply(401, {errors: [{message: 'Unauthorized'}]});
        try {
            const context: Ctx = {};
            await source
                .getTaskRunner({
                    ...fx.options,
                    zip: false,
                    email: 'person@example.com',
                    useMetaAuthor: false,
                    ghostApiUrl: 'https://destination.example.com',
                    ghostAdminKey:
                        '0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
                })
                .run(context);
            assert.ok(request.isDone());
            assert.equal(context.summary.imported, 1);
            assert.deepEqual(
                (await imported(context)).users.map(user => user.email),
                ['person@example.com']
            );
            const report: Report = JSON.parse(await readFile(context.reportFile.path, 'utf8'));
            assert.ok(report.events.some(event => event.details.operation === 'Ghost author matching'));
        } finally {
            nock.cleanAll();
            nock.enableNetConnect();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('rejects an invalid --postsPerFile before reading', async () => {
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

describe('Substack scrape config and post processor', () => {
    it('trims long descriptions and leaves missing ones empty', () => {
        const long = 'x'.repeat(600);
        for (const field of ['meta_description', 'og_description', 'twitter_description'] as const) {
            assert.equal(scrapeConfig.posts[field].convert(long), 'x'.repeat(499));
        }
        assert.equal(scrapeConfig.posts.meta_description.convert(undefined), undefined);
        assert.equal(scrapeConfig.posts.og_description.convert(''), undefined);
    });

    it('logs and skips scripts it cannot parse', () => {
        const log = mock.method(console, 'log', () => {});
        try {
            const processed = postProcessor(
                {
                    scripts: [
                        {content: 'window._analyticsConfig = JSON.parse("not json")'},
                        {content: 'window._preloads = JSON.parse("not json")'},
                        {content: '{"@type": "NewsArticle", "author": [{"name": "No identifier"}]}'}
                    ]
                },
                {}
            );
            assert.deepEqual(processed.tags, []);
            assert.equal(processed.authors, undefined);
            assert.deepEqual(
                log.mock.calls.map(call => call.arguments[0]),
                ['Error parsing tags', 'Error parsing tags', 'Error parsing authors']
            );
        } finally {
            log.mock.restore();
        }
    });

    it('ignores ld+json authors when useMetaAuthor is false, and pages without authors', () => {
        const article =
            '{"@type":"NewsArticle","author":{"name":"A","url":"https://substack.com/@a","identifier":"user:1"}}';
        assert.equal(postProcessor({scripts: [{content: article}]}, {}, {useMetaAuthor: false}).authors, undefined);
        assert.equal(postProcessor({scripts: [{content: '{"@type":"NewsArticle"}'}]}, {}).authors, undefined);
    });

    it('drops the Substack subscribe card images', () => {
        const card =
            'https://substackcdn.com/image/fetch/https%3A%2F%2Fsubstack.com%2Fimg%2Ftwitter%2Fsubscribe-card.jpg';
        assert.deepEqual(postProcessor({og_image: card, twitter_image: card, feature_image: card}, {}), {
            og_image: '',
            twitter_image: '',
            feature_image: ''
        });
        assert.deepEqual(postProcessor({og_image: 'a.jpg', twitter_image: 'b.jpg', feature_image: 'c.jpg'}, {}), {
            og_image: 'a.jpg',
            twitter_image: 'b.jpg',
            feature_image: 'c.jpg'
        });
    });
});

describe('Substack runner edge cases', () => {
    it('writes the ZIP and report to the working directory without --outputPath', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            const context: Ctx = {};
            await source.getTaskRunner({...fx.options, outputPath: undefined}).run(context);
            assert.equal(dirname(context.outputFile.path), process.cwd());
            assert.equal(dirname(context.reportFile.path), process.cwd());
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('matches authors to destination Ghost users', async () => {
        const fx = await setup([row('1.first')]);
        nock.disableNetConnect();
        const request = nock('https://destination.example.com')
            .get('/ghost/api/admin/users/')
            .query(true)
            .reply(200, {
                users: [{id: 'ghost-user', slug: 'person', name: 'Person', email: 'person@example.com'}],
                meta: {pagination: {pages: 1}}
            });
        try {
            const context: Ctx = {};
            await source
                .getTaskRunner({
                    ...fx.options,
                    zip: false,
                    email: 'person@example.com',
                    useMetaAuthor: false,
                    ghostApiUrl: 'https://destination.example.com',
                    ghostAdminKey:
                        '0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
                })
                .run(context);
            assert.ok(request.isDone());
            assert.equal(context.warningCount, 0);
            assert.deepEqual(
                (await imported(context)).users.map(user => user.email),
                ['person@example.com']
            );
        } finally {
            nock.cleanAll();
            nock.enableNetConnect();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('propagates destination author failures that are not fetch failures', async () => {
        const fx = await setup([row('1.first')]);
        nock.disableNetConnect();
        nock('https://destination.example.com')
            .get('/ghost/api/admin/users/')
            .query(true)
            .reply(200, {users: [], meta: {pagination: {pages: 1}}});
        const write = mock.method(fsUtils.FileCache.prototype, 'writeTmpFile', async () => {
            throw new Error('users cache write failed');
        });
        try {
            const context: Ctx = {};
            await assert.rejects(
                source
                    .getTaskRunner({
                        ...fx.options,
                        zip: false,
                        ghostApiUrl: 'https://destination.example.com',
                        ghostAdminKey:
                            '0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
                    })
                    .run(context),
                /users cache write failed/
            );
            closed(context);
        } finally {
            write.mock.restore();
            nock.cleanAll();
            nock.enableNetConnect();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('processes assets of entities without a slug', async () => {
        const fx = await setup([row('1.first')]);
        const entities = [
            {get: () => undefined, data: {title: 'A title'}},
            {get: () => undefined, data: {name: 'A name'}},
            {get: () => undefined, data: {}, ghostId: 'an-id'}
        ];
        const labels: unknown[] = [];
        const authors = mock.method(MigrateContext.prototype, 'forEachAuthor', async (callback: any) => {
            for (const entity of entities) {
                await callback(entity);
            }
        });
        const assets = mock.method(AssetScraper.prototype, 'processAssets', async (entity: any) => {
            if (entities.includes(entity)) {
                labels.push(entity);
            }
        });
        try {
            const context: Ctx = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']}).run(context);
            assert.deepEqual(labels, entities);
            closed(context);
        } finally {
            authors.mock.restore();
            assets.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records failed asset downloads as warnings', async () => {
        const fx = await setup([row('1.first')]);
        const content = await mkdtemp(join(tmpdir(), 'substack-export-'));
        try {
            await mkdir(join(content, 'export', 'posts'), {recursive: true});
            await writeFile(join(content, 'export', 'posts.csv'), `${HEADER}\n${row('1.first')}\n`);
            await writeFile(
                join(content, 'export', 'posts', '1.first.html'),
                '<p><img src="https://substack-post-media.s3.amazonaws.com/public/images/missing.jpg"></p>'
            );
            await rm(fx.pathToZip, {force: true});
            await fsUtils.zip.write(dirname(fx.pathToZip), content, 'export.zip');
        } finally {
            await rm(content, {recursive: true, force: true});
        }
        nock.disableNetConnect();
        const missing = nock('https://substack-post-media.s3.amazonaws.com')
            .get('/public/images/missing.jpg')
            .reply(404);
        try {
            const context: Ctx = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']}).run(context);
            assert.ok(missing.isDone());
            assert.equal(context.warningCount, 1);
            const report: Report = JSON.parse(await readFile(context.reportFile.path, 'utf8'));
            assert.ok(report.events.some(event => event.details.url?.endsWith('/missing.jpg')));
        } finally {
            nock.cleanAll();
            nock.enableNetConnect();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps the original failure when the failed report cannot be written', async () => {
        const fx = await setup([row('1.first')]);
        await writeExport(fx.pathToZip, [row('1.first')], []);
        const write = mock.method(MigrateContext.prototype, 'writeMigrationReport', async () => {
            throw new Error('disk full');
        });
        try {
            const context: Ctx = {};
            await assert.rejects(source.getTaskRunner(fx.options).run(context), /Every selected Substack post/);
            assert.equal(context.failedReport, undefined);
            closed(context);
        } finally {
            write.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('runs with a default context', async () => {
        const fx = await setup();
        try {
            const result = await source.getTaskRunner({...fx.options, zip: false}).run();
            assert.equal(result.summary.imported, 2);
            assert.deepEqual(result.errors, []);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('Substack command', () => {
    it('runs a migration and logs its summary, report and cache', async () => {
        const fx = await setup();
        const info = mock.method(ui.log, 'info', () => {});
        try {
            const argv: Ctx = {...command.defaults, ...fx.options, url: `${SITE}/`, zip: false, veryVerbose: true};
            await command.run(argv);
            assert.equal(argv.url, SITE);
            assert.equal(argv.verbose, true);
            const messages = info.mock.calls.map(call => String(call.arguments[0]));
            assert.equal(messages[0], `Migrating from export at ${fx.pathToZip}`);
            assert.match(messages[1], /^2 imported, 0 skipped, 0 warnings\. Report: /);
            assert.match(messages[2], /^Cached files can be found at /);
        } finally {
            info.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs a quiet run without a report', async () => {
        const fx = await setup();
        const info = mock.method(ui.log, 'info', () => {});
        try {
            await command.run({...command.defaults, ...fx.options, zip: false, report: false});
            assert.deepEqual(
                info.mock.calls.map(call => call.arguments[0]),
                ['2 imported, 0 skipped, 0 warnings.']
            );
        } finally {
            info.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs failures and sets the exit code', async () => {
        const error = mock.method(ui.log, 'error', () => {});
        const info = mock.method(ui.log, 'info', () => {});
        try {
            await command.run({...command.defaults, url: SITE, postsPerFile: 0, verbose: true, renderer: 'silent'});
            assert.equal(process.exitCode, 1);
            assert.match(String(error.mock.calls[0].arguments[0]), /--postsPerFile must be a positive integer/);
            assert.equal(info.mock.callCount(), 1);
        } finally {
            process.exitCode = undefined;
            error.mock.restore();
            info.mock.restore();
        }
    });

    it('registers its options with sywac', () => {
        const flags: string[] = [];
        const sywac = {
            option(option: {flags: string}) {
                flags.push(option.flags);
                return sywac;
            }
        };
        command.setup(sywac);
        assert.ok(flags.includes('--pathToZip'));
        assert.ok(flags.includes('--ghostApiUrl'));
    });
});
