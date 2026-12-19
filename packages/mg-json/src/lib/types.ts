/* c8 ignore start */
import type ObjectID from './utils/object-id.js';

/** A loosely-typed Ghost resource, such as a post, user or tag, keyed by Ghost field names. */
export type GhostResourceData = Record<string, any>;

/** An id on a Ghost resource: a generated ObjectID, or whatever id the source supplied. */
export type GhostId = ObjectID | string | number;

/**
 * A resource as produced by the migrate tooling: the Ghost fields in `data`,
 * plus metadata such as the original `url`.
 */
export interface MigrateResource {
    url?: string;
    data: GhostResourceData;
    [key: string]: any;
}

/**
 * Input to `toGhostJSON`: keys are Ghost resource names (plural or singular),
 * unrecognised keys are ignored.
 */
export interface ToGhostJSONInput {
    posts?: MigrateResource[];
    users?: MigrateResource[];
    tags?: MigrateResource[];
    [key: string]: any;
}

/** Options read by `toGhostJSON` and the hydrators. Other keys are ignored. */
export interface ToGhostJSONOptions {
    /** Domain used for generated user email addresses. Defaults to `example.com`. */
    email?: string;
    /** Title given to posts that have none. Defaults to `(Untitled)`. */
    title?: string;
    [key: string]: unknown;
}

export interface GhostPost {
    id: GhostId;
    title: string;
    status: 'published' | 'draft' | 'scheduled';
    slug?: string;
    [key: string]: any;
}

export interface GhostUser {
    id: GhostId;
    name: string;
    slug: string;
    email: string;
    roles: string[];
    [key: string]: any;
}

export interface GhostTag {
    /** Unset for tags passed in at the top level that no post references. */
    id?: GhostId;
    name: string;
    slug: string;
    [key: string]: any;
}

export interface GhostPostAuthor {
    post_id: GhostId;
    author_id: GhostId;
}

export interface GhostPostTag {
    post_id: GhostId;
    tag_id: GhostId;
}

export interface GhostPostMeta {
    post_id: GhostId;
    [key: string]: any;
}

export interface GhostJSONData {
    /** Present when the input had posts. */
    posts?: GhostPost[];
    users: GhostUser[];
    tags: GhostTag[];
    posts_authors: GhostPostAuthor[];
    posts_tags: GhostPostTag[];
    posts_meta: GhostPostMeta[];
}

/** A Ghost import file. */
export interface GhostJSON {
    meta: {
        exported_on: number;
        version: string;
    };
    data: GhostJSONData;
}
/* c8 ignore stop */
