import {ui} from '@tryghost/pretty-cli';
import ghost from '../sources/ghost.js';
import {convertOptionsToSywac, convertOptionsToDefaults} from '../lib/utilities/options-to-sywac.js';
import {ghostAuthOptions} from '@tryghost/mg-ghost-authors';
import type {Argv, Command, CommandOption, RunContext, Sywac} from '../lib/types.js';

// Internal ID in case we need one.
const id = 'ghost';

const group = 'Sources:';

// The command to run and any params
const flags = 'ghost';

// Description for the top level command
const desc = 'Migrate from Ghost using the Admin API';

// Configure all the options
const options: CommandOption[] = [
    {
        type: 'string',
        flags: '--url',
        defaultValue: null,
        desc: 'Ghost API URL',
        required: true
    },
    {
        type: 'string',
        flags: '--apikey',
        defaultValue: null,
        desc: 'Ghost API key',
        required: true
    },
    {
        type: 'boolean',
        flags: '-V --verbose',
        defaultValue: Boolean(process?.env?.DEBUG),
        desc: 'Show verbose output'
    },
    {
        type: 'boolean',
        flags: '--veryVerbose',
        defaultValue: false,
        desc: 'Show very verbose output (implies --verbose)'
    },
    {
        type: 'boolean',
        flags: '--zip',
        defaultValue: true,
        desc: 'Create a zip file (set to false to skip)'
    },
    {
        type: 'boolean',
        flags: '--report',
        defaultValue: false,
        desc: 'Write a .report.json migration report beside the import, or a .failed-report.json if the run fails'
    },
    {
        type: 'array',
        flags: '-s --scrape',
        choices: ['all', 'assets', 'none', 'img', 'media', 'files'],
        defaultValue: 'all',
        desc: 'Configure scraping tasks (all = web + assets, web = metadata only, assets = download assets only). Legacy aliases for assets: img, media, files'
    },
    {
        type: 'number',
        flags: '--assetConcurrency',
        defaultValue: 5,
        desc: 'Maximum assets to download at the same time'
    },
    {
        type: 'boolean',
        flags: '-I, --info',
        defaultValue: false,
        desc: 'Show initialization info only'
    },
    {
        type: 'number',
        flags: '-b, --batch',
        defaultValue: 0,
        desc: 'Batch number to run (defaults to running all)'
    },
    {
        type: 'number',
        flags: '-l, --limit',
        defaultValue: 15,
        desc: 'Number of items fetched in a batch i.e. batch size'
    },
    {
        type: 'number',
        flags: '--postsPerFile',
        defaultValue: 2000,
        desc: 'Maximum posts written per output JSON file (chunks the Ghost import zip)'
    },
    {
        type: 'string',
        flags: '--postFilter',
        defaultValue: null,
        desc: 'A string of post filters, as defined in the Ghost Admin API'
    },
    {
        type: 'boolean',
        flags: '--posts',
        defaultValue: true,
        desc: 'Fetch posts (set to false to disable)'
    },
    {
        type: 'string',
        flags: '--pageFilter',
        defaultValue: null,
        desc: 'A string of page filters, as defined in the Ghost Admin API'
    },
    {
        type: 'boolean',
        flags: '--pages',
        defaultValue: true,
        desc: 'Fetch pages (set to false to disable)'
    },
    {
        type: 'boolean',
        flags: '--cache',
        defaultValue: true,
        desc: 'Persist local cache after migration is complete (Only if `--zip` is `true`)'
    },
    {
        type: 'boolean',
        flags: '--rereadSource',
        defaultValue: false,
        desc: 'Fetch the source again instead of replaying posts saved in the context database'
    },
    {
        type: 'string',
        flags: '--tmpPath',
        defaultValue: null,
        desc: 'Specify the full path where the temporary files will be stored (Defaults a hidden tmp dir)'
    },
    {
        type: 'string',
        flags: '--outputPath',
        defaultValue: null,
        desc: 'Specify the full path where the final zip file will be saved to (Defaults to CWD)'
    },
    {
        type: 'string',
        flags: '--cacheName',
        defaultValue: null,
        desc: 'Provide a unique name for the cache directory (defaults to a UUID)'
    },
    ...ghostAuthOptions
];

// Build an object of defaults to be exported - Not used here, but needs to be provided
const defaults = convertOptionsToDefaults(options);

// Convert `options` into a list of Sywac types
const setup = (sywac: Sywac) => convertOptionsToSywac(options, sywac);

// What to do when this command is executed
const run = async (argv: Argv) => {
    let context: RunContext = {
        errors: [],
        warnings: []
    };

    if (argv.veryVerbose) {
        argv.verbose = true;
    }

    if (argv.verbose) {
        ui.log.info(`Migrating from Ghost at ${argv.url}`);
    }

    if (argv.batch !== 0) {
        ui.log.info(`Running batch ${argv.batch} (groups of ${argv.limit} posts)`);
    }

    try {
        // Fetch the tasks, configured correctly according to the options passed in
        let migrate = ghost.getTaskRunner(argv);

        // Run the migration
        await migrate.run(context);

        if (argv.info && context.info) {
            let batches = context.info.batches.posts;
            ui.log.info(`Batch info: ${context.info.totals.posts} posts ${batches} batches.`);
        }

        if (!argv.info) {
            ui.log.info(
                `${context.summary.imported} imported, ${context.warningCount} warnings.${context.reportFile ? ` Report: ${context.reportFile.path}` : ''}`
            );
        }
    } catch (error) {
        ui.log.error(error);
        process.exitCode = 1;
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
