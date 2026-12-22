import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {mkdtemp, writeFile, readFile, readdir, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Readable} from 'node:stream';
import nock from 'nock';
import fsUtils from '@tryghost/mg-fs-utils';
import {htmlToLexical} from '@tryghost/mg-html-lexical';
import {domUtils} from '@tryghost/mg-utils';
import source from '../sources/wp-xml.js';
import {MigrateContext, PostContext} from '@tryghost/mg-context';
import AssetScraper from '@tryghost/mg-assetscraper-db';
import WebScraper from '@tryghost/mg-webscraper';
import {ui} from '@tryghost/pretty-cli';
import command from '../commands/wp-xml.js';
import {recordRunner} from './helpers/record-runner.js';

const fixtures = fileURLToPath(new URL('../../src/test/fixtures/', import.meta.url));

const item = (id: string, date = '2024-01-01T00:00:00Z', status = 'publish') =>
    `<item><wp:post_id>${id}</wp:post_id><title>Title ${id}</title><wp:post_name>post-${id}</wp:post_name><link>https://example.com/post-${id}/</link><wp:post_type>post</wp:post_type><wp:status>${status}</wp:status><pubDate>${date}</pubDate><content:encoded><![CDATA[<p><a href="https://example.com/post-2/">Next</a></p>]]></content:encoded></item>`;
const xml = (items: string) => `<rss><channel><link>https://example.com</link>${items}</channel></rss>`;
async function setup(content: string | Buffer) {
    const directory = await mkdtemp(join(tmpdir(), 'wp-cli-'));
    const pathToFile = join(directory, 'input.xml');
    await writeFile(pathToFile, content);
    return {
        directory,
        options: {
            pathToFile,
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

describe('WordPress context pipeline', () => {
    it('registers HTML output, refresh, and chunk defaults', () => {
        assert.equal(command.defaults.postsPerFile, 2000);
        assert.equal(command.defaults.assetConcurrency, 5);
        assert.equal(command.defaults.rereadSource, false);
        assert.equal(command.defaults.report, false);
        assert.equal(command.defaults.removeDuplicateFeatureImage, true);
        assert.equal('fallBackHTMLCard' in command.defaults, false);
    });

    it('exports empty Jetpack blocks as HTML that converts to one empty Lexical paragraph', async t => {
        const fx = await setup(await readFile(join(fixtures, 'wp-empty-jetpack-blocks.xml')));
        t.after(() => rm(fx.directory, {recursive: true, force: true}));

        const context: any = {};
        await source.getTaskRunner({...fx.options, zip: false}).run(context);
        const {data} = JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8'));
        const [{html}] = data.posts;
        assert.doesNotMatch(html, /<!--/);
        assert.match(html, /<p><\/p>\s*$/);
        const {children} = htmlToLexical(html).root;
        assert.equal(children.length, 1);
        assert.equal(children[0].type, 'paragraph');
        assert.deepEqual(children[0].children, []);
    });

    it('exports the inline image and opening paragraph when replaying XML with feature image removal on or off', async t => {
        const fx = await setup(await readFile(join(fixtures, 'wp-leading-feature-images.xml')));
        t.after(() => rm(fx.directory, {recursive: true, force: true}));
        const image = 'https://example.com/NewIPSO.jpg';

        for (const options of [{}, {removeDuplicateFeatureImage: false}, {removeDuplicateFeatureImage: true}]) {
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, ...options}).run(context);
            const {data} = JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8'));
            const inline = data.posts.find((post: any) => post.title === 'Inline image');
            const standalone = data.posts.find((post: any) => post.title === 'Standalone image');
            assert.equal(inline.feature_image, image);
            assert.equal(standalone.feature_image, image);

            domUtils.processFragment(inline.html, doc => {
                const paragraphs = doc.$('p');
                assert.deepEqual(
                    paragraphs.map(p => p.textContent),
                    [
                        'A city news website has been ordered to publish a correction.',
                        'As previously reported, another title was censured.'
                    ]
                );
                assert.equal((paragraphs[0].firstChild as Element).getAttribute('src'), image);
                assert.equal(paragraphs[1].querySelector('a')!.getAttribute('href'), 'https://example.org/report/');
            });
            domUtils.processFragment(standalone.html, doc => {
                assert.equal(doc.text().trim(), 'Opening paragraph.');
                assert.deepEqual(
                    doc.$('img').map(img => img.getAttribute('src')),
                    options.removeDuplicateFeatureImage === false ? [image] : []
                );
            });
        }
    });

    it('writes no report or failed report unless asked, and uploads only the ZIP', async () => {
        const fx = await setup(xml(item('1')));
        const uploaded: any[] = [];
        try {
            const context: any = {};
            await source
                .getTaskRunner({
                    ...fx.options,
                    report: undefined,
                    outputStorage: {
                        async upload({body, fileName}: {body: Readable; fileName: string}) {
                            for await (const chunk of body) {
                                assert.ok(chunk.length);
                            }
                            uploaded.push(fileName);
                            return `https://storage.example/${fileName}`;
                        }
                    }
                })
                .run(context);
            assert.equal(context.reportFile, undefined);
            assert.equal(context.warningCount, 0);
            assert.deepEqual(uploaded, [context.outputName]);
            await writeFile(fx.options.pathToFile, xml(item('2', 'bad')));
            const failed: any = {};
            await assert.rejects(
                source.getTaskRunner({...fx.options, report: false, rereadSource: true}).run(failed),
                /Every selected/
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

    it('writes linked HTML chunks, durable reports and a ZIP; replays source and cleans obsolete chunks', async () => {
        const fx = await setup(xml(item('1') + item('2') + item('3', 'bad')));
        try {
            const first: any = {};
            const runner = recordRunner(source, {...fx.options, postsPerFile: 1});
            await runner.run(first);
            const fetching = runner.tasks.find(task => task.title === 'Fetching content')!;
            assert.equal(fetching.status, 'completed');
            assert.deepEqual(fetching.subtasks, []);
            assert.equal(fetching.output, null);
            closed(first);
            assert.deepEqual(first.summary, {selected: 3, imported: 2, skipped: 1});
            assert.equal(first.exportedFiles, 2);
            assert.equal(JSON.parse(await readFile(first.reportFile.path, 'utf8')).summary.status, 'complete');
            let importFiles = 0;
            fsUtils.zip.read(first.outputFile.path, (name, entry) => {
                if (/ghost-import-\d+\.json$/.test(name)) {
                    const content = JSON.parse(entry.getData().toString());
                    assert.ok(content.data.posts[0].html.includes('href="/post-2/"'));
                    assert.equal(content.data.posts[0].lexical, undefined);
                    importFiles++;
                }
            });
            assert.equal(importFiles, 2);
            const before = JSON.parse(await readFile(join(first.importDirectory, 'ghost-import-1.json'), 'utf8')).data
                .posts[0].id;
            await writeFile(join(first.importDirectory, '.mg-context-export-manifest.json'), '{}');
            const second: any = {};
            await source.getTaskRunner({...fx.options, zip: false, postsPerFile: 10, addTag: 'Rerun'}).run(second);
            await assert.rejects(stat(join(second.importDirectory, '.mg-context-export-manifest.json')), /ENOENT/);
            const result = JSON.parse(await readFile(join(second.importDirectory, 'ghost-import.json'), 'utf8'));
            assert.equal(result.data.posts[0].id, before);
            assert.ok(result.data.tags.some((tag: any) => tag.name === 'Rerun'));
            assert.equal(
                (await readdir(second.importDirectory)).some(name => /^ghost-import-\d+\.json$/.test(name)),
                false
            );
            assert.ok(second.reportFile.path.startsWith(second.fileCache.cacheDir));
            await writeFile(fx.options.pathToFile, xml(item('4')));
            const reused: any = {};
            await source.getTaskRunner({...fx.options, zip: false}).run(reused);
            assert.equal(reused.summary.imported, 2);
            const refreshed: any = {};
            await source.getTaskRunner({...fx.options, zip: false, rereadSource: true}).run(refreshed);
            assert.equal(refreshed.summary.imported, 1);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('streams ZIP/report uploads and preserves durable reports through cache cleanup', async () => {
        const fx = await setup(xml(item('1')));
        const uploaded: any[] = [];
        try {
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
            assert.equal(uploaded.length, 2);
            assert.match(context.outputFile.path, /^https:/);
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
            assert.ok((await readdir(fx.directory)).some(name => name.endsWith('.report.json')));
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('fails all-invalid exports, retains recovery files on upload failure, and closes resources', async () => {
        const fx = await setup(xml(item('1', 'bad')));
        try {
            const invalid: any = {};
            await assert.rejects(source.getTaskRunner(fx.options).run(invalid), /Every selected/);
            assert.equal(JSON.parse(await readFile(invalid.failedReport, 'utf8')).summary.status, 'failed');
            assert.equal(invalid.outputFile, undefined);
            closed(invalid);
            await writeFile(fx.options.pathToFile, xml(item('2')));
            const failed: any = {};
            let uploads = 0;
            await assert.rejects(
                source
                    .getTaskRunner({
                        ...fx.options,
                        rereadSource: true,
                        cache: false,
                        outputStorage: {
                            async upload({body}: {body: Readable}) {
                                for await (const unused of body) {
                                    assert.ok(unused.length);
                                }
                                if (++uploads === 2) {
                                    throw new Error('report upload failed');
                                }
                                return 'https://storage.example/zip';
                            }
                        }
                    })
                    .run(failed),
                /report upload failed/
            );
            assert.ok((await stat(failed.recoveryFile)).size > 0);
            assert.ok((await stat(failed.fileCache.cacheDir)).isDirectory());
            closed(failed);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('scrapes published metadata, skips drafts, downloads assets, and closes the asset database', async () => {
        const fx = await setup(xml(item('1') + item('2', undefined, 'draft')));
        nock.disableNetConnect();
        const web = nock('https://example.com')
            .get('/post-1/')
            .reply(
                200,
                '<html><head><title>Scraped title</title><meta name="description" content="Scraped description"><meta property="og:image" content="https://example.com/image.jpg"></head><body></body></html>'
            );
        const imageBytes = await readFile(
            new URL('../../../mg-assetscraper-db/src/test/fixtures/image.jpg', import.meta.url)
        );
        const image = nock('https://example.com')
            .get('/image.jpg')
            .reply(200, imageBytes, {'Content-Type': 'image/jpeg'});
        try {
            const context: any = {};
            const runner = recordRunner(source, {...fx.options, zip: false, scrape: ['all']});
            await runner.run(context);
            assert.ok(web.isDone());
            const scraping = runner.tasks.find(task => task.title === 'Fetch missing data via WebScraper')!;
            assert.equal(scraping.output, '2 of 2 posts');
            // The URL fetched for each post
            assert.deepEqual(
                scraping.subtasks.map(subtask => subtask.output),
                ['https://example.com/post-1/', null]
            );
            const assets = runner.tasks.find(task => task.title === 'Fetch images via AssetScraper')!;
            assert.deepEqual(
                assets.subtasks.map(subtask => subtask.title.split(': ', 2).join(' ')),
                ['1/5 Post', '2/5 Post', '3/5 Tag', '4/5 Tag', '5/5 Author']
            );
            assert.equal(assets.output, '2 posts, 2 tags, 1 author');
            assert.ok(assets.subtasks.every(subtask => subtask.status === 'completed'));
            const result = JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8'));
            const meta = result.data.posts_meta.find((row: any) => row.post_id === result.data.posts[0].id);
            assert.equal(meta.meta_title, 'Scraped title');
            assert.equal(meta.meta_description, 'Scraped description');
            assert.ok(image.isDone());
            assert.ok(meta.og_image.includes('/content/images/'));
            assert.ok((await readdir(context.fileCache.imageDir)).length > 0);
            context.assetScraper.close();
            closed(context);
        } finally {
            nock.cleanAll();
            nock.enableNetConnect();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('downloads assets from all posts with the chosen concurrency, and rejects an invalid one', async () => {
        const image = (id: string) =>
            `<item><wp:post_id>${id}</wp:post_id><title>Title ${id}</title><wp:post_name>post-${id}</wp:post_name><link>https://example.com/post-${id}/</link><wp:post_type>post</wp:post_type><wp:status>publish</wp:status><pubDate>2024-01-01T00:00:00Z</pubDate><content:encoded><![CDATA[<p><img src="https://example.com/${id}.jpg"><img src="https://example.com/shared.jpg"></p>]]></content:encoded></item>`;
        const fx = await setup(xml(image('1') + image('2') + image('3')));
        let active = 0;
        let maxActive = 0;
        const requested: string[] = [];
        const fetched = mock.method(AssetScraper.prototype, 'getRemoteMedia', async (url: string) => {
            requested.push(url);
            maxActive = Math.max(maxActive, ++active);
            await new Promise(resolve => {
                setTimeout(resolve, 20);
            });
            active -= 1;
            return {
                body: Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1'),
                headers: {'content-type': 'image/gif'},
                statusCode: 200
            };
        });
        try {
            const options = {...fx.options, zip: false, scrape: ['assets']};
            const context: any = {};
            await source.getTaskRunner({...options, assetConcurrency: 2}).run(context);
            assert.equal(maxActive, 2);
            assert.deepEqual(requested.sort(), [
                'https://example.com/1.jpg',
                'https://example.com/2.jpg',
                'https://example.com/3.jpg',
                'https://example.com/shared.jpg'
            ]);
            const {data} = JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8'));
            for (const post of data.posts) {
                assert.equal(post.html.match(/__GHOST_URL__\/content\/images\//g).length, 2);
                assert.doesNotMatch(post.html, /https:\/\/example\.com/);
            }
            for (const assetConcurrency of [0, 1.5]) {
                await assert.rejects(
                    source.getTaskRunner({...options, assetConcurrency}).run({} as any),
                    /`concurrency` must be a positive integer/
                );
            }
        } finally {
            fetched.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('treats an intentionally empty selection as a valid import', async () => {
        const fx = await setup(xml(item('1')));
        try {
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, posts: false}).run(context);
            assert.equal(context.summary.selected, 0);
            assert.equal(
                JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8')).data.posts
                    .length,
                0
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

it('reports optional destination author fetch failures without dropping valid posts', async () => {
    const fx = await setup(xml(item('1')));
    nock.disableNetConnect();
    const request = nock('https://destination.example.com')
        .get('/ghost/api/admin/users/')
        .query(true)
        .reply(401, {errors: [{message: 'Unauthorized'}]});
    try {
        const context: any = {};
        await source
            .getTaskRunner({
                ...fx.options,
                zip: false,
                ghostApiUrl: 'https://destination.example.com',
                ghostAdminKey:
                    '0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
            })
            .run(context);
        assert.ok(request.isDone());
        assert.equal(context.summary.imported, 1);
        const report = JSON.parse(await readFile(context.reportFile.path, 'utf8'));
        assert.ok(report.events.some((event: any) => event.details.operation === 'Ghost author matching'));
    } finally {
        nock.cleanAll();
        nock.enableNetConnect();
        await rm(fx.directory, {recursive: true, force: true});
    }
});

it('rejects storage adapters that resolve without consuming their readable body', async () => {
    const fx = await setup(xml(item('1')));
    try {
        const context: any = {};
        await assert.rejects(
            source.getTaskRunner({...fx.options, outputStorage: {upload: async () => 'ignored-stream'}}).run(context),
            /consume the readable body/
        );
        assert.ok((await stat(context.recoveryFile)).size > 0);
        closed(context);
    } finally {
        await rm(fx.directory, {recursive: true, force: true});
    }
});

it('reuses stored originals when the input file is no longer available', async () => {
    const fx = await setup(xml(item('1')));
    try {
        await source.getTaskRunner({...fx.options, zip: false}).run({});
        await rm(fx.options.pathToFile);
        const reused: any = {};
        const reusedRunner = recordRunner(source, {...fx.options, zip: false, addTag: 'Reused'});
        await reusedRunner.run(reused);
        const reusedTask = reusedRunner.tasks.find(task => task.title === 'Fetching content')!;
        assert.equal(reusedTask.status, 'completed');
        assert.equal(reusedTask.output, null);
        assert.equal(reused.summary.imported, 1);
        const failed: any = {};
        const failedRunner = recordRunner(source, {...fx.options, rereadSource: true});
        await assert.rejects(failedRunner.run(failed), /ENOENT/);
        const failedTask: any = failedRunner.tasks.find(task => task.title === 'Fetching content');
        assert.equal(failedTask.status, 'failed');
        assert.match(failedTask.output, /ENOENT/);
        assert.ok(failedTask.output.includes(fx.options.pathToFile));
        closed(failed);
        const previous: any = {};
        await source.getTaskRunner({...fx.options, zip: false}).run(previous);
        assert.equal(previous.summary.imported, 1);
    } finally {
        await rm(fx.directory, {recursive: true, force: true});
    }
});

it('closes resources on initialization, mapping, and export failures without replacing the delivered ZIP', async () => {
    const fx = await setup(xml(item('1')));
    try {
        const first: any = {};
        await source.getTaskRunner(fx.options).run(first);
        const zip = await readFile(first.outputFile.path);
        for (const [target, method, failure] of [
            [
                MigrateContext.prototype,
                'init',
                async () => {
                    throw new Error('init failed');
                }
            ],
            [
                AssetScraper.prototype,
                'init',
                async () => {
                    throw new Error('asset init failed');
                }
            ],
            [
                PostContext.prototype,
                'set',
                () => {
                    throw new Error('mapping defect');
                }
            ],
            [
                MigrateContext.prototype,
                'writeGhostJsonStream',
                () => {
                    throw new Error('export failed');
                }
            ]
        ]) {
            const change = mock.method(target as any, method as string, failure as () => never);
            const context: any = {};
            try {
                await assert.rejects(source.getTaskRunner({...fx.options, scrape: ['assets']}).run(context));
                closed(context);
                assert.equal(context.outputFile, undefined);
                assert.deepEqual(await readFile(first.outputFile.path), zip);
                context.assetScraper?.close();
            } finally {
                change.mock.restore();
            }
        }
    } finally {
        await rm(fx.directory, {recursive: true, force: true});
    }
});

it('reports remote scrape failures but propagates scraper cache and code failures', async () => {
    const fx = await setup(xml(item('1')));
    try {
        const change = mock.method(WebScraper.prototype, 'scrapeUrl', async () => {
            const error: Error & {errorType?: string} = new Error('optional fetch failure');
            error.errorType = 'ScrapeError';
            throw error;
        });
        try {
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['web']}).run(context);
            assert.equal(context.summary.imported, 1);
            assert.ok(context.warningCount > 0);
            assert.ok(
                JSON.parse(await readFile(context.reportFile.path, 'utf8')).events.some(
                    (event: any) => event.details.operation === 'Web scraping'
                )
            );
        } finally {
            change.mock.restore();
        }
        const broken = mock.method(WebScraper.prototype, 'scrapeUrl', async () => {
            throw new Error('cache write failed');
        });
        try {
            const context: any = {};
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

describe('WordPress context pipeline edge cases', () => {
    it('converts and post-processes scraped metadata', async () => {
        const fx = await setup(xml(item('1')));
        try {
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false}).run(context);
            const {config, postProcessor} = context.webScraper;
            const long = 'x'.repeat(600);
            for (const field of ['meta_description', 'og_description']) {
                assert.equal(config.posts[field].convert(''), undefined);
                assert.equal(config.posts[field].convert(long).length, 499);
            }
            assert.equal(config.posts.twitter_description.convert(long).length, 499);
            for (const field of ['feature_image_alt', 'feature_image_caption']) {
                assert.equal(config.posts[field].convert(''), null);
                assert.equal(config.posts[field].convert('  '), null);
            }
            assert.equal(config.posts.feature_image_alt.convert(long).length, 125);
            assert.equal(config.posts.feature_image_caption.convert('Caption'), 'Caption');
            assert.deepEqual(postProcessor({og_image: 'a.jpg'}, null, {}), {og_image: 'a.jpg'});
            assert.deepEqual(postProcessor({og_image: 'a.jpg'}, null, {featureImage: 'og:image'}), {
                og_image: 'a.jpg',
                feature_image: 'a.jpg'
            });
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('rejects an invalid --postsPerFile before reading', async () => {
        const fx = await setup(xml(item('1')));
        try {
            await assert.rejects(
                source.getTaskRunner({...fx.options, postsPerFile: 0}).run({}),
                /--postsPerFile must be a positive integer/
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('names the cache after the file and writes to the working directory without --outputPath', async () => {
        const fx = await setup(xml(item('1')));
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            const context: any = {};
            await source.getTaskRunner({...fx.options, cacheName: undefined, outputPath: undefined}).run(context);
            assert.equal(dirname(context.outputFile.path), process.cwd());
            assert.equal(dirname(context.reportFile.path), process.cwd());
            assert.match(context.fileCache.cacheName, /^wordpress-/);
            assert.notEqual(context.fileCache.cacheName, 'wordpress-test');
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('matches destination Ghost users', async () => {
        const fx = await setup(xml(item('1')));
        nock.disableNetConnect();
        const users = nock('https://destination.example.com')
            .get('/ghost/api/admin/users/')
            .query(true)
            .reply(200, {
                users: [{id: 'u1', name: 'Destination Admin', slug: 'admin', email: 'admin@example.com'}],
                meta: {pagination: {pages: 1}}
            });
        try {
            const context: any = {};
            await source
                .getTaskRunner({
                    ...fx.options,
                    zip: false,
                    ghostApiUrl: 'https://destination.example.com',
                    ghostAdminKey:
                        '0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
                })
                .run(context);
            assert.ok(users.isDone());
            assert.equal(context.summary.imported, 1);
            assert.equal(context.warningCount, 0);
        } finally {
            nock.cleanAll();
            nock.enableNetConnect();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('propagates destination author failures that are not fetch failures', async () => {
        const fx = await setup(xml(item('1')));
        nock.disableNetConnect();
        nock('https://destination.example.com')
            .get('/ghost/api/admin/users/')
            .query(true)
            .reply(200, {users: [], meta: {pagination: {pages: 1}}});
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
            const context: any = {};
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
                /disk full/
            );
            closed(context);
        } finally {
            write.mock.restore();
            nock.cleanAll();
            nock.enableNetConnect();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('scrapes linked posts and skips posts whose link is empty or missing', async () => {
        const entry = (id: string, link: string) =>
            `<item><wp:post_id>${id}</wp:post_id><title>Title ${id}</title><wp:post_name>post-${id}</wp:post_name>${link}<wp:post_type>post</wp:post_type><wp:status>publish</wp:status><pubDate>2024-01-01T00:00:00Z</pubDate><content:encoded><![CDATA[<p>Body</p>]]></content:encoded></item>`;
        const fx = await setup(
            xml(
                [
                    entry('1', '<link isPermaLink="true">https://example.com/post-1/</link>'),
                    entry('2', '<link isPermaLink="true"/>'),
                    entry('3', '')
                ].join('')
            )
        );
        const scraped: string[] = [];
        const scrapeUrl = mock.method(WebScraper.prototype, 'scrapeUrl', async (url: string) => {
            scraped.push(url);
            return {responseData: null} as any;
        });
        try {
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['web']}).run(context);
            assert.equal(context.summary.imported, 3);
            assert.deepEqual(scraped, ['https://example.com/post-1/']);
        } finally {
            scrapeUrl.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('reports failed asset downloads as warnings', async () => {
        const fx = await setup(
            xml(
                `<item><wp:post_id>1</wp:post_id><title>Title 1</title><wp:post_name>post-1</wp:post_name><link>https://example.com/post-1/</link><wp:post_type>post</wp:post_type><wp:status>publish</wp:status><pubDate>2024-01-01T00:00:00Z</pubDate><content:encoded><![CDATA[<p><img src="https://example.com/missing.jpg"></p>]]></content:encoded></item>`
            )
        );
        nock.disableNetConnect();
        const image = nock('https://example.com').get('/missing.jpg').reply(404);
        try {
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']}).run(context);
            assert.ok(image.isDone());
            assert.equal(context.warningCount, 1);
        } finally {
            nock.cleanAll();
            nock.enableNetConnect();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('WordPress XML command', () => {
    it('registers every option with sywac', () => {
        const flags: string[] = [];
        const sywac: any = {
            option(option: any) {
                flags.push(option.flags);
                return sywac;
            }
        };
        command.setup(sywac);
        assert.ok(flags.includes('--pathToFile'));
        assert.ok(flags.includes('--report'));
    });

    it('runs a migration, logging the summary and report', async () => {
        const fx = await setup(xml(item('1')));
        try {
            const argv: any = {...fx.options, zip: false, veryVerbose: true};
            const result = await runCommand(argv);
            assert.equal(argv.verbose, true);
            assert.equal(result.exitCode, undefined);
            assert.equal(result.info[0], `Migrating from export at ${fx.options.pathToFile}`);
            assert.match(result.info[1], /^1 imported, 0 skipped, 0 warnings\. Report: .+\.report\.json$/);

            const quiet = await runCommand({...fx.options, zip: false, report: false});
            assert.deepEqual(quiet.info, ['1 imported, 0 skipped, 0 warnings.']);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('stops when the co-authors file is missing', async () => {
        const result = await runCommand({pathToFile: 'input.xml', coAuthors: '/missing/co-authors.xml'});
        assert.deepEqual(result.error, [['Co-authors file not found: /missing/co-authors.xml']]);
        assert.equal(result.exitCode, 1);
    });

    it('logs failures and sets the exit code', async () => {
        const fx = await setup(xml(item('1')));
        try {
            const result = await runCommand({...fx.options, postsPerFile: 0});
            assert.equal(result.exitCode, 1);
            assert.match(String(result.error[0][0]), /--postsPerFile must be a positive integer/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});
