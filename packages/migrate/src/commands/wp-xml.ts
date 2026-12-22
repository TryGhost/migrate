import {existsSync} from 'node:fs';
import {ui} from '@tryghost/pretty-cli';
import wpXml from '../sources/wp-xml.js';
import {convertOptionsToSywac, convertOptionsToDefaults} from '../lib/utilities/options-to-sywac.js';
import {ghostAuthOptions} from '@tryghost/mg-ghost-authors';
import type {Argv, Command, CommandOption, RunContext, Sywac} from '../lib/types.js';

// Internal ID in case we need one.
const id = 'wp-xml';

const group = 'Sources:';

// The command to run and any params
const flags = 'wp-xml';

// Description for the top level command
const desc = 'Migrate from a WordPress XML';

// Configure all the options
const options: CommandOption[] = [
    {
        type: 'string',
        flags: '--pathToFile',
        defaultValue: null,
        desc: 'Path to XML file, or folder of XML files',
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
        type: 'boolean',
        flags: '--drafts',
        defaultValue: true,
        desc: 'Import draft posts'
    },
    {
        type: 'boolean',
        flags: '--pages',
        defaultValue: true,
        desc: 'Import pages'
    },
    {
        type: 'boolean',
        flags: '--posts',
        defaultValue: true,
        desc: 'Import posts'
    },
    {
        type: 'boolean',
        flags: '--tags',
        defaultValue: true,
        desc: 'Import WordPress tags (set to false to only import categories)'
    },
    {
        type: 'string',
        flags: '--coAuthors',
        defaultValue: null,
        desc: 'Path to a WordPress XML export of Co-Authors Plus guest authors, used for the real name and profile of `cap-` authors'
    },
    {
        type: 'string',
        flags: '--addTag',
        defaultValue: null,
        desc: 'Provide a tag name which should be added to every post in this migration'
    },
    {
        type: 'enumeration',
        flags: '--datedPermalinks',
        choices: ['none', '/yyyy/mm/', '/yyyy/mm/dd/'],
        defaultValue: 'none',
        desc: 'Set the dated permalink structure (e.g. /yyyy/mm/dd/)'
    },
    {
        type: 'string',
        flags: '--postsBefore',
        defaultValue: null,
        desc: "Only migrate posts before and including a given date e.g. 'March 20 2018'"
    },
    {
        type: 'string',
        flags: '--postsAfter',
        defaultValue: null,
        desc: "Only migrate posts after and including a given date e.g. 'August 16 2021'"
    },
    {
        type: 'string',
        flags: '--updatedAfter',
        defaultValue: null,
        desc: 'Only migrate posts last updated on or after a given date, regardless of publish date, e.g. 2026-05-15'
    },
    {
        type: 'boolean',
        flags: '--rawHtml',
        defaultValue: false,
        desc: "Don't process HTML and wrap in a HTML card"
    },
    {
        type: 'array',
        flags: '--cpt',
        defaultValue: null,
        desc: 'The slug(s) of custom post type(s), e.g. `resources,newsletters`'
    },
    {
        type: 'array',
        flags: '--customTaxonomies',
        defaultValue: null,
        desc: 'The slug(s) of custom taxonomy/taxonomies to import as Ghost tags, e.g. `country,city`'
    },
    {
        type: 'boolean',
        flags: '--excerpt',
        defaultValue: true,
        desc: 'Use the excerpt value from WordPress API'
    },
    {
        type: 'string',
        flags: '--excerptSelector',
        defaultValue: null,
        desc: 'Pass in a valid selector to grab a custom excerpt from the post content, e. g. `h2.excerpt`'
    },
    {
        type: 'boolean',
        flags: '--featureImageCaption',
        defaultValue: true,
        desc: 'Include featured image captions'
    },
    {
        type: 'boolean',
        flags: '--removeDuplicateFeatureImage',
        defaultValue: true,
        desc: 'Remove a standalone opening image that matches the featured image'
    },
    {
        type: 'string',
        flags: '--removeSelectors',
        defaultValue: null,
        desc: 'Pass in a string of CSS selectors for elements that will be removed, e.g. \'.ads, script[src*="adnetwork.com"]\''
    },
    {
        type: 'boolean',
        flags: '--convertLibsynEmbed',
        defaultValue: false,
        desc: 'Convert Libsyn iframe embeds to audio cards'
    },
    {
        type: 'boolean',
        flags: '--rereadSource',
        defaultValue: false,
        desc: 'Replace the stored XML source snapshot while preserving downloaded assets'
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

    if (argv.coAuthors && !existsSync(argv.coAuthors)) {
        ui.log.error(`Co-authors file not found: ${argv.coAuthors}`);
        process.exitCode = 1;
        return;
    }

    if (argv.verbose) {
        ui.log.info(`Migrating from export at ${argv.pathToFile}`);
    }

    try {
        // Fetch the tasks, configured correctly according to the options passed in
        let migrate = wpXml.getTaskRunner(argv);

        // Run the migration
        await migrate.run(context);

        ui.log.info(
            `${context.summary.imported} imported, ${context.summary.skipped} skipped, ${context.warningCount} warnings.${context.reportFile ? ` Report: ${context.reportFile.path}` : ''}`
        );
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
