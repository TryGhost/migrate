import {join} from 'node:path';
import {readdir, copyFile} from 'node:fs/promises';
import fsUtils from '@tryghost/mg-fs-utils';
import csvIngest from '@tryghost/mg-curated-members-csv';
import {makeTaskRunner} from '@tryghost/listr-smart-renderer';
import prettyMilliseconds from 'pretty-ms';
import type {CuratedMember, CuratedMembers, CuratedMembersOptions} from '@tryghost/mg-curated-members-csv';
import type {Argv, RunContext, Task, TaskRunner} from '../lib/types.js';

type TaskWrapper = Parameters<Task['task']>[1];

type CuratedMembersRunOptions = CuratedMembersOptions & Argv;

interface CuratedMembersRunContext extends RunContext {
    options: CuratedMembersRunOptions;
    fileCache: InstanceType<typeof fsUtils.FileCache>;
    result: CuratedMembers;
    logs?: unknown[];
    outputFile: {path: string; size: number};
    outputFiles: string[];
}

/** One batch of members, written to its own CSV file. */
interface MembersBatch {
    data: CuratedMember[];
    fileName: string;
    tmpFilename: string;
}

const MEMBERS_IMPORT_FIELDS = [
    'email',
    'subscribed_to_emails',
    'complimentary_plan',
    'stripe_customer_id',
    'created_at',
    'labels',
    'note'
];

/**
 * getTasks: Steps to Migrate subscribers from Curated
 *
 * Wiring of the steps to migrate subscribers from Curated.
 */
const getTaskRunner = (suppliedOptions: Argv): TaskRunner => {
    const options = suppliedOptions as CuratedMembersRunOptions;
    let tasks: Task[] = [
        {
            title: 'Initializing',
            task: (ctx: CuratedMembersRunContext, task: TaskWrapper) => {
                ctx.options = options;

                // 0. Prep a file cache for the work we are about to do.
                ctx.fileCache = new fsUtils.FileCache(options.pathToFile, {contentDir: false});

                task.output = `Workspace initialized at ${ctx.fileCache.cacheDir}`;
            }
        },
        {
            title: 'Read csv file(s) and process with given options',
            task: async (ctx: CuratedMembersRunContext) => {
                // 1. Read the csv file
                try {
                    ctx.result = await csvIngest(ctx);
                    await ctx.fileCache.writeTmpFile(ctx.result, 'csv-members-data.json', true);
                } catch (error) {
                    ctx.errors.push(error);
                    throw error;
                }
            }
        },
        {
            title: 'Create batches and write CSV files',
            task: async (ctx: CuratedMembersRunContext) => {
                try {
                    // TODO: we can/should probably move this to the package
                    const types = Object.keys(ctx.result);
                    const files: MembersBatch[] = [];

                    types.forEach(async type => {
                        const batchSize = ctx.options.limit;
                        const batchesTotal = Math.ceil(ctx.result[type].length / batchSize);
                        let currentBatch = 1;

                        while (currentBatch <= batchesTotal) {
                            const toParse = ctx.result[type].splice(0, batchSize);
                            files.push({
                                data: toParse,
                                fileName: `gh-members-${type}-batch-${currentBatch}.csv`,
                                tmpFilename: `gh-members-${type}-batch-${currentBatch}-${Date.now()}.csv`
                            });
                            currentBatch = currentBatch + 1;
                        }
                    });

                    await Promise.all(
                        files.map(async ({data, fileName, tmpFilename}) => {
                            const csv = await fsUtils.csv.jsonToCSV(data, MEMBERS_IMPORT_FIELDS);

                            // write the members import file for each batch
                            await ctx.fileCache.writeGhostImportFile(csv, {
                                isJSON: false,
                                filename: fileName,
                                tmpFilename: tmpFilename
                            });
                        })
                    );

                    if (ctx.logs) {
                        await ctx.fileCache.writeErrorJSONFile(ctx.logs, {
                            filename: `gh-members-updated-${Date.now()}.logs.json`
                        });
                    }
                } catch (error) {
                    ctx.errors.push(error);
                    throw error;
                }
            }
        },
        {
            title: 'Write zip file',
            skip: () => !options.zip,
            task: async (ctx: CuratedMembersRunContext, task: TaskWrapper) => {
                try {
                    let timer = Date.now();
                    ctx.outputFile = await fsUtils.zip.write(
                        process.cwd(),
                        ctx.fileCache.zipDir,
                        `gh-members-${ctx.fileCache.cacheName}-${Date.now()}.zip`
                    );
                    task.output = `Successfully written zip to ${ctx.outputFile.path} in ${prettyMilliseconds(Date.now() - timer)}`;
                } catch (error) {
                    ctx.errors.push(error);
                    throw error;
                }
            }
        },
        {
            title: 'Write CSV files',
            enabled: () => !options.zip,
            task: async (ctx: CuratedMembersRunContext, task: TaskWrapper) => {
                try {
                    let timer = Date.now();
                    const csvFinalPath = options.outputPath || process.cwd();
                    const entries = await readdir(ctx.fileCache.zipDir);
                    const csvFiles = entries.filter(f => f.endsWith('.csv'));

                    await Promise.all(
                        csvFiles.map(f => copyFile(join(ctx.fileCache.zipDir, f), join(csvFinalPath, f)))
                    );

                    ctx.outputFiles = csvFiles.map(f => join(csvFinalPath, f));
                    task.output = `Successfully wrote ${csvFiles.length} CSV file(s) to ${csvFinalPath} in ${prettyMilliseconds(Date.now() - timer)}`;
                } catch (error) {
                    ctx.errors.push({message: 'Failed to write CSV files to output path', error});
                    throw error;
                }
            }
        },
        {
            title: 'Clearing cached files',
            enabled: () => !options.cache && options.zip,
            task: async (ctx: CuratedMembersRunContext) => {
                try {
                    await ctx.fileCache.emptyCurrentCacheDir();
                } catch (error) {
                    ctx.errors.push(error);
                    throw error;
                }
            }
        }
    ];

    // Configure a new Listr task manager, we can use different renderers for different configs
    return makeTaskRunner(tasks, Object.assign({topLevel: true}, options));
};

export default {
    getTaskRunner
};
