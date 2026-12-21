import {createReadStream} from 'node:fs';
import {stat, rename, rm, mkdir, mkdtemp, opendir} from 'node:fs/promises';
import {join, resolve, basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Readable} from 'node:stream';
import {MigrateContext} from '@tryghost/mg-context';
import type {AuthorContext, JsonObject, MappingSummary, PostContext, TagContext} from '@tryghost/mg-context';
import MgWebScraper from '@tryghost/mg-webscraper';
import MgAssetScraper from '@tryghost/mg-assetscraper-db';
import MgLinkFixer from '@tryghost/mg-linkfixer';
import fsUtils from '@tryghost/mg-fs-utils';
import {makeTaskRunner} from '@tryghost/listr-smart-renderer';
import {ingest, map, sourceSite, sourceUrl} from '@tryghost/mg-wp-xml';
import {streamGhostUsers, GhostUserFetchError} from '@tryghost/mg-ghost-authors';
import type {WordPressOptions} from '@tryghost/mg-wp-xml';
import type {Argv, RunContext, Task, TaskRunner} from '../lib/types.js';

type FileCache = InstanceType<typeof fsUtils.FileCache>;

/** A post, tag or author the asset scraper visits. */
type AssetEntity = PostContext | TagContext | AuthorContext;

/** MigrateContext's forEachPost / forEachTag / forEachAuthor, as the asset loop calls them by name. */
type EntityIterator = (
    callback: (entity: AssetEntity) => Promise<void>,
    options?: {batchSize?: number}
) => Promise<void>;

/** Where the finished ZIP and report go in place of `--outputPath`, when a caller supplies one. */
interface OutputStorage {
    upload(file: {body: Readable; fileName: string; size: number}): Promise<string>;
}

/** Options the WordPress XML source reads: the command's flags plus `outputStorage` from callers. */
interface WpXmlSourceOptions extends WordPressOptions {
    pathToFile: string;
    scrape: string[];
    zip: boolean;
    cache: boolean;
    report: boolean;
    postsPerFile: number;
}

/** What the WordPress XML tasks store on the listr context as they run. */
interface WpXmlContext extends RunContext {
    options: WpXmlSourceOptions;
    fileCache: FileCache;
    allowScrape: {web: boolean; assets: boolean};
    outputName: string;
    reportFile?: {path: string; size?: number};
    migrateContext: MigrateContext;
    sourceSite: {url: string; site: string};
    webScraper: MgWebScraper;
    assetScraper?: MgAssetScraper;
    linkFixer: MgLinkFixer;
    summary: MappingSummary;
    exportedFiles: number;
    exportStaging?: string;
    importDirectory: string;
}

const scrapeConfig = {
    posts: {
        meta_title: {
            selector: 'title'
        },
        meta_description: {
            selector: 'meta[name="description"]',
            attr: 'content',
            convert: (x: string) => {
                if (!x) {
                    return;
                }
                return x.slice(0, 499);
            }
        },
        og_image: {
            selector: 'meta[property="og:image"]',
            attr: 'content'
        },
        og_title: {
            selector: 'meta[property="og:title"]',
            attr: 'content'
        },
        og_description: {
            selector: 'meta[property="og:description"]',
            attr: 'content',
            convert: (x: string) => {
                if (!x) {
                    return;
                }
                return x.slice(0, 499);
            }
        },
        twitter_image: {
            selector: 'meta[name="twitter:image"], meta[name="twitter:image:src"]',
            attr: 'content'
        },
        twitter_title: {
            selector: 'meta[name="twitter:title"]',
            attr: 'content'
        },
        twitter_description: {
            selector: 'meta[name="twitter:description"]',
            attr: 'content',
            convert: (x: string) => {
                return x.slice(0, 499);
            }
        },
        feature_image_alt: {
            selector: 'img[class*="wp-post-image"], .post-thumbnail img, .featured-image img',
            attr: 'alt',
            convert: (x: string) => {
                if (!x || x.trim() === '') {
                    return null;
                }
                return x.slice(0, 125);
            }
        },
        feature_image_caption: {
            selector: '.wp-caption-text, .featured-image figcaption, .post-thumbnail figcaption',
            convert: (x: string) => {
                if (!x || x.trim() === '') {
                    return null;
                }
                return x;
            }
        }
    }
};

const postProcessor = (scrapedData: Record<string, any>, _data: unknown, options: Argv) => {
    if (options.featureImage === 'og:image' && scrapedData.og_image) {
        scrapedData.feature_image = scrapedData.og_image;
    }

    return scrapedData;
};

const getTaskRunner = (suppliedOptions: Argv): TaskRunner => {
    const options = {
        scrape: ['all'],
        zip: true,
        cache: true,
        report: false,
        postsPerFile: 2000,
        ...suppliedOptions
    } as WpXmlSourceOptions;
    const tasks: Task[] = [
        {
            title: 'Initializing',
            task: async (ctx: WpXmlContext) => {
                if (!Number.isSafeInteger(options.postsPerFile) || options.postsPerFile < 1) {
                    throw new Error('--postsPerFile must be a positive integer');
                }
                ctx.options = options;
                ctx.fileCache = new fsUtils.FileCache(
                    `wordpress-${options.cacheName || fsUtils.utils.cacheNameFromPath(options.pathToFile)}`,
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
                        allowAllDomains: true,
                        retainFailures: false,
                        strictErrors: true,
                        onFailure: failure =>
                            ctx.migrateContext.recordDiagnostic('operation:warning', failure as unknown as JsonObject)
                    });
                    await ctx.assetScraper.init();
                }
                ctx.linkFixer = new MgLinkFixer();
            }
        },
        {
            title: 'Fetching content',
            task: async (ctx: WpXmlContext, task) => {
                try {
                    if (!ctx.migrateContext.sources.hasCompletedIngestion || options.rereadSource) {
                        task.output = `Reading ${options.pathToFile}`;
                        await ingest(options.pathToFile, ctx.migrateContext, {replace: Boolean(options.rereadSource)});
                    } else {
                        task.output = 'Reading stored WordPress content';
                    }
                    ctx.sourceSite = await sourceSite(ctx.migrateContext);
                    task.output = null;
                } catch (error) {
                    task.output = (error as Error).message;
                    throw error;
                }
            }
        },
        {
            title: 'Map WordPress content',
            task: async (ctx: WpXmlContext, task) => {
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
                ctx.summary = await map(options, ctx.migrateContext, {fileCache: ctx.fileCache, ghostUsers: users()});
                task.output = `${ctx.summary.imported} imported, ${ctx.summary.skipped} skipped`;
                if (ctx.summary.skipped > 0 && ctx.summary.imported === 0) {
                    throw new Error('Every selected WordPress item was invalid. See the migration report.');
                }
            }
        },
        {
            title: 'Fetch missing data via WebScraper',
            skip: (ctx: WpXmlContext) => !ctx.allowScrape.web,
            task: (ctx: WpXmlContext, task) => {
                const scrape = async (post: PostContext, subtask: {output: unknown}) => {
                    if (post.get('status') === 'draft') {
                        return;
                    }
                    // Fetch failures are optional; setter/processor errors are not.
                    const original = ctx.migrateContext.sources.get('item', post.lookupKey!)!;
                    const item = JSON.parse(original.content);
                    const link = typeof item.link === 'string' ? item.link : item.link?.['#text'] || '';
                    const url = sourceUrl(link, ctx.sourceSite.url);
                    if (!url) {
                        return;
                    }
                    subtask.output = url;
                    let response;
                    try {
                        response = await ctx.webScraper.scrapeUrl(
                            url,
                            scrapeConfig.posts,
                            post.ghostId!,
                            options.wait_after_scrape || 100
                        );
                    } catch (error) {
                        if ((error as {errorType?: string}).errorType !== 'ScrapeError') throw error;
                        ctx.migrateContext.recordDiagnostic('operation:warning', {
                            operation: 'Web scraping',
                            url,
                            reason: (error as Error).message
                        });
                        return;
                    }
                    post.webscrapeData = response.responseData;
                    const processed = postProcessor(response.responseData, null, options);
                    for (const [field, value] of Object.entries(processed || {})) {
                        if (field in post.schema.shape && value !== null && value !== undefined && value !== '') {
                            post.set(field, value);
                        }
                    }
                };
                // One counted sub-task rather than one per post, so memory does not grow with the site.
                return task.newListr(
                    [
                        {
                            title: 'Posts',
                            task: async (_ctx, subtask) => {
                                let processed = 0;
                                const total = ctx.migrateContext.db.stmts.countPosts.get()!.count;
                                subtask.title = `Posts (${processed}/${total})`;
                                await ctx.migrateContext.forEachPost(
                                    async post => {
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
            skip: (ctx: WpXmlContext) => !ctx.allowScrape.assets,
            task: (ctx: WpXmlContext, task) =>
                task.newListr(
                    [
                        ['Posts', 'forEachPost', 'countPosts'] as const,
                        ['Tags', 'forEachTag', 'countUsedTags'] as const,
                        ['Authors', 'forEachAuthor', 'countUsedAuthors'] as const
                    ].map(([title, iterate, count]) => ({
                        title,
                        task: async (_ctx, subtask) => {
                            let processed = 0;
                            const total = ctx.migrateContext.db.stmts[count].get()!.count;
                            subtask.title = `${title} (${processed}/${total})`;
                            await (ctx.migrateContext as unknown as Record<typeof iterate, EntityIterator>)[iterate](
                                async entity => {
                                    subtask.output =
                                        entity.get('slug') || entity.data.title || entity.data.name || entity.ghostId;
                                    await ctx.assetScraper!.processAssets(entity);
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
            task: async (ctx: WpXmlContext) =>
                ctx.migrateContext.forEachPost(
                    post => ctx.linkFixer.fixPost(post, (url: string) => ctx.migrateContext.findLink(url)),
                    {batchSize: 25}
                )
        },
        {
            title: 'Write Ghost import JSON files',
            task: async (ctx: WpXmlContext) => {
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
                const entries = await opendir(ctx.fileCache.zipDir);
                for await (const entry of entries) {
                    if (
                        entry.isFile() &&
                        (entry.name === '.mg-context-export-manifest.json' ||
                            /^(?:ghost-import(?:-\d+)?|wordpress|posts)\.json$/.test(entry.name))
                    ) {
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
            task: async (ctx: WpXmlContext) => {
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
                                const remotePath = await (options.outputStorage as OutputStorage).upload({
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
