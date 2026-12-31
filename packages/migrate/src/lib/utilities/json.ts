import {Subtasks} from '@tryghost/mg-queue';
import type {TaskContext} from '@tryghost/mg-queue';
import mgHtmlLexical from '@tryghost/mg-html-lexical';
import fsUtils from '@tryghost/mg-fs-utils';
import {slugify} from '@tryghost/string';
import {hydrate} from '@tryghost/mg-json';
import {makeTaskRunner} from './task-runner.js';
import type {Argv, RunContext, Task, TaskRunner} from '../types.js';

type JsonTaskType = 'html' | 'slugify' | 'email';

interface JsonResource {
    title?: string;
    name?: string;
    slug?: string;
    [key: string]: any;
}

interface ResourceRoot {
    posts: JsonResource[];
    tags?: JsonResource[];
    users?: JsonResource[];
}
function findResourceRoot(ctx: RunContext): ResourceRoot {
    if (ctx.result?.posts) {
        return ctx.result;
    }

    if (ctx.result?.data?.posts) {
        return ctx.result.data;
    }

    if (ctx.result?.db?.[0]?.data?.posts) {
        return ctx.result.db[0].data;
    }

    return ctx.result;
}

/** Process each resource, leaving any that fail as they were rather than stopping. Names the first few that failed. */
const createSubtasks = (tasks: {title?: string; task: () => void | Promise<void>}[], step: TaskContext): Subtasks => {
    const failed: string[] = [];
    return new Subtasks(
        tasks.map(({title = 'Untitled', task}) => ({
            title,
            task: async progress => {
                try {
                    await task();
                } catch (error) {
                    failed.push(title);
                    progress.update({title: `${title} (failed)`, output: (error as Error).message});
                }
            }
        })),
        {
            concurrency: 3,
            after: async () => {
                if (failed.length > 0) {
                    const more = failed.length > 5 ? ', …' : '';
                    step.update({output: `${failed.length} failed: ${failed.slice(0, 5).join(', ')}${more}`});
                }
            }
        }
    );
};

const jsonTasks = {
    html: (options: Argv) => {
        let title = 'Convert HTML -> Lexical';

        if (options.htmlCard) {
            title += ' [HTML Card]';
        }

        return {
            // @TODO don't duplicate this with medium
            title: title,
            task: (ctx: RunContext, task: TaskContext) => {
                try {
                    let tasks = mgHtmlLexical.convert(ctx, options.htmlCard);
                    return createSubtasks(tasks, task);
                } catch (error) {
                    ctx.errors.push(error);
                    throw error;
                }
            }
        };
    },
    slugify: (options: Argv) => {
        return {
            // @TODO don't duplicate this!
            title: 'Add valid slugs',
            task: (ctx: RunContext, task: TaskContext) => {
                try {
                    // @TODO: clean this up!
                    let root = findResourceRoot(ctx);

                    let posts = root.posts;
                    let tags = root.tags;
                    let users = root.users!;

                    let resources = posts;

                    if (tags) {
                        resources = resources.concat(tags);
                    }

                    if (users) {
                        resources = resources.concat(users);
                    }

                    let tasks = resources.map(resource => {
                        return {
                            title: resource.title || resource.name,
                            task: () => {
                                if (!resource.slug) {
                                    if (resource.title) {
                                        resource.slug = slugify(resource.title);
                                    } else if (resource.name) {
                                        resource.slug = slugify(resource.name);
                                    }
                                }
                            }
                        };
                    });

                    return createSubtasks(tasks, task);
                } catch (error) {
                    ctx.errors.push(error);
                    throw error;
                }
            }
        };
    },
    email: (options: Argv) => {
        return {
            title: 'Add fake email addresses, where they are missing',
            task: (ctx: RunContext, task: TaskContext) => {
                try {
                    // @TODO: clean this up!
                    let root = findResourceRoot(ctx);
                    let users = root.users!;

                    let tasks = users.map(user => {
                        return {
                            title: user.name || user.slug,
                            task: () => {
                                user = hydrate.users(user, {});
                            }
                        };
                    });

                    return createSubtasks(tasks, task);
                } catch (error) {
                    ctx.errors.push(error);
                    throw error;
                }
            }
        };
    }
};

const getTaskRunner = (type: JsonTaskType, pathToJSON: string, options: Argv): TaskRunner => {
    let tasks: Task[] = [
        {
            title: 'Initializing',
            task: (ctx: RunContext) => {
                ctx.options = options;
                ctx.fileCache = new fsUtils.FileCache(pathToJSON);
            }
        },
        {
            title: 'Read Ghost JSON file',
            task: async (ctx: RunContext) => {
                ctx.result = await fsUtils.ghostJSON.read(pathToJSON);
            }
        }
    ];

    tasks.push(jsonTasks[type](options));

    tasks.push({
        title: 'Write Ghost JSON File',
        task: async (ctx: RunContext) => {
            ctx.outputFile = await ctx.fileCache.writeGhostImportFile(ctx.result, {path: pathToJSON});
        }
    });

    return makeTaskRunner(tasks, options);
};

export default getTaskRunner;
