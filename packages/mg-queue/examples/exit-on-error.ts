// Run from the packages/mg-queue/ directory:
//   npx tsx examples/exit-on-error.ts
//
// Stops at the first error, leaving later posts and steps unstarted. Downloads already running are left to finish.
/* eslint-disable no-console */
import {Queue, Task, DynamicRenderer, Subtasks} from '../src/index.js';

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

const started: string[] = [];

const tasks: Task[] = [
    {
        title: 'Download posts',
        task: async () => {
            return new Subtasks(Array.from({length: 10}, (_, index) => ({
                title: `Post ${index + 1}`,
                task: async () => {
                    started.push(`Post ${index + 1}`);
                    await delay(500 + index * 100);
                    if (index === 2) {
                        throw new Error('No space left on device');
                    }
                }
            })), {
                concurrency: 2,
                keepOnScreen: true
            });
        }
    },
    {
        title: 'Write import file',
        task: async () => {
            started.push('Write import file');
        }
    }
];

const queue = new Queue({
    concurrency: 1,
    exitOnError: true,
    // The error is printed below, so only show its message in the list. `VerboseRenderer` has this option too
    renderer: new DynamicRenderer({keepOnScreen: true, errorDetails: false})
});

// `run()` returns errors rather than throwing them
const {errors} = await queue.run(tasks);

console.log(`\nStarted: ${started.join(', ')}`);

if (errors.length > 0) {
    console.error(`Stopped by "${errors[0].title}":`, errors[0].error);
    process.exitCode = 1;
}
