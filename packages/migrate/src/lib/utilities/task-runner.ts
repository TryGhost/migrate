import {DynamicRenderer, Queue, Subtasks, VerboseRenderer} from '@tryghost/mg-queue';
import type {QueueOptions, Task as QueueTask, TaskContext} from '@tryghost/mg-queue';
import type {MigrateContext, PostContext} from '@tryghost/mg-context';
import type {Argv, RunContext, Task, TaskRunner} from '../types.js';

/** `renderer` can also be one of mg-queue's names or a renderer object. Live updates need a terminal. */
const getRenderer = ({renderer, verbose}: Argv): QueueOptions['renderer'] => {
    if (renderer && !verbose) {
        return renderer;
    }
    // The error is thrown once the queue ends, so whatever called this prints its details
    return process.stdout.isTTY && !verbose
        ? new DynamicRenderer({keepOnScreen: true, errorDetails: false})
        : new VerboseRenderer({errorDetails: false});
};

/** Run a migration's tasks one after the other, passing the same context to each, and throw the first error. */
export const makeTaskRunner = (tasks: Task[], options: Argv): TaskRunner => ({
    async run(context: RunContext = {errors: [], warnings: []}) {
        const queue = new Queue({
            concurrency: 1,
            exitOnError: true,
            yieldEvery: 25,
            renderer: getRenderer(options)
        });
        const {errors} = await queue.run(
            tasks
                .filter(({enabled}) => !enabled || enabled())
                .map(({title, skip, task}) => ({
                    title,
                    skip: () => Boolean(skip?.(context)),
                    task: async progress => task(context, progress)
                }))
        );
        // The queue reports errors rather than throwing them
        if (errors.length > 0) {
            throw errors[0].error;
        }
        return context;
    }
});

/**
 * Scrape and save every post, with a task for each. Posts are read as the queue reaches them, so memory does not grow
 * with the site.
 */
export const scrapePosts = (
    context: MigrateContext,
    task: TaskContext,
    scrape: (post: PostContext, progress: TaskContext) => Promise<void>
): Subtasks => {
    const total = Number(context.db.stmts.countPosts.get()!.count);
    let index = 0;
    const createTasks = async function* (): AsyncGenerator<QueueTask> {
        for await (const post of context.streamPosts({batchSize: 25})) {
            index += 1;
            yield {
                title: `${index}/${total}: Post: ${post.data.title} - ${post.data.slug}`,
                task: async progress => {
                    await scrape(post, progress);
                    post.save(context.db);
                }
            };
        }
    };
    return new Subtasks(createTasks(), {
        sequential: true,
        total,
        after: async () => task.update({output: `${index} of ${total} posts`})
    });
};
