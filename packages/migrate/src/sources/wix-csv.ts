import {createReadStream} from 'node:fs';
import type {ReadStream} from 'node:fs';
import {stat, rename, rm, mkdir, mkdtemp, opendir} from 'node:fs/promises';
import {join, resolve, basename, dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {MigrateContext} from '@tryghost/mg-context';
import type {JsonObject, MappingSummary, MigrateBase} from '@tryghost/mg-context';
import MgAssetScraper from '@tryghost/mg-assetscraper-db';
import MgLinkFixer from '@tryghost/mg-linkfixer';
import fsUtils from '@tryghost/mg-fs-utils';
import {ingest, map} from '@tryghost/mg-wix-csv';
import type {WixOptions} from '@tryghost/mg-wix-csv';
import {makeTaskRunner} from '@tryghost/listr-smart-renderer';
import {streamGhostUsers, GhostUserFetchError} from '@tryghost/mg-ghost-authors';
import type {Argv, RunContext, Task, TaskRunner} from '../lib/types.js';

type FileCache = InstanceType<typeof fsUtils.FileCache>;

/** Where `--outputStorage` sends the finished files; `upload` must consume the body before resolving. */
interface OutputStorage {
    upload(file: {body: ReadStream; fileName: string; size: number}): Promise<string>;
}

/** The options a WixCsv run reads, after defaults are applied. */
interface WixCsvRunOptions extends WixOptions {
    posts: string;
    scrape: string[];
    zip: boolean;
    cache: boolean;
    report: boolean;
    postsPerFile: number;
    rereadSource?: boolean;
    cacheName?: string | null;
    tmpPath?: string;
    outputPath?: string | null;
    ghostApiUrl?: string | null;
    ghostAdminKey?: string | null;
    outputStorage?: OutputStorage | null;
}

/** The context a WixCsv run fills in. */
interface WixCsvContext extends RunContext {
    options: WixCsvRunOptions;
    fileCache: FileCache;
    allowScrape: {assets: boolean};
    outputName: string;
    reportFile?: {path: string; size?: number};
    migrateContext: MigrateContext;
    assetScraper?: MgAssetScraper;
    linkFixer: MgLinkFixer;
    summary: MappingSummary;
    exportedFiles: number;
    exportStaging?: string;
    importDirectory: string;
    warningCount: number;
    outputFile: {path: string; size?: number; type?: string};
    recoveryFile?: string;
    failedReport?: string;
}

type EntityIterator = 'forEachPost' | 'forEachTag' | 'forEachAuthor';
type EntityCounter = 'countPosts' | 'countUsedTags' | 'countUsedAuthors';
type EntityIteratorFn = (
    callback: (entity: MigrateBase) => Promise<void>,
    options: {batchSize: number}
) => Promise<void>;

// Small dependency seam so source initialization can be tested without real cache/scraper setup.
const dependencies: {
    AssetScraper: typeof MgAssetScraper;
    FileCache: typeof fsUtils.FileCache;
    LinkFixer: typeof MgLinkFixer;
} = {
    AssetScraper: MgAssetScraper,
    FileCache: fsUtils.FileCache,
    LinkFixer: MgLinkFixer
};

const defaultOptions = {scrape: ['assets'], zip: true, cache: true, report: false, postsPerFile: 2000};

const initialize = (suppliedOptions: Argv): Task => {
    const options: WixCsvRunOptions = {...defaultOptions, ...suppliedOptions} as WixCsvRunOptions;
    return {
        title: 'Initializing Workspace',
        task: async (ctx: WixCsvContext, task) => {
            if (!Number.isSafeInteger(options.postsPerFile) || options.postsPerFile < 1) {
                throw new Error('--postsPerFile must be a positive integer');
            }
            ctx.options = options;
            // Without --cacheName the workspace is keyed by the CSV's full path, so exports that share a file name
            // never share stored source data.
            const source = resolve(options.posts);
            ctx.fileCache = new dependencies.FileCache(
                options.cacheName
                    ? `wix-csv-${options.cacheName}`
                    : join(dirname(source), `wix-csv-${basename(source)}`),
                {tmpPath: options.tmpPath}
            );
            const selected = new Set(options.scrape);
            ctx.allowScrape = {
                assets: ['assets', 'img', 'media', 'files'].some(value => selected.has(value))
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
            if (ctx.allowScrape.assets) {
                ctx.assetScraper = new dependencies.AssetScraper(ctx.fileCache, {
                    domains: ['http://static.wixstatic.com', 'https://static.wixstatic.com'],
                    retainFailures: false,
                    strictErrors: true,
                    onFailure: failure =>
                        ctx.migrateContext.recordDiagnostic('operation:warning', failure as unknown as JsonObject)
                });
                await ctx.assetScraper.init();
            }
            ctx.linkFixer = new dependencies.LinkFixer();
            task.output = `Workspace initialized at ${ctx.fileCache.cacheDir}`;
        }
    };
};

const getFullTaskList = (suppliedOptions: Argv): Task[] => {
    const options: WixCsvRunOptions = {...defaultOptions, ...suppliedOptions} as WixCsvRunOptions;
    return [
        initialize(options),
        {
            title: 'Fetching content',
            task: async (ctx: WixCsvContext, task) => {
                try {
                    if (!ctx.migrateContext.sources.hasCompletedIngestion || options.rereadSource) {
                        task.output = `Reading ${options.posts}`;
                        await ingest(options.posts, ctx.migrateContext, {replace: Boolean(options.rereadSource)});
                    } else {
                        task.output = 'Reading stored Wix content';
                    }
                    task.output = null;
                } catch (error) {
                    task.output = (error as Error).message;
                    throw error;
                }
            }
        },
        {
            title: 'Map Wix content',
            task: async (ctx: WixCsvContext, task) => {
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
                                reason: error.message
                            });
                        }
                    }
                }
                ctx.summary = await map(options, ctx.migrateContext, {ghostUsers: users()});
                task.output = `${ctx.summary.imported} imported, ${ctx.summary.skipped} skipped`;
                if (ctx.summary.skipped > 0 && ctx.summary.imported === 0) {
                    throw new Error('Every selected Wix post was invalid. See the migration report.');
                }
            }
        },
        {
            title: 'Fetch images via AssetScraper',
            skip: (ctx: WixCsvContext) => !ctx.allowScrape.assets,
            task: (ctx: WixCsvContext, task) =>
                task.newListr(
                    (
                        [
                            ['Posts', 'forEachPost', 'countPosts'],
                            ['Tags', 'forEachTag', 'countUsedTags'],
                            ['Authors', 'forEachAuthor', 'countUsedAuthors']
                        ] as [string, EntityIterator, EntityCounter][]
                    ).map(([title, iterate, count]) => ({
                        title,
                        task: async (_ctx: unknown, subtask) => {
                            let processed = 0;
                            const total = (ctx.migrateContext.db.stmts[count].get() as {count: number}).count;
                            subtask.title = `${title} (${processed}/${total})`;
                            await (ctx.migrateContext as unknown as Record<EntityIterator, EntityIteratorFn>)[iterate](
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
            task: async (ctx: WixCsvContext) =>
                ctx.migrateContext.forEachPost(
                    post => ctx.linkFixer.fixPost(post, url => ctx.migrateContext.findLink(url)),
                    {batchSize: 25}
                )
        },
        {
            title: 'Write Ghost import JSON files',
            task: async (ctx: WixCsvContext) => {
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
            task: async (ctx: WixCsvContext) => {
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
                                const remotePath = await options.outputStorage!.upload({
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
};

const getTaskRunner = (suppliedOptions: Argv): TaskRunner => {
    const options: WixCsvRunOptions = {...defaultOptions, ...suppliedOptions} as WixCsvRunOptions;
    const runner = makeTaskRunner(getFullTaskList(options), {...options, topLevel: true});
    const run = runner.run.bind(runner);
    runner.run = async (context: WixCsvContext = {errors: [], warnings: []} as RunContext as WixCsvContext) => {
        let succeeded = false;
        try {
            // Nested so the rethrowing catch leaves no unreachable path between it and the finally.
            try {
                const result = await run(context);
                succeeded = true;
                return result;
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
            }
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
    };
    return runner;
};

export default {
    dependencies,
    initialize,
    getFullTaskList,
    getTaskRunner
};
