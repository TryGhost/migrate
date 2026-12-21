import {createReadStream} from 'node:fs';
import {stat, rename, rm, mkdir, mkdtemp, opendir} from 'node:fs/promises';
import {join, resolve, basename, dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {MigrateContext, type AuthorContext, type PostContext, type TagContext} from '@tryghost/mg-context';
import MgWebScraper, {type ScrapeResponse} from '@tryghost/mg-webscraper';
import MgAssetScraper from '@tryghost/mg-assetscraper-db';
import MgLinkFixer from '@tryghost/mg-linkfixer';
import fsUtils from '@tryghost/mg-fs-utils';
import {ingest, map, applyScrapedData, type BeehiivOptions, type ScrapedRelation} from '@tryghost/mg-beehiiv';
import {slugify} from '@tryghost/string';
import {makeTaskRunner} from '@tryghost/listr-smart-renderer';
import {streamGhostUsers, GhostUserFetchError} from '@tryghost/mg-ghost-authors';
import type {Argv, RunContext, Task, TaskRunner} from '../lib/types.js';

const scrapeConfig = {
    posts: {
        meta_description: {
            selector: 'meta[name="description"]',
            attr: 'content'
        },
        og_title: {
            selector: 'meta[property="og:title"]',
            attr: 'content'
        },
        og_description: {
            selector: 'meta[property="og:description"]',
            attr: 'content'
        },
        twitter_title: {
            selector: 'meta[property="twitter:title"]',
            attr: 'content'
        },
        twitter_description: {
            selector: 'meta[property="twitter:description"]',
            attr: 'content'
        },
        authors: {
            // We cannot rely on tags being available as HTML elements because of gating. They are available
            // as JSON, but the script tag they're in has no ID, so we need to look at all script tags, and
            // only process the tag that contains `window.__remixContext`.
            listItem: 'script',
            data: {
                authors: {
                    how: 'html',
                    convert: (x: string) => {
                        if (x && x.includes('window.__remixContext')) {
                            let theAuthors: string[] = [];

                            let remixContent = x.replace('window.__remixContext =', '');
                            remixContent = remixContent.replace(/;$/, '');

                            const parsed = JSON.parse(remixContent);

                            const parsedAuthors = parsed.state.loaderData['routes/p/$slug'].post.authors;

                            parsedAuthors.forEach((person: {name: string}) => {
                                theAuthors.push(person.name);
                            });

                            return theAuthors;
                        } else {
                            return;
                        }
                    }
                }
            }
        }
    }
};

/** Turn the scraped author names into authors, or use the default author when the page lists none. */
const postProcessor = (scrapedData: Record<string, any>, data: unknown, options: Argv) => {
    if (scrapedData.authors && scrapedData.authors.length > 0) {
        let realAuthors: ScrapedRelation[] = [];

        scrapedData.authors.forEach((block: {authors?: string[]}) => {
            if (!block.authors) {
                return;
            }

            block.authors.forEach(author => {
                const authorSlug = slugify(author);
                const authorEmail = `${authorSlug}@example.com`;

                realAuthors.push({
                    data: {
                        slug: authorSlug,
                        name: author,
                        email: authorEmail
                    }
                });
            });
        });

        delete scrapedData.author;
        scrapedData.authors = realAuthors;
    } else {
        const defaultAuthorName = options.defaultAuthorName ?? 'Author';
        const defaultAuthorSlug = slugify(defaultAuthorName);
        const defaultAuthorEmail = `${defaultAuthorSlug}@example.com`;

        scrapedData.authors = [
            {
                data: {
                    slug: defaultAuthorSlug,
                    name: defaultAuthorName,
                    email: defaultAuthorEmail
                }
            }
        ];
    }

    return scrapedData;
};

const getTaskRunner = (suppliedOptions: Argv): TaskRunner => {
    const options: Argv = {
        scrape: ['all'],
        zip: true,
        cache: true,
        report: false,
        postsPerFile: 2000,
        ...suppliedOptions
    };
    const tasks: Task[] = [
        {
            title: 'Initializing',
            task: async (ctx: RunContext) => {
                if (!Number.isSafeInteger(options.postsPerFile) || options.postsPerFile < 1) {
                    throw new Error('--postsPerFile must be a positive integer');
                }
                ctx.options = options;
                // Without --cacheName the workspace is keyed by the CSV's full path, so exports that share a
                // file name never share stored source data.
                const source = resolve(options.posts);
                ctx.fileCache = new fsUtils.FileCache(
                    options.cacheName
                        ? `beehiiv-${options.cacheName}`
                        : join(dirname(source), `beehiiv-${basename(source)}`),
                    {tmpPath: options.tmpPath}
                );
                const selected = new Set(options.scrape);
                ctx.allowScrape = {
                    web: selected.has('all') || selected.has('web'),
                    assets: ['all', 'assets', 'img', 'media', 'files'].some(value => selected.has(value))
                };
                ctx.outputName = ctx.fileCache.defaultZipFileName;
                if (options.report) {
                    const reportName = ctx.outputName.replace(/\.zip$/, '.report.json');
                    ctx.reportFile = {
                        path: options.zip
                            ? resolve(options.outputPath || process.cwd(), reportName)
                            : join(ctx.fileCache.cacheDir, reportName)
                    };
                }
                ctx.migrateContext = new MigrateContext({dbPath: join(ctx.fileCache.tmpDir, 'mg-context.sqlite')});
                await ctx.migrateContext.init();
                ctx.webScraper = new MgWebScraper(ctx.fileCache, scrapeConfig, postProcessor);
                if (ctx.allowScrape.assets) {
                    ctx.assetScraper = new MgAssetScraper(ctx.fileCache, {
                        domains: ['http://media.beehiiv.com', 'https://media.beehiiv.com'],
                        retainFailures: false,
                        strictErrors: true,
                        onFailure: failure => ctx.migrateContext.recordDiagnostic('operation:warning', failure)
                    });
                    await ctx.assetScraper.init();
                }
                ctx.linkFixer = new MgLinkFixer();
            }
        },
        {
            title: 'Fetching content',
            task: async (ctx: RunContext, task) => {
                try {
                    if (!ctx.migrateContext.sources.hasCompletedIngestion || options.rereadSource) {
                        task.output = `Reading ${options.posts}`;
                        await ingest(options.posts, ctx.migrateContext, {replace: Boolean(options.rereadSource)});
                    } else {
                        task.output = 'Reading stored beehiiv content';
                    }
                    task.output = null;
                } catch (error) {
                    task.output = (error as Error).message;
                    throw error;
                }
            }
        },
        {
            title: 'Map beehiiv content',
            task: async (ctx: RunContext, task) => {
                async function* users() {
                    if (options.ghostApiUrl && options.ghostAdminKey) {
                        try {
                            yield* streamGhostUsers({
                                apiUrl: options.ghostApiUrl,
                                adminKey: options.ghostAdminKey,
                                fileCache: ctx.fileCache
                            });
                        } catch (error) {
                            if (!(error instanceof GhostUserFetchError)) {
                                throw error;
                            }
                            ctx.migrateContext.recordDiagnostic('operation:warning', {
                                operation: 'Ghost author matching',
                                reason: (error as Error).message
                            });
                        }
                    }
                }
                ctx.summary = await map(options as BeehiivOptions, ctx.migrateContext, {ghostUsers: users()});
                task.output = `${ctx.summary.imported} imported, ${ctx.summary.skipped} skipped`;
                if (ctx.summary.skipped > 0 && ctx.summary.imported === 0) {
                    throw new Error('Every selected beehiiv post was invalid. See the migration report.');
                }
            }
        },
        {
            title: 'Fetch missing data via WebScraper',
            skip: (ctx: RunContext) => !ctx.allowScrape.web,
            task: (ctx: RunContext, task) => {
                const scrape = async (post: PostContext, subtask: {output: unknown}) => {
                    // Drafts and posts without a URL have no page to scrape.
                    const url = JSON.parse(ctx.migrateContext.sources.get('post', post.lookupKey).content).url;
                    if (post.get('status') === 'draft' || !url) {
                        return;
                    }
                    // Fetch failures are optional; setter/processor errors are not.
                    subtask.output = url;
                    let response: ScrapeResponse;
                    try {
                        response = await ctx.webScraper.scrapeUrl(
                            url,
                            scrapeConfig.posts,
                            post.ghostId,
                            options.wait_after_scrape || 100
                        );
                    } catch (error) {
                        if ((error as Error & {errorType?: string}).errorType !== 'ScrapeError') throw error;
                        ctx.migrateContext.recordDiagnostic('operation:warning', {
                            operation: 'Web scraping',
                            url,
                            reason: (error as Error).message
                        });
                        return;
                    }
                    post.webscrapeData = response.responseData;
                    // The page's authors, or the default author, come from the post processor.
                    const processed = postProcessor({...response.responseData}, {html: post.get('html')}, options);
                    applyScrapedData(post, processed, options as BeehiivOptions);
                };
                // One counted sub-task rather than one per post, so memory does not grow with the site.
                return task.newListr(
                    [
                        {
                            title: 'Posts',
                            task: async (_ctx, subtask) => {
                                let processed = 0;
                                const total = ctx.migrateContext.db.stmts.countPosts.get().count;
                                subtask.title = `Posts (${processed}/${total})`;
                                await ctx.migrateContext.forEachPost(
                                    async (post: PostContext) => {
                                        await scrape(post, subtask);
                                        subtask.title = `Posts (${++processed}/${total})`;
                                    },
                                    {batchSize: 25}
                                );
                                subtask.output = null;
                            }
                        }
                    ],
                    {concurrent: false, exitOnError: true}
                );
            }
        },
        {
            title: 'Fetch images via AssetScraper',
            skip: (ctx: RunContext) => !ctx.allowScrape.assets,
            task: (ctx: RunContext, task) =>
                task.newListr(
                    [
                        ['Posts', 'forEachPost', 'countPosts'],
                        ['Tags', 'forEachTag', 'countUsedTags'],
                        ['Authors', 'forEachAuthor', 'countUsedAuthors']
                    ].map(([title, iterate, count]) => ({
                        title,
                        task: async (_ctx, subtask) => {
                            let processed = 0;
                            const total = ctx.migrateContext.db.stmts[count].get().count;
                            subtask.title = `${title} (${processed}/${total})`;
                            await ctx.migrateContext[iterate](
                                async (entity: PostContext | TagContext | AuthorContext) => {
                                    subtask.output =
                                        entity.get('slug') || entity.data.title || entity.data.name || entity.ghostId;
                                    await ctx.assetScraper.processAssets(entity);
                                    subtask.title = `${title} (${++processed}/${total})`;
                                },
                                {batchSize: 25}
                            );
                            subtask.output = null;
                        }
                    })),
                    {concurrent: false, exitOnError: true}
                )
        },
        {
            title: 'Update links in HTML via LinkFixer',
            task: async (ctx: RunContext) =>
                ctx.migrateContext.forEachPost(
                    (post: PostContext) =>
                        ctx.linkFixer.fixPost(post, (url: string) => ctx.migrateContext.findLink(url)),
                    {batchSize: 25}
                )
        },
        {
            title: 'Write Ghost import JSON files',
            task: async (ctx: RunContext) => {
                ctx.exportedFiles = 0;
                ctx.exportStaging = await mkdtemp(join(ctx.fileCache.tmpDir, 'export-'));
                for await (const _file of ctx.migrateContext.writeGhostJsonStream(ctx.exportStaging, {
                    batchSize: options.postsPerFile,
                    filename: 'ghost-import'
                })) {
                    ctx.exportedFiles++;
                    ctx.importDirectory = ctx.fileCache.zipDir;
                }
                ctx.warningCount = ctx.migrateContext.countWarnings();
                if (ctx.reportFile) {
                    await ctx.migrateContext.writeMigrationReport(ctx.reportFile.path, {
                        ...ctx.summary,
                        warnings: ctx.warningCount,
                        status: 'complete',
                        files: ctx.exportedFiles
                    });
                    ctx.reportFile.size = (await stat(ctx.reportFile.path)).size;
                }
                // The runner owns these filenames; publish only after every chunk and report succeeds.
                for await (const entry of await opendir(ctx.fileCache.zipDir)) {
                    if (entry.isFile() && /^ghost-import(?:-\d+)?\.json$/.test(entry.name)) {
                        await rm(join(ctx.fileCache.zipDir, entry.name));
                    }
                }
                for await (const entry of await opendir(ctx.exportStaging)) {
                    await rename(join(ctx.exportStaging, entry.name), join(ctx.fileCache.zipDir, entry.name));
                }
                await rm(ctx.exportStaging, {recursive: true});
                ctx.exportStaging = undefined;
                if (!options.zip) ctx.outputFile = {path: ctx.importDirectory, type: 'directory'};
            }
        },
        {
            title: 'Write Ghost import ZIP',
            skip: () => !options.zip,
            task: async (ctx: RunContext) => {
                const outputDir = resolve(options.outputPath || process.cwd());
                await mkdir(outputDir, {recursive: true});
                const finalPath = join(outputDir, ctx.outputName);
                const temporaryName = `.${randomUUID()}.zip`;
                const temporaryPath = join(outputDir, temporaryName);
                try {
                    await fsUtils.zip.write(outputDir, ctx.fileCache.zipDir, temporaryName);
                    if (options.outputStorage && typeof options.outputStorage === 'object') {
                        const upload = async (path: string, fileName: string) => {
                            const body = createReadStream(path);
                            try {
                                const remotePath = await options.outputStorage.upload({
                                    body,
                                    fileName,
                                    size: (await stat(path)).size
                                });
                                if (!body.readableEnded) {
                                    throw new Error(
                                        'outputStorage.upload must consume the readable body before resolving'
                                    );
                                }
                                return remotePath;
                            } finally {
                                body.destroy();
                            }
                        };
                        const remoteZip = await upload(temporaryPath, basename(finalPath));
                        if (ctx.reportFile) {
                            const remoteReport = await upload(ctx.reportFile.path, basename(ctx.reportFile.path));
                            ctx.reportFile = {...ctx.reportFile, path: remoteReport};
                        }
                        ctx.outputFile = {path: remoteZip, size: (await stat(temporaryPath)).size};
                        await rm(temporaryPath);
                    } else {
                        await rename(temporaryPath, finalPath);
                        ctx.outputFile = {path: finalPath, size: (await stat(finalPath)).size};
                    }
                } catch (error) {
                    // Failed uploads retain the local ZIP for recovery.
                    ctx.recoveryFile = temporaryPath;
                    throw error;
                }
            }
        }
    ];
    const runner = makeTaskRunner(tasks, {...options, topLevel: true});
    const run = runner.run.bind(runner);
    runner.run = async (context: RunContext = {errors: [], warnings: []}) => {
        let succeeded = false;
        let result;
        try {
            result = await run(context);
            succeeded = true;
        } catch (error) {
            if (context.reportFile && context.migrateContext) {
                try {
                    context.migrateContext.recordDiagnostic('operation:failed', {reason: (error as Error).message});
                    const failurePath = context.reportFile.path.replace(/\.report\.json$/, '.failed-report.json');
                    await context.migrateContext.writeMigrationReport(failurePath, {
                        ...context.summary,
                        status: 'failed'
                    });
                    context.failedReport = failurePath;
                } catch {
                    // Preserve the original failure if initialization/report writing failed too.
                }
            }
            throw error;
        } finally {
            try {
                context.assetScraper?.close();
            } finally {
                await context.migrateContext?.close();
            }
            if (succeeded && !options.cache && options.zip) {
                await context.fileCache.emptyCurrentCacheDir();
            }
        }
        return result;
    };
    return runner;
};

export default {getTaskRunner};

export {scrapeConfig, postProcessor};
