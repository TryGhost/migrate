import {extname} from 'node:path';
import {existsSync, readFileSync} from 'node:fs';
import {readJSON} from 'fs-extra/esm';
import {ui} from '@tryghost/pretty-cli';
import {xmlUtils} from '@tryghost/mg-utils';
import wpAPISource from '../sources/wp-api.js';
import {convertOptionsToSywac, convertOptionsToDefaults} from '../lib/utilities/options-to-sywac.js';
import {ghostAuthOptions} from '@tryghost/mg-ghost-authors';
import type {Argv, Command, CommandOption, RunContext, Sywac} from '../lib/types.js';

/** One `<row>` of a `--users` XML export. */
interface UsersXmlRow {
    source_user_id: string;
    user_nicename: string;
    display_name: string;
    description: string;
    user_email: string;
    user_url: string;
}

/** A user as `--users` supplies it to the WordPress API source. */
interface UsersJsonEntry {
    id: number | null;
    slug: string | null;
    name: string | null;
    description: string | null;
    email: string | null;
    url: string | null;
}

// Internal ID in case we need one.
const id = 'wp-api';

const group = 'Sources:';

// The command to run and any params
const flags = 'wp-api';

// Description for the top level command
const desc = 'Migrate from WordPress using JSON API';

// Configure all the options
const options: CommandOption[] = [
    {
        type: 'string',
        flags: '--url',
        defaultValue: null,
        desc: 'Path to a WordPress site',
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
        type: 'string',
        flags: '--onlyURLs',
        defaultValue: null,
        desc: 'Path to a CSV file of post URLs that will be the only migrated posts'
    },
    {
        type: 'array',
        flags: '-s --scrape',
        choices: ['all', 'web', 'assets', 'none', 'img', 'media', 'files'],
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
        flags: '-I --info',
        defaultValue: false,
        desc: 'Show initalisation info only'
    },
    {
        type: 'number',
        flags: '-b --batch',
        defaultValue: 0,
        desc: 'Run a batch (defaults to not batching)'
    },
    {
        type: 'number',
        flags: '-l --limit',
        defaultValue: 100,
        desc: 'Number of items fetched in a batch i.e. batch size'
    },
    {
        type: 'number',
        flags: '--maxPosts',
        defaultValue: 0,
        desc: 'Maximum number of posts to return (defaults to not limit)'
    },
    {
        type: 'string',
        flags: '-a --auth',
        defaultValue: null,
        desc: 'Provide a user and password to authenticate the WordPress API (<user>:<password>)'
    },
    {
        type: 'string',
        flags: '-u --users',
        defaultValue: null,
        desc: 'Provide a JSON file with users'
    },
    {
        type: 'string',
        flags: '--coAuthors',
        defaultValue: null,
        desc: 'Path to a WordPress XML export of Co-Authors Plus guest authors, used for the real name and profile of `cap-` authors'
    },
    {
        type: 'boolean',
        flags: '--posts',
        defaultValue: true,
        desc: 'Import posts'
    },
    {
        type: 'boolean',
        flags: '--pages',
        defaultValue: true,
        desc: 'Import pages'
    },
    {
        type: 'boolean',
        flags: '--rawHtml',
        defaultValue: false,
        desc: "Don't process HTML and wrap in a HTML card"
    },
    {
        type: 'boolean',
        flags: '--tags',
        defaultValue: true,
        desc: "Set to false if you don't want to import WordPress tags, only categories"
    },
    {
        type: 'string',
        flags: '--addTag',
        defaultValue: null,
        desc: 'Provide a tag slug which should be added to every post in this migration'
    },
    {
        type: 'string',
        flags: '--featureImage',
        defaultValue: 'featuredmedia',
        choices: ['featuredmedia', 'og:image', 'none'],
        desc: 'Change which value is used as the feature image'
    },
    {
        type: 'enumeration',
        flags: '--datedPermalinks',
        choices: ['none', '/yyyy/mm/', '/yyyy/mm/dd/', '/*/yyyy/mm/', '/*/yyyy/mm/dd/'],
        defaultValue: 'none',
        desc: 'Set the dated permalink structure (e.g. /yyyy/mm/dd/) [See readme for details]'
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
        flags: '--trustSelfSignedCert',
        defaultValue: false,
        desc: 'Trust self-signed certificates (such as for local installs). Insecure: turns off certificate checks for every request'
    },
    {
        type: 'boolean',
        flags: '--rereadSource',
        defaultValue: false,
        desc: 'Fetch the WordPress API again, replacing the stored source while preserving downloaded assets'
    },
    {
        type: 'number',
        flags: '--postsPerFile',
        defaultValue: 2000,
        desc: 'Maximum posts written per Ghost import JSON file'
    },
    {
        type: 'string',
        flags: '--tmpPath',
        defaultValue: null,
        desc: 'Specify the full path where the temporary files will be stored (Defaults a hidden tmp dir)'
    },
    {
        type: 'boolean',
        flags: '--cache',
        defaultValue: true,
        desc: 'Persist local cache after migration is complete (Only if `--zip` is `true`)'
    },
    {
        type: 'string',
        flags: '--cacheName',
        defaultValue: null,
        desc: 'Provide a unique name for the cache directory (defaults to the site URL)'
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

    // Remove trailing slash from URL
    if (argv.url.endsWith('/')) {
        argv.url = argv.url.slice(0, -1);
    }

    if (argv.auth) {
        let auth = argv.auth.split(':');

        if (auth.length < 2 || auth.length >= 3) {
            ui.log.info(
                'Not running in authenticated mode. Please provide the credentials in this format: <user>:<password>'
            );
            context.apiUser = {};
        } else {
            ui.log.info('Using authentication for WordPress API');
            context.apiUser = {username: auth[0], password: auth[1]};
        }
    }

    if (argv.coAuthors && !existsSync(argv.coAuthors)) {
        ui.log.error(`Co-authors file not found: ${argv.coAuthors}`);
        process.exitCode = 1;
        return;
    }

    if (argv.users) {
        const usersFileExt = extname(argv.users).replace('.', '').toLowerCase();

        if (usersFileExt === 'json') {
            context.usersJSON = await readJSON(argv.users);
        } else if (usersFileExt === 'xml') {
            const xmlData = readFileSync(argv.users, 'utf8');
            const userXMLJSON = (await xmlUtils.parseXml(xmlData)) as {root: {row?: UsersXmlRow | UsersXmlRow[]}};

            let usersObjects: UsersJsonEntry[] = [];

            ([] as UsersXmlRow[]).concat(userXMLJSON.root.row || []).forEach(user => {
                usersObjects.push({
                    id: user.source_user_id.length ? parseInt(user.source_user_id) : null,
                    slug: user.user_nicename.length ? user.user_nicename : null,
                    name: user.display_name.length ? user.display_name : null,
                    description: user.description.length ? user.description : null,
                    email: user.user_email.length ? user.user_email : null,
                    url: user.user_url.length ? user.user_url : null
                });
            });

            context.usersJSON = usersObjects;
        } else {
            ui.log.warn(`${argv.users} is an unsupported file format. Should be JSON or XML`);
        }
    }

    if (argv.verbose) {
        ui.log.info(`${argv.info ? 'Fetching info' : 'Migrating'} from site at ${argv.url}`);
    }

    if (argv.batch !== 0) {
        ui.log.info(`Running batch ${argv.batch} (groups of ${argv.limit} posts)`);
    }

    try {
        // Fetch the tasks, configured correctly according to the options passed in
        let migrate = wpAPISource.getTaskRunner(argv);

        // Run the migration
        await migrate.run(context);

        if (argv.info) {
            let batches = context.info.batches.posts + context.info.batches.pages;
            ui.log.info(
                `Batch info: ${context.info.totals.posts} posts, ${context.info.totals.pages} pages, ${batches} batches.`
            );
        } else {
            ui.log.info(
                `${context.summary.imported} imported, ${context.summary.skipped} skipped, ${context.warningCount} warnings.${context.reportFile ? ` Report: ${context.reportFile.path}` : ''}`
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
