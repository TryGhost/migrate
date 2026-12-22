import {ui} from '@tryghost/pretty-cli';
import {listPublications} from '@tryghost/mg-beehiiv-api';
import beehiiv from '../sources/beehiiv-api.js';
import {convertOptionsToSywac, convertOptionsToDefaults} from '../lib/utilities/options-to-sywac.js';
import {ghostAuthOptions} from '@tryghost/mg-ghost-authors';
import type {Argv, Command, CommandOption, RunContext, Sywac} from '../lib/types.js';

// Internal ID in case we need one.
const id = 'beehiiv-api';

const group = 'Sources:';

// The command to run and any params
const flags = 'beehiiv-api';

// Description for the top level command
const desc = 'Migrate from beehiiv using the API';

// Configure all the options
const options: CommandOption[] = [
    {
        type: 'string',
        flags: '--key',
        defaultValue: null,
        desc: 'beehiiv API key',
        required: true
    },
    {
        type: 'string',
        flags: '--id',
        defaultValue: null,
        desc: 'beehiiv publication ID'
    },
    {
        type: 'string',
        flags: '--postsAfter',
        defaultValue: null,
        desc: 'Only migrate posts published on or after this date (YYYY-MM-DD)'
    },
    {
        type: 'string',
        flags: '--postsBefore',
        defaultValue: null,
        desc: 'Only migrate posts published on or before this date (YYYY-MM-DD)'
    },
    {
        type: 'array',
        flags: '--scrape',
        choices: ['all', 'web', 'assets', 'none', 'img', 'media', 'files'],
        defaultValue: ['all'],
        desc: 'Configure scraping tasks (all = web + assets, web = metadata only, assets = download assets only). Legacy aliases for assets: img, media, files'
    },
    {
        type: 'number',
        flags: '--assetConcurrency',
        defaultValue: 5,
        desc: 'Maximum assets to download at the same time'
    },
    {
        type: 'string',
        flags: '--subscribeLink',
        defaultValue: '#/portal/signup',
        desc: 'Provide a path that existing "subscribe" anchors will link to e.g. "/join-us" or "#/portal/signup" (# characters need to be escaped with a \\)'
    },
    {
        type: 'boolean',
        flags: '--comments',
        defaultValue: true,
        desc: 'Keep comment buttons'
    },
    {
        type: 'string',
        flags: '--commentLink',
        defaultValue: '#ghost-comments-root',
        desc: 'Provide a path that existing "comment" anchors will link to e.g. "#comments" or "#ghost-comments-root" (# characters need to be escaped with a \\)'
    },
    {
        type: 'string',
        flags: '--addTag',
        defaultValue: null,
        desc: 'Provide a tag name which should be added to every post in this migration'
    },
    {
        type: 'boolean',
        flags: '--rereadSource',
        defaultValue: false,
        desc: 'Fetch every post from the API again, replacing the stored source while preserving downloaded assets'
    },
    {
        type: 'number',
        flags: '--postsPerFile',
        defaultValue: 2000,
        desc: 'Maximum posts written per Ghost import JSON file'
    },
    {
        type: 'boolean',
        flags: '--cache',
        defaultValue: true,
        desc: 'Persist local cache after migration is complete (Only if `--zip` is `true`)'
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
        desc: 'Provide a unique name for the cache directory (defaults to one based on the publication ID)'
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

    // Remove trailing slash from URL
    if (argv.url && argv.url.endsWith('/')) {
        argv.url = argv.url.slice(0, -1);
    }

    try {
        // If no publication ID is provided, list publications and exit
        if (!argv.id) {
            const getPubs = await listPublications(argv.key);

            if (!getPubs || !getPubs.length) {
                ui.log.error('Error fetching publications:', getPubs.errors);
                return;
            }

            console.table(getPubs); // eslint-disable-line no-console

            ui.log.warn('No publication ID provided. Please provide an ID using the --id flag to run the migration.');

            process.exit(0);
        }

        // Fetch the tasks, configured correctly according to the options passed in
        let migrate = beehiiv.getTaskRunner(argv);

        // Run the migration
        await migrate.run(context);

        ui.log.info(
            `${context.summary.imported} imported, ${context.summary.skipped} skipped, ${context.warningCount} warnings.${context.reportFile ? ` Report: ${context.reportFile.path}` : ''}`
        );
    } catch (error) {
        ui.log.error(error);
        process.exitCode = 1;
    }

    if (argv.verbose && context.fileCache) {
        ui.log.info(`Cached files can be found at ${context.fileCache.cacheDir}`);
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
