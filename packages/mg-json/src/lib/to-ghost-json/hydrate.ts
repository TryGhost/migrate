import {slugify} from '@tryghost/string';
import {decode} from 'html-entities';
import {stringUtils} from '@tryghost/mg-utils';
import type {GhostResourceData, ToGhostJSONOptions} from '../types.js';

const {startCase, kebabCase} = stringUtils;
/**
 * Hydrate Ghost objects
 * Extend object with the minimum data needed for an import to succeed
 * We can't always get a full set of data when importing from a non-Ghost source
 * This file copes with faking data to make an import succeed
 */

/**
 * User(s)
 *
 * To import a user we need at least:
 * - a name
 * - an email address
 */
const fakeName = 'Example User';
const fakeEmailDomain = `example.com`;
// The local part (before the @) must be 50 chars or fewer to pass Ghost's email validation
const fakeEmail = (nameSlug: string, domain: string) => `${nameSlug.slice(0, 50).replace(/-+$/, '')}@${domain}`;

const hydrateUser = (input: GhostResourceData, options?: ToGhostJSONOptions): GhostResourceData => {
    // Handle the case where we have a slug but no name
    if (!input.name && input.slug) {
        input.name = startCase(input.slug);
    } else if (!input.name) {
        // Else if there's no name or slug, we'll have to use a fake
        input.name = fakeName;
    }

    // Generate a slug so we can use it for emails
    if (!input.slug) {
        input.slug = slugify(input.name);
    }

    // Handle the case where there is no email by generating one based on slug or name
    if (!input.email) {
        input.email = fakeEmail(input.slug || kebabCase(input.name), options?.email || fakeEmailDomain);
    }

    // @TODO: log some sort of warning for things like this?
    if (input.bio && input.bio.length > 200) {
        // Naive truncate values that are too long
        input.bio = input.bio.substring(0, 200);
    }

    if (!input.roles) {
        input.roles = ['Contributor'];
    }

    return input;
};

const users = hydrateUser;

/**
 * Tags(s)
 *
 * To import a tag we need at least:
 * - a name
 */

const hydrateTag = (input: GhostResourceData): GhostResourceData => {
    if (!input.slug) {
        input.slug = slugify(input.name);
    }

    // Ensure all internal tags get the correct slug
    if (input.name.startsWith('#') && !input.slug.startsWith('hash-')) {
        input.slug = `hash-${input.slug}`;
    }

    return input;
};

const tags = hydrateTag;

/**
 * Post(s)
 *
 * To import a post we need at least:
 * - a title
 * - a valid status or no status
 */

const fakeTitle = '(Untitled)';

const hydratePost = (input: GhostResourceData, options: ToGhostJSONOptions): GhostResourceData => {
    if (!input.title) {
        input.title = options.title || fakeTitle;
    }

    // Cleanup titles
    input.title = decode(input.title);

    // @TODO: log some sort of warning for things like this?
    if (!['published', 'draft', 'scheduled'].includes(input.status)) {
        input.status = 'draft';
    }

    return input;
};

const posts = hydratePost;

export default {
    users,
    tags,
    posts
};
