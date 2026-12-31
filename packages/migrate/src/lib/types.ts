/* c8 ignore start */
import type {Subtasks, TaskContext} from '@tryghost/mg-queue';

/** What a source's getTaskRunner returns. */
export interface TaskRunner {
    /** Resolves with the context, or throws the first error. */
    run: (context?: any) => Promise<any>;
}

/** One step of a migration. Steps run in order, and are given the shared context when they do. */
export interface Task {
    title: string;
    /** Leave the step out entirely, rather than showing it as skipped. */
    enabled?: () => boolean;
    skip?: (ctx: any) => boolean;
    task: (ctx: any, task: TaskContext) => void | Subtasks | Promise<void | Subtasks>;
}

/** A CLI option, as commands declare it and sywac receives it. */
export interface CommandOption {
    /** A sywac type: string, boolean, number, array, enumeration, ... */
    type: string;
    flags: string;
    defaultValue?: unknown;
    desc?: string;
    required?: boolean;
    choices?: readonly unknown[];
    [key: string]: unknown;
}

/** The parts of a sywac instance commands use when they are set up. */
export interface Sywac {
    option(option: CommandOption): Sywac;
    [method: string]: any;
}

/** Parsed command-line arguments: one key per flag. */
export type Argv = Record<string, any>;

/** A command registered with pretty-cli in bin/cli.ts. */
export interface Command {
    id: string;
    group: string;
    flags: string;
    desc: string;
    setup: (sywac: Sywac) => void;
    run: (argv: Argv) => Promise<void>;
    defaults?: Record<string, unknown>;
    [key: string]: unknown;
}

/** The context a command's task runner fills in while a migration runs. */
export interface RunContext {
    errors: unknown[];
    warnings: unknown[];
    [key: string]: any;
}
/* c8 ignore stop */
