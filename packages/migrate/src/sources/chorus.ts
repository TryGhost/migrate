import {createReadStream} from 'node:fs';
import {stat, rename, rm, mkdir, mkdtemp, opendir} from 'node:fs/promises';
import {join, resolve, basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {MigrateContext} from '@tryghost/mg-context';
import MgWebScraper from '@tryghost/mg-webscraper';
import MgLinkFixer from '@tryghost/mg-linkfixer';
import fsUtils from '@tryghost/mg-fs-utils';
import {ingest, map, entryUrl} from '@tryghost/mg-chorus';
import {makeTaskRunner} from '@tryghost/listr-smart-renderer';
import {streamGhostUsers, GhostUserFetchError} from '@tryghost/mg-ghost-authors';
import type {Readable} from 'node:stream';
import type {MappingSummary, PostContext} from '@tryghost/mg-context';
import type {ScrapeResponse} from '@tryghost/mg-webscraper';
import type {ChorusOptions} from '@tryghost/mg-chorus';
import type {Argv, RunContext, Task, TaskRunner} from '../lib/types.js';

type TaskWrapper = Parameters<Task['task']>[1];
type FileCache = InstanceType<typeof fsUtils.FileCache>;

/** Where a caller can send the finished ZIP and report instead of the output directory. */
interface OutputStorage {
    upload(file: {body: Readable; fileName: string; size: number}): Promise<string>;
}

interface ChorusRunOptions extends ChorusOptions {
    entries: string[];
    scrape: string[];
    zip: boolean;
    cache: boolean;
    report: boolean;
    postsPerFile: number;
    outputStorage?: OutputStorage;
}

interface ChorusContext extends RunContext {
    options: ChorusRunOptions;
    fileCache: FileCache;
    allowScrape: {web: boolean};
    outputName: string;
    reportFile?: {path: string; size?: number};
    migrateContext: MigrateContext;
    webScraper: MgWebScraper;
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
        }
    }
};

const getTaskRunner = (suppliedOptions: Argv): TaskRunner => {
    const options = {
        scrape: ['all'],
        zip: true,
        cache: true,
        report: false,
        postsPerFile: 2000,
        ...suppliedOptions
    } as ChorusRunOptions;
    const tasks: Task[] = [
        {
            title: 'Initializing',
            task: async (ctx: ChorusContext) => {
                if (!Number.isSafeInteger(options.postsPerFile) || options.postsPerFile < 1) {
                    throw new Error('--postsPerFile must be a positive integer');
                }
                if (!options.entries?.length) {
                    throw new Error('--entries needs at least one Chorus export zip or directory');
                }
                ctx.options = options;
                // Without --cacheName the workspace is keyed by every export's full path, so different exports never
                // share stored source data. FileCache hashes the whole name and shows its last segment.
                const sources = options.entries.map(entry => resolve(entry));
                ctx.fileCache = new fsUtils.FileCache(
                    options.cacheName
                        ? `chorus-${options.cacheName}`
                        : `${sources.join('\n')}/chorus-${basename(sources[0])}`,
                    {tmpPath: options.tmpPath}
                );
                const selected = new Set(options.scrape);
                ctx.allowScrape = {web: selected.has('all') || selected.has('web')};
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
                ctx.webScraper = new MgWebScraper(ctx.fileCache, scrapeConfig);
                ctx.linkFixer = new MgLinkFixer();
            }
        },
        {
            title: 'Fetching content',
            task: async (ctx: ChorusContext, task: TaskWrapper) => {
                try {
                    if (!ctx.migrateContext.sources.hasCompletedIngestion || options.rereadSource) {
                        task.output = `Reading ${options.entries.join(', ')}`;
                        await ingest(options.entries, ctx.migrateContext, {replace: Boolean(options.rereadSource)});
                    } else {
                        task.output = 'Reading stored Chorus content';
                    }
                    task.output = null;
                } catch (error) {
                    task.output = (error as Error).message;
                    throw error;
                }
            }
        },
        {
            title: 'Map Chorus content',
            task: async (ctx: ChorusContext, task: TaskWrapper) => {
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
                ctx.summary = await map(options, ctx.migrateContext, {ghostUsers: users()});
                task.output = `${ctx.summary.imported} imported, ${ctx.summary.skipped} skipped`;
                if (ctx.summary.skipped > 0 && ctx.summary.imported === 0) {
                    throw new Error('Every selected Chorus entry was invalid. See the migration report.');
                }
            }
        },
        {
            title: 'Fetch missing data via WebScraper',
            skip: (ctx: ChorusContext) => !ctx.allowScrape.web,
            task: (ctx: ChorusContext, task: TaskWrapper) => {
                const scrape = async (post: PostContext, subtask: TaskWrapper) => {
                    // Every mapped post has its entry's URL on the live site.
                    const url = entryUrl(
                        JSON.parse(ctx.migrateContext.sources.get('entry', post.lookupKey!)!.content)
                    )!;
                    subtask.output = url;
                    // Fetch failures are optional; setter errors are not.
                    let response: ScrapeResponse;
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
                    for (const [field, value] of Object.entries(response.responseData)) {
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
                                const total = (ctx.migrateContext.db.stmts.countPosts.get() as {count: number}).count;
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
            title: 'Update links in HTML via LinkFixer',
            task: async (ctx: ChorusContext) =>
                ctx.migrateContext.forEachPost(
                    post => ctx.linkFixer.fixPost(post, url => ctx.migrateContext.findLink(url)),
                    {batchSize: 25}
                )
        },
        {
            title: 'Write Ghost import JSON files',
            task: async (ctx: ChorusContext) => {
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
            task: async (ctx: ChorusContext) => {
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
    const runner = makeTaskRunner(tasks, {...options, topLevel: true});
    const run = runner.run.bind(runner);
    runner.run = async (context: Partial<ChorusContext> = {errors: [], warnings: []}) => {
        let succeeded = false;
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
            /* c8 ignore next -- the catch always rethrows, so it never falls through to finally */
        } finally {
            await context.migrateContext?.close();
            if (succeeded && !options.cache && options.zip) {
                await context.fileCache!.emptyCurrentCacheDir();
            }
        }
    };
    return runner;
};

export default {getTaskRunner};
