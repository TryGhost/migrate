import {ui} from '@tryghost/pretty-cli';
import fsUtils from '@tryghost/mg-fs-utils';
import type {FileCacheOptions} from '@tryghost/mg-fs-utils';
import {convertOptionsToSywac, convertOptionsToDefaults} from '../lib/utilities/options-to-sywac.js';
import type {Argv, Command, CommandOption, Sywac} from '../lib/types.js';

// Internal ID in case we need one.
const id = 'clear-cache';

const group = 'Commands:';

// The command to run and any params
const flags = 'clear-cache';

// Description for the top level command
const desc = 'Clear local migration cache';

// Configure all the options
const options: CommandOption[] = [
    {
        type: 'boolean',
        flags: '-V --verbose',
        defaultValue: Boolean(process?.env?.DEBUG),
        desc: 'Show verbose output'
    }
];

// Build an object of defaults to be exported - Not used here, but needs to be provided
const defaults = convertOptionsToDefaults(options);

// Convert `options` into a list of Sywac types
const setup = (sywac: Sywac) => convertOptionsToSywac(options, sywac);

// What to do when this command is executed
const run = async (argv: Argv) => {
    try {
        let fsCache = new fsUtils.FileCache('test.dev', 'yolo' as unknown as FileCacheOptions);
        let cacheDir = fsCache.cacheBaseDir;

        ui.log.info(`Emptying the directory located at: ${cacheDir}/`);

        const clear = await fsCache.emptyCacheDir();

        if (argv.verbose) {
            clear.files.forEach(item => {
                ui.log.info(`Deleted: ${item}`);
            });
        }

        ui.log.ok(`Deleted ${clear.files.length} files`);
    } catch (error) {
        ui.log.info('Done with errors', error);
    }
};

export default {
    id,
    group,
    flags,
    desc,
    setup,
    run,
    defaults
} satisfies Command;
