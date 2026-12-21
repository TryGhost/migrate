/* c8 ignore start */
import type {makeTaskRunner, TaskRunner} from '@tryghost/listr-smart-renderer';

/** The listr task list a source's getTaskRunner returns. */
export type {TaskRunner};

/** One listr task, as makeTaskRunner takes them. */
export type Task = Extract<Parameters<typeof makeTaskRunner>[0], unknown[]>[number];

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
