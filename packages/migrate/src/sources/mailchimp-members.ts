import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import fsUtils from '@tryghost/mg-fs-utils';
import csvIngest from '@tryghost/mg-mailchimp-members';
import {makeTaskRunner} from '@tryghost/listr-smart-renderer';
import prettyMilliseconds from 'pretty-ms';
import type {Argv, RunContext, Task, TaskRunner} from '../lib/types.js';

/** The context a Mailchimp members run fills in. */
interface MailchimpMembersContext extends RunContext {
    options: Argv;
    fileCache: InstanceType<typeof fsUtils.FileCache>;
    result: Awaited<ReturnType<typeof csvIngest>>;
    outputFile: {path: string};
}

const getTaskRunner = (options: Argv): TaskRunner => {
    let tasks: Task[] = [
        {
            title: 'Initializing',
            task: (ctx: MailchimpMembersContext, task) => {
                ctx.options = options;

                // 0. Prep a file cache for the work we are about to do.
                ctx.options.cacheName =
                    options.cacheName || fsUtils.utils.cacheNameFromPath(options.pathToZip || options.pathToCsv[0]);
                ctx.fileCache = new fsUtils.FileCache(`mailchimp-members-${ctx.options.cacheName}`, {
                    tmpPath: ctx.options.tmpPath,
                    contentDir: false
                });

                task.output = `Workspace initialized at ${ctx.fileCache.cacheDir}`;
            }
        },
        {
            title: 'Read csv file and process with given options',
            task: async (ctx: MailchimpMembersContext) => {
                // 1. Read the csv file
                try {
                    ctx.result = await csvIngest({
                        pathToCsv: options.pathToCsv,
                        pathToZip: options.pathToZip,
                        addLabel: options.addLabel,
                        segments: options.segments,
                        includeUnsubscribed: options.includeUnsubscribed
                    });
                    await ctx.fileCache.writeTmpFile(ctx.result, 'csv-members-data.json', true);
                } catch (error) {
                    ctx.errors.push('Failed to read CSV file', error);
                    throw error;
                }
            }
        },
        {
            title: 'Write CSV file',
            task: async (ctx: MailchimpMembersContext, task) => {
                const isStorage = (options?.outputStorage && typeof options.outputStorage === 'object') ?? false;

                try {
                    let timer = Date.now();
                    const csvFinalPath = options.outputPath || process.cwd();

                    let fileName = `gh-mailchimp-members-${Date.now()}.csv`;
                    let filePath = join(csvFinalPath, fileName);
                    let data = await fsUtils.csv.jsonToCSV(ctx.result);

                    // save the file
                    await ctx.fileCache.saveFile(filePath, data);
                    ctx.outputFile = {
                        path: filePath
                    };

                    if (isStorage) {
                        const storage = options.outputStorage;
                        const localFilePath = ctx.outputFile.path;

                        // read the file buffer
                        const fileBuffer = await readFileSync(ctx.outputFile.path);
                        // Upload the file to the storage
                        ctx.outputFile.path = await storage.upload({
                            body: fileBuffer,
                            fileName: `gh-mailchimp-members-${ctx.options.cacheName}.csv`
                        });
                        // now that the file is uploaded to the storage, delete the local zip file
                        await ctx.fileCache.deleteFileOrDir(localFilePath);
                    }

                    task.output = `Successfully written output to ${ctx.outputFile.path} in ${prettyMilliseconds(Date.now() - timer)}`;
                } catch (error) {
                    ctx.errors.push('Failed to write and upload output file', error);
                    throw error;
                }
            }
        },
        {
            title: 'Clearing cached files',
            enabled: () => !options.cache && options.zip,
            task: async (ctx: MailchimpMembersContext) => {
                try {
                    await ctx.fileCache.emptyCurrentCacheDir();
                } catch (error) {
                    ctx.errors.push('Failed to clear cache', error);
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
