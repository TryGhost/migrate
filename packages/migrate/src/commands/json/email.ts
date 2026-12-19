import {inspect} from 'node:util';
import {ui} from '@tryghost/pretty-cli';
import getTaskRunner from '../../lib/utilities/json.js';
import type {Argv, Command, RunContext, Sywac} from '../../lib/types.js';

const id = 'json-email';

const group = 'Utilities:';

const flags = 'json-email <pathToJSON>';

// Configure all the options
const setup = (sywac: Sywac) => {
    sywac.boolean('-V --verbose', {
        defaultValue: Boolean(process?.env?.DEBUG),
        desc: 'Show verbose output'
    });
    sywac.boolean('--veryVerbose', {
        defaultValue: false,
        desc: 'Show very verbose output (implies --verbose)'
    });
    sywac.string('-e --email', {
        defaultValue: false,
        desc: 'Provide an email domain for users e.g. mycompany.com'
    });
};

const desc = 'Add emails to all user resources';

const paramsDesc = ['Path to a Ghost JSON file to convert'];

// What to do when this command is executed
const run = async (argv: Argv) => {
    let timer = Date.now();
    let context = {errors: []} as unknown as RunContext;

    if (argv.veryVerbose) {
        argv.verbose = true;
    }

    if (argv.verbose) {
        ui.log.info(`Running email addition on ${argv.pathToJSON}`);
    }

    try {
        // Fetch the tasks, configured correctly according to the options passed in
        let utility = getTaskRunner('email', argv.pathToJSON, argv);

        // Run the migration
        await utility.run(context);

        if (argv.verbose && context.result) {
            ui.log.info('Done');
        }

        if (argv.veryVerbose && context.result) {
            ui.log.info(inspect(context.result, false, 3));
        }
    } catch (error) {
        ui.log.info('Done with errors', context.errors);
    }

    if (argv.verbose) {
        ui.log.info(`Cached files can be found at ${context.fileCache.cacheDir}`);
    }

    // Report success
    ui.log.ok(`Successfully written output to ${context.outputFile} in ${Date.now() - timer}ms.`);
};

export default {
    id,
    group,
    flags,
    desc,
    paramsDesc,
    setup,
    run
} satisfies Command;
