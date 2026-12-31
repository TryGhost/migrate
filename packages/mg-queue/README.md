# mg-queue

A concurrent task queue with progress rendering for migrations.

## Install

```bash
pnpm add @tryghost/mg-queue
```

`mg-queue` includes SQLite support via `better-sqlite3` (native module).

## Usage

### Basic Example (Silent Mode)

No renderer - tasks run silently and stats are returned:

```typescript
import {Queue, Task} from '@tryghost/mg-queue';

const tasks: Task[] = [
    {title: 'Task 1', task: async () => { /* ... */ }},
    {title: 'Task 2', task: async () => { /* ... */ }}
];

const queue = new Queue({concurrency: 5});
const stats = await queue.run(tasks);

// stats = {
//     completed: 1,
//     skipped: 0,
//     errors: [{title: 'Task 1', error: Error}]
// }

console.log(`Completed: ${stats.completed}, Skipped: ${stats.skipped}`);

if (stats.errors.length > 0) {
    console.log('Failed tasks:');
    for (const err of stats.errors) {
        console.log(`  ${err.title}: ${err.error.message}`);
    }
}
```

### Verbose Renderer

Logs every task start, message, complete, skip, and error as they happen:

```typescript
import {Queue, Task} from '@tryghost/mg-queue';

const tasks: Task[] = [
    {title: 'Download file', task: async () => { /* ... */ }},
    {title: 'Process data', task: async () => { /* ... */ }}
];

const queue = new Queue({
    concurrency: 2,
    renderer: 'verbose'
});

await queue.run(tasks);
```

Output:
```
[STARTING] Download file
[STARTING] Process data
[COMPLETED] Download file
[COMPLETED] Process data

Completed: 2 | Failed: 0
```

### Dynamic Renderer

Single updating line with spinner - ideal for many tasks:

```typescript
import {Queue, Task} from '@tryghost/mg-queue';

async function* generateTasks(): AsyncGenerator<Task> {
    for (let i = 1; i <= 100; i++) {
        yield {
            title: `Task ${i}`,
            task: async () => { /* ... */ }
        };
    }
}

const queue = new Queue({
    concurrency: 5,
    renderer: 'dynamic'
});

await queue.run(generateTasks());
```

Output (updates in place):
```
⠋ Task 42
⠋ Task 43
⠋ Task 44
✓ 41 | ⊘ 2 | ✗ 1
```

Final output:
```
✓ 97 | ⊘ 2 | ✗ 1 failed

✗ Task 25
  Error: Something went wrong

✗ Task 50
  Error: Connection timeout
```

### Keeping Tasks on Screen

By default, the dynamic renderer only shows active tasks. Use `keepOnScreen` to list every step from the start, and leave each one on screen once it finishes:

```typescript
import {Queue, DynamicRenderer} from '@tryghost/mg-queue';

const queue = new Queue({
    concurrency: 1,
    renderer: new DynamicRenderer({keepOnScreen: true})
});

await queue.run(tasks);
```

```
✓ Read export
  → 4 posts found
⠹ Download images
  ✓ 1/4: Coffee
  ⠹ 2/4: Tea
    ⠹ leaves.jpg
- Write import file
```

- `tasks` must be an array. Tasks from a generator can't be listed before they are reached, so `keepOnScreen` has no effect on them.
- Subtasks still disappear once they finish. To keep a short list of them, as with the posts above, also set [`keepOnScreen` on their `Subtasks`](#subtasks-1).
- The running count (`✓ 41 | ⊘ 2 | ✗ 1`) isn't shown, as the list already shows what has finished.

### Subtask Progress

While a top-level task runs its [subtasks](#subtasks), the dynamic renderer counts those that have finished in a line beneath them. The line disappears once the task finishes:

```
✓ Read export
⠹ Download images
  ⠹ 147/895: Coffee
    ⠹ beans.jpg
  ⠹ 148/895: Tea
  123 of 895 completed - 3 failed - 2 skipped
- Write import file
```

- Only a task's own subtasks are counted, not any nested within them.
- The total is only known for an array of subtasks. For a generator, [set `total`](#large-numbers-of-subtasks) if you know it, or the line only shows how many have completed.
- Set `statusLineLevels` to choose which tasks have one. The default is `1`, for top-level tasks only. Use `2` to include their subtasks too, `Infinity` for every task with subtasks, or `0` for none:

```typescript
new DynamicRenderer({keepOnScreen: true, statusLineLevels: 2})
```

### Other Output

Anything else written to the terminal while the queue runs, such as a warning, is moved above the live output.

### Titles and Messages

Use `ctx.update()` to show a message with a task, or change its title, while it runs:

```typescript
const tasks: Task[] = [
    {
        title: 'Read export',
        task: async (ctx) => {
            ctx.update({output: 'Reading export.xml'});
            const posts = await readExport();
            ctx.update({title: 'Read export.xml', output: `${posts.length} posts found`});
        }
    }
];
```

The last message stays with the task for as long as it is on screen. Use `ctx.update({output: null})` to remove it.

## SQLite Reader

Use `SqliteReader` when you iterate SQLite rows to create queue tasks and/or need to write progress back to those rows.

### Stream Rows as Queue Tasks

```typescript
import {Queue, SqliteReader, Task} from '@tryghost/mg-queue';

const reader = new SqliteReader({dbPath: './posts.db'});
await reader.configureForConcurrentAccess();

async function* rowsToTasks(batchSize = 1000): AsyncGenerator<Task> {
    for await (const row of reader.streamRowsById({
        table: 'posts',
        columns: ['title', 'body'], // id is auto-selected for paging
        batchSize
    })) {
        const id = Number(row.id);

        yield {
            title: `Row ${id}: ${row.title}`,
            task: async () => {
                // ... process row ...

                await reader.updateRowById({
                    table: 'posts',
                    id,
                    values: {
                        title: row.title.toUpperCase()
                    }
                });
            }
        };
    }
}

const queue = new Queue({
    concurrency: 2,
    // Optional: defaults to 250
    yieldEvery: 250,
    renderer: 'dynamic'
});

try {
    const stats = await queue.run(rowsToTasks(2000));
    console.log(`Done: ${stats.completed} completed, ${stats.errors.length} failed`);
} finally {
    reader.close();
}
```

### Batch Row Updates (Single Transaction)

```typescript
await reader.updateRowsById({
    table: 'posts',
    rows: [
        {id: 1, values: {status: 'processed', attempts: 1}},
        {id: 2, values: {status: 'processed', attempts: 1}}
    ]
});
```

`updateRowsById` wraps updates in `BEGIN`/`COMMIT` and rolls back on failure.

## Skipping Tasks

### Pre-execution Skip

Skip tasks before they run using a boolean or function:

```typescript
const tasks: Task[] = [
    {
        title: 'Already done',
        skip: true,  // Always skip
        task: async () => { /* ... */ }
    },
    {
        title: 'Conditional',
        skip: () => fs.existsSync('output.json'),  // Skip if file exists
        task: async () => { /* ... */ }
    },
    {
        title: 'Async check',
        skip: async () => {
            const resp = await fetch('...');
            return resp.status === 200;
        },
        task: async () => { /* ... */ }
    }
];
```

### In-execution Skip

Skip during task execution using the context:

```typescript
const tasks: Task[] = [
    {
        title: 'Process file',
        task: async (ctx) => {
            const data = await readFile('input.json');
            if (data.alreadyProcessed) {
                ctx.skip();  // Marks task as skipped, stops execution
            }
            // ... process data
        }
    }
];
```

## Errors

`queue.run()` never throws when a task fails. Errors are returned in `stats.errors`, and by default every other task still runs.

### Stopping at the First Error

Set `exitOnError` when later tasks depend on earlier ones, as the steps of a migration do:

```typescript
const queue = new Queue({
    concurrency: 1,
    exitOnError: true,
    renderer: new DynamicRenderer({keepOnScreen: true, errorDetails: false})
});

const {errors} = await queue.run(tasks);

if (errors.length > 0) {
    throw errors[0].error;
}
```

No more tasks or subtasks are started after an error. Those already running are left to finish, so `errors` can have more than one. Tasks that never started aren't counted in the stats.

### Printing Errors Yourself

The verbose and dynamic renderers print a stack trace for every error. If your code prints or throws them too, as above, pass `errorDetails: false` to leave the stack traces out. The verbose renderer then only logs each error's message. The dynamic renderer prints nothing extra, but with `keepOnScreen` it leaves failed tasks on screen with their messages:

```
! Download posts
  ! Post 3
    → No space left on device
- Write import file
```

## Task Timeout

Configure a timeout for all tasks in the queue. Tasks that exceed the timeout will fail with a `TimeoutError`:

```typescript
import {Queue, Task, TimeoutError} from '@tryghost/mg-queue';

const tasks: Task[] = [
    {title: 'Fast task', task: async () => { /* completes in 100ms */ }},
    {title: 'Slow task', task: async () => { /* takes 10 seconds */ }}
];

const queue = new Queue({
    concurrency: 5,
    timeout: 5000,  // 5 second timeout
    renderer: 'verbose'
});

const stats = await queue.run(tasks);

for (const {title, error} of stats.errors) {
    if (error instanceof TimeoutError) {
        console.log(`${title} timed out after ${error.timeout}ms`);
    }
}
```

## Cooperative Cancellation with AbortSignal

When a task times out, the `ctx.signal` is aborted, allowing tasks to clean up or stop work early. This is especially useful for long-running operations like network requests:

```typescript
const tasks: Task[] = [
    {
        title: 'Fetch data',
        task: async (ctx) => {
            // fetch() automatically aborts when signal is triggered
            const response = await fetch('https://api.example.com/data', {
                signal: ctx.signal
            });
            return response.json();
        }
    },
    {
        title: 'Long polling',
        task: async (ctx) => {
            // Check signal in loops for cooperative cancellation
            while (!ctx.signal.aborted) {
                const data = await pollOnce();
                if (data.complete) break;
                await delay(1000);
            }
        }
    },
    {
        title: 'Custom cleanup',
        task: async (ctx) => {
            const connection = await openConnection();

            // Register cleanup handler
            ctx.signal.addEventListener('abort', () => {
                connection.close();
            });

            await processData(connection);
        }
    }
];

const queue = new Queue({
    concurrency: 3,
    timeout: 30000  // 30 second timeout
});
```

The signal is also available when no timeout is set - it simply won't be aborted automatically.

## Subtasks

Tasks can dynamically generate subtasks by returning a `Subtasks` instance:

```typescript
import {Queue, Task, Subtasks} from '@tryghost/mg-queue';

const tasks: Task[] = [
    {
        title: 'Download files (parallel)',
        task: async () => {
            const files = await fetchFileList();
            // Parallel execution using queue's concurrency
            return new Subtasks(files.map(f => ({
                title: `Download ${f.name}`,
                task: async () => { await download(f); }
            })));
        }
    },
    {
        title: 'Process files (sequential)',
        task: async () => {
            // Sequential execution
            return new Subtasks([
                {title: 'Step 1: Validate', task: async () => { /* ... */ }},
                {title: 'Step 2: Transform', task: async () => { /* ... */ }},
                {title: 'Step 3: Save', task: async () => { /* ... */ }}
            ], {sequential: true});
        }
    },
    {
        title: 'API calls (rate limited)',
        task: async () => {
            // Custom concurrency and timeout for subtasks
            return new Subtasks(
                apiEndpoints.map(url => ({
                    title: `Fetch ${url}`,
                    task: async () => { await fetch(url); }
                })),
                {concurrency: 2, timeout: 5000}
            );
        }
    }
];
```

Output with VerboseRenderer:
```
[STARTING] Download files (parallel)
  [STARTING] Download image1.jpg
  [STARTING] Download image2.jpg
  [COMPLETED] Download image1.jpg
  [COMPLETED] Download image2.jpg
[COMPLETED] Download files (parallel)
[STARTING] Process files (sequential)
  [STARTING] Step 1: Validate
  [COMPLETED] Step 1: Validate
  [STARTING] Step 2: Transform
  [COMPLETED] Step 2: Transform
  [STARTING] Step 3: Save
  [COMPLETED] Step 3: Save
[COMPLETED] Process files (sequential)
```

Subtasks can be nested to any depth. If any subtask fails, the parent task is marked as failed, but other subtasks continue processing unless the queue has [`exitOnError`](#stopping-at-the-first-error).

### Large Numbers of Subtasks

Pass a generator instead of an array to create subtasks as they are reached, so memory doesn't grow with how many there are:

```typescript
async function* generatePosts(): AsyncGenerator<Task> {
    for await (const post of context.streamPosts()) {
        yield {
            title: post.get('title'),
            task: async () => { await processPost(post); }
        };
    }
}

const tasks: Task[] = [
    {
        title: 'Process posts',
        task: async () => new Subtasks(generatePosts(), {
            concurrency: 5,
            total: postCount // Optional, to show progress as `123 of 895 completed`
        })
    }
];
```

### Finishing Up After Subtasks

Use `after` for work that needs every subtask to be done, such as saving a post once its images have downloaded:

```typescript
{
    title: post.title,
    task: async (ctx) => {
        let missing = 0;

        return new Subtasks(post.images.map(url => ({
            title: url,
            task: async () => {
                if (!await download(url)) {
                    missing += 1;
                }
            }
        })), {
            after: async () => {
                await save(post);
                if (missing > 0) {
                    ctx.update({title: `${post.title} (${missing} missing)`});
                }
            }
        });
    }
}
```

The parent task completes once `after` does, and fails if it throws. `after` also runs when subtasks have failed, or when there were none.

## API

### Queue

```typescript
new Queue(options: QueueOptions)
```

| Option | Type | Required | Default | Description |
|---|---|---|---|---|
| `concurrency` | `number` | Yes | — | Maximum number of tasks to run concurrently |
| `renderer` | `BuiltInRenderer \| Renderer` | No | `'silent'` | A built-in renderer name (`'silent'`, `'verbose'`, `'dynamic'`) or a custom `Renderer` instance |
| `timeout` | `number` | No | No timeout | Timeout in milliseconds for each task. Tasks exceeding this fail with `TimeoutError` |
| `yieldEvery` | `number` | No | `250` | Yield to the event loop every N settled tasks. Useful for smooth rendering with synchronous work |
| `exitOnError` | `boolean` | No | `false` | Start no more tasks or subtasks after one fails. Those already running are left to finish |

Methods:
- `run(tasks): Promise<QueueStats>` - Execute tasks and return stats (never throws on task errors)

### Task

```typescript
interface Task {
    title: string;
    skip?: boolean | (() => boolean | Promise<boolean>);
    task: (ctx: TaskContext) => Promise<void | Subtasks>;
}
```

| Property | Type | Required | Description |
|---|---|---|---|
| `title` | `string` | Yes | Display name for the task, shown in renderer output and error reports |
| `skip` | `boolean \| () => boolean \| Promise<boolean>` | No | Skip this task. `true` always skips; a function is evaluated before the task runs |
| `task` | `(ctx: TaskContext) => Promise<void \| Subtasks>` | Yes | The async function to execute. Receives a `TaskContext` for skipping, showing messages and abort signalling. Return a `Subtasks` instance to spawn child tasks |

### Subtasks

Wrapper for returning subtasks with execution options:

```typescript
new Subtasks(tasks: TaskSource, options?: SubtasksOptions)

type TaskSource = Task[] | Iterable<Task> | AsyncIterable<Task>;

interface SubtasksOptions {
    sequential?: boolean;   // Run subtasks one at a time (shorthand for concurrency: 1)
    concurrency?: number;   // Max concurrent subtasks (default: inherits from queue)
    timeout?: number;       // Timeout per subtask in ms (default: inherits from queue)
    after?: () => Promise<void>; // Runs once every started subtask has settled, even if some failed
    keepOnScreen?: boolean; // Leave finished subtasks on screen (with DynamicRenderer's keepOnScreen)
    total?: number;         // How many subtasks to expect, to show progress with (default: an array's length)
}
```

### TaskContext

```typescript
interface TaskContext {
    skip(): void;       // Call to skip the current task
    update(changes: {title?: string; output?: string | null}): void; // Change the title or message shown
    signal: AbortSignal; // Aborted when task times out
}
```

### TaskInfo

Passed to renderer callbacks:

```typescript
interface TaskInfo {
    title: string;
    depth: number;          // 0 = root, 1 = subtask, 2 = nested subtask, etc.
    taskId?: number;        // Unique within the queue
    parentTitle?: string;
    parentId?: number;      // The parent's taskId, as titles may not be unique
    output?: string | null; // The message set with ctx.update()
    keepOnScreen?: boolean; // Set when its Subtasks has keepOnScreen
}
```

### DynamicRenderer

```typescript
new DynamicRenderer(options?: DynamicRendererOptions)
```

| Option | Type | Default | Description |
|---|---|---|---|
| `keepOnScreen` | `boolean` | `false` | List every root task from the start, and leave them on screen once they finish. Needs an array of tasks |
| `errorDetails` | `boolean` | `true` | Print stack traces at the end. When `false`, `keepOnScreen` leaves failed tasks on screen with their messages instead |
| `statusLineLevels` | `number` | `1` | How many levels of tasks count their finished subtasks in a line beneath them while they run |
| `output` | `LiveOutput` | `log-update` on `process.stdout` | Where live output is written. Useful for tests |
| `streams` | `SharedStream[]` | `process.stdout` and `process.stderr` | Streams to watch for other output, which is moved above the live output. Defaults to none with a custom `output` |

### VerboseRenderer

```typescript
new VerboseRenderer(options?: VerboseRendererOptions)
```

| Option | Type | Default | Description |
|---|---|---|---|
| `errorDetails` | `boolean` | `true` | Print stack traces, and list every error again at the end. When `false`, only log each error's message |

### Custom Renderers

Pass any object with these methods as the queue's `renderer`:

```typescript
interface Renderer {
    onTaskPending?(info: TaskInfo): void; // A task in an array is waiting to start
    onTaskStart(info: TaskInfo): void;
    onTaskUpdate?(info: TaskInfo): void;  // ctx.update() was called
    onSubtasksStart?(info: TaskInfo, total?: number): void; // The task returned subtasks
    onTaskComplete(info: TaskInfo): void;
    onTaskError(info: TaskInfo, error: Error): void;
    onTaskSkip(info: TaskInfo): void;
    onQueueEnd(stats: QueueStats): void;
}
```

### QueueStats

Returned from `queue.run()` and passed to renderer's `onQueueEnd`:

```typescript
interface QueueStats {
    completed: number;
    skipped: number;
    errors: Array<{title: string; error: Error}>;
}
```

### SqliteReader

```typescript
new SqliteReader(options: SqliteReaderOptions)
```

Options:
- `dbPath: string` - Path to SQLite database file
- `timeoutMs?: number` - SQLite busy timeout in milliseconds (default: `5000`)
- `readonly?: boolean` - Open connection in readonly mode
- `database?: SqliteDatabase` - Inject existing DB instance (useful for tests)

Methods:
- `configureForConcurrentAccess(): Promise<void>` - Sets `journal_mode=WAL` and `synchronous=NORMAL`
- `streamRowsById(options): AsyncGenerator<SqliteRow>` - Streams rows in `id` order using batched pagination
- `updateRowById(options): Promise<void>` - Updates one row by ID with bound parameters
- `updateRowsById(options): Promise<void>` - Updates many rows in one transaction
- `execute(sql): Promise<void>` - Execute raw SQL
- `close(): void` - Close owned DB connection

## Examples

The [examples/](examples/) directory contains runnable scripts, each demonstrating a single feature:

- **verbose-renderer.ts** — Concurrent tasks and messages with the verbose renderer
- **dynamic-renderer.ts** — A migration with 20k posts and nested image downloads, using the live-updating dynamic renderer
- **keep-on-screen.ts** — A small migration with nested subtasks, messages and finished tasks left on screen
- **exit-on-error.ts** — Stopping at the first error, and printing it once
- **silent-mode.ts** — No renderer, inspecting `QueueStats` directly
- **skip.ts** — Boolean, sync/async, and in-execution skip patterns
- **timeout.ts** — Queue-wide timeout with `TimeoutError`
- **subtasks.ts** — Parallel, sequential and generated child tasks via `Subtasks`, with a final step
- **abort-signal.ts** — Cooperative cancellation with `ctx.signal`
- **sqlite-reader.ts** — Streaming SQLite rows as queue tasks
- **mg-context.ts** — Reading from an mg-context database with SqliteReader
- **other.ts** — Minimal end-to-end with dynamic renderer and task hierarchy

Run any example from the package directory:

```bash
npx tsx examples/verbose-renderer.ts
```

## Test

- `pnpm test` runs the package tests
- Linting and formatting are run from the repo root (`pnpm lint`, `pnpm format`)

# Copyright & License

Copyright (c) 2013-2026 Ghost Foundation - Released under the [MIT license](LICENSE).
