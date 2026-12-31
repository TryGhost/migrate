/* c8 ignore start */
import {parse, join, extname} from 'node:path';
import {readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import errors from '@tryghost/errors';
import {slugify} from '@tryghost/string';
import {Queue, Subtasks} from '@tryghost/mg-queue';
import type {Task, TaskContext} from '@tryghost/mg-queue';
import {fileTypeFromBuffer} from 'file-type';
import escapeStringRegexp from 'escape-string-regexp';
import AssetCache from './AssetCache.js';
import {needsConverting, convertImageBuffer, getFolderForMimeType, normalizePathSegment} from './utils.js';

import type {
    FileCache,
    AssetScraperOptions,
    AssetScraperContext,
    RemoteMediaResponse,
    MediaData,
    Logger,
    GhostContentObject,
    SettingsItem,
    CustomThemeSettingsItem,
    NewsletterItem,
    DownloadResult,
    FailedDownload,
    AssetCacheEntry,
    AssetEntityContext,
    AssetListrTask
} from './types.js';

const DEFAULT_BLOCKED_DOMAINS: (string | RegExp)[] = [
    'https://images.unsplash.com', // Unsplash
    'https://www.gravatar.com', // Gravatar
    new RegExp('^https?://([a-z0-9-]+\\.)?cdninstagram\\.com'), // Instagram CDN
    new RegExp('^https?://(www\\.)?instagram\\.com'), // Instagram website
    new RegExp('^https?://([a-z0-9-]+\\.)?([a-z]+\\.)?fbcdn\\.net'), // Facebook CDN
    new RegExp('^https?://(www\\.)?facebook\\.com'), // Facebook website
    new RegExp('^https?://([a-z0-9-]+\\.)?ytimg\\.com'), // YouTube images
    new RegExp('^https?://(www\\.)?(youtube\\.com|youtu\\.be)'), // YouTube website
    new RegExp('^https?://([a-z0-9-]+\\.)?twitter\\.com'), // Twitter website
    new RegExp('^https?://([a-z0-9-]+\\.)?x\\.com'), // Worse Twitter
    new RegExp('^https?://([a-z0-9-]+\\.)?twimg\\.com'), // Twitter images
    new RegExp('^https?://(www\\.)?amazon\\.[a-z]{2,}'), // Amazon website, across all locales
    new RegExp('^https?://([a-z]+\\.)?media-amazon\\.com'), // Amazon images
    new RegExp('^https?://(www\\.)?ebay\\.[a-z]{2,}'), // EBay website, across all locales
    new RegExp('^https?://i\\.ebayimg\\.com'), // EBay images
    new RegExp('^https?://(www\\.)?etsy\\.[a-z]{2,}'), // Etsy website, across all locales
    new RegExp('^https?://i\\.etsystatic\\.com') // Etsy images
];

const CONTENT_FIELDS = ['html', 'lexical', 'mobiledoc', 'codeinjection_head', 'codeinjection_foot'];

const GHOST_URL = '__GHOST_URL__';

// Files on the Ghost site itself. Other uses of the placeholder are links to pages.
const GHOST_FILE_REGEX =
    /__GHOST_URL__\/content\/(?:images|media|files)\/(?:[^"')<\\\s&,]|&(?!quot;)|,(?!\s|https?:|__GHOST_URL__|$))+/gim;

// Longer lists would fill the screen, so only their active items are shown
const MAX_LISTED_ITEMS = 30;

/** A value that can hold assets: content to search for URLs, or a single asset URL. */
interface AssetField {
    isContent: boolean;
    get(): any;
    set(value: string): void;
}

/** Something with its own task, such as a post. */
interface AssetItem {
    name: string;
    fields: AssetField[];
    save(): void;
}

interface AssetGroup {
    /** Shown before each item's name. */
    label?: string;
    total: number;
    /** How many there are, such as `3 tags`. */
    summary: string;
    items(): Iterable<AssetItem> | AsyncIterable<AssetItem>;
}

/** The part of an mg-queue task's context used to show a message with it. */
type StepProgress = Pick<TaskContext, 'update'>;

const countOf = (count: number, singular: string, plural = `${singular}s`) =>
    `${count} ${count === 1 ? singular : plural}`;

const getItemName = (data: {title?: any; name?: any; slug?: any}, id: unknown): string => {
    const name = [data.title || data.name, data.slug].filter(Boolean).join(' - ');
    return (name || String(id)).replace(/\s+/g, ' ');
};

export default class AssetScraper {
    #fileCache: FileCache;
    #findOnlyMode: boolean;
    #baseUrl: string | false;
    #defaultOptions: Required<Pick<AssetScraperOptions, 'optimize'>>;
    // eslint-disable-next-line no-unused-private-class-members -- assigned but not yet read
    #warnings: string[];
    // eslint-disable-next-line no-unused-private-class-members -- assigned but not yet read
    #logger: Logger | undefined;
    #allowedDomains: string[];
    #allowAllDomains: boolean;
    #blockedDomains: (string | RegExp)[];
    #assetCache: AssetCache;
    #processBase64Images: boolean;

    #settingsKeys: string[];
    #keys: Array<keyof GhostContentObject>;
    #ctx: AssetScraperContext;
    #jsonFilePath: string | undefined;
    #originalExport: Record<string, unknown> | undefined;
    #foundItems: string[];
    #failedDownloads: FailedDownload[];
    #retainFailures: boolean;
    #strictErrors: boolean;
    #onFailure?: (failure: FailedDownload) => void;
    #concurrency: number;
    #pendingWrites: Map<string, Promise<string>> = new Map();

    /** Scrape a Ghost JSON export file, with `processJson`. */
    constructor(fileCache: FileCache, jsonPath: string, options?: AssetScraperOptions);
    constructor(fileCache: FileCache, options?: AssetScraperOptions, ctxOrJsonPath?: AssetScraperContext | string);
    constructor(
        fileCache: FileCache,
        optionsOrJsonPath: AssetScraperOptions | string = {},
        optionsOrCtx: AssetScraperOptions | AssetScraperContext | string = {}
    ) {
        const jsonPathFirst = typeof optionsOrJsonPath === 'string';
        const options = (jsonPathFirst ? optionsOrCtx : optionsOrJsonPath) as AssetScraperOptions;
        const ctxOrJsonPath = (jsonPathFirst ? optionsOrJsonPath : optionsOrCtx) as AssetScraperContext | string;

        this.#fileCache = fileCache;
        this.#retainFailures = options.retainFailures ?? true;
        this.#strictErrors = options.strictErrors ?? false;
        this.#onFailure = options.onFailure;
        this.#concurrency = options.concurrency ?? 5;

        if (!Number.isSafeInteger(this.#concurrency) || this.#concurrency < 1) {
            throw new errors.ValidationError({
                message: 'AssetScraper `concurrency` must be a positive integer'
            });
        }

        this.#defaultOptions = {
            optimize: options.optimize ?? true
        };

        // Set the base URL, but also trim trailing slashes. The lookbehind keeps this fast for long runs of them
        this.#baseUrl = options.baseUrl ? options.baseUrl.replace(/(?<!\/)\/+$/, '') : false;
        if (this.#baseUrl && !(/^https?:\/\//i.test(this.#baseUrl) && URL.canParse(this.#baseUrl))) {
            throw new errors.ValidationError({
                message: 'AssetScraper `baseUrl` must be a full URL, such as `https://example.com`'
            });
        }

        this.#findOnlyMode = options?.findOnlyMode ?? false;
        this.#allowedDomains = options?.domains ?? [];
        this.#allowAllDomains = options?.allowAllDomains ?? false;

        if (this.#allowedDomains.length === 0 && !this.#allowAllDomains && !this.#baseUrl) {
            throw new errors.ValidationError({
                message: 'AssetScraper requires either `domains`, `baseUrl` or `allowAllDomains: true`'
            });
        }

        this.#blockedDomains = [...DEFAULT_BLOCKED_DOMAINS, ...(options?.blockedDomains ?? [])];
        this.#processBase64Images = options?.processBase64Images ?? false;

        if (typeof ctxOrJsonPath === 'string') {
            this.#jsonFilePath = ctxOrJsonPath;
            this.#ctx = {};
            this.#warnings = [];
        } else {
            this.#ctx = ctxOrJsonPath;
            this.#warnings = ctxOrJsonPath.warnings ? ctxOrJsonPath.warnings : [];
            this.#logger = ctxOrJsonPath.logger;
        }
        this.#settingsKeys = ['logo', 'cover_image', 'icon', 'og_image', 'twitter_image', 'portal_button_icon'];
        this.#keys = [
            'src',
            'feature_image',
            'profile_image',
            'cover_image',
            'header_image',
            'og_image',
            'twitter_image',
            'thumbnailSrc',
            'customThumbnailSrc',
            'productImageSrc'
        ];
        this.#foundItems = [];
        this.#failedDownloads = [];
        this.#assetCache = new AssetCache({
            fileCache: this.#fileCache
        });
    }

    async init() {
        await this.#assetCache.init();

        if (this.#jsonFilePath) {
            let fileContent: string;
            try {
                fileContent = await readFile(this.#jsonFilePath, 'utf-8');
            } catch (err) {
                throw new errors.InternalServerError({
                    message: `Failed to read Ghost export file: ${this.#jsonFilePath}`,
                    err: err instanceof Error ? err : undefined
                });
            }

            let ghostExport: Record<string, unknown>;
            try {
                ghostExport = JSON.parse(fileContent);
            } catch (err) {
                throw new errors.ValidationError({
                    message: `Failed to parse Ghost export file as JSON: ${this.#jsonFilePath}`,
                    err: err instanceof Error ? err : undefined
                });
            }

            // Support both { db: [{ data: {...} }] } and { data: {...} } formats
            const data = (ghostExport as any)?.db?.[0]?.data ?? (ghostExport as any)?.data;

            if (!data) {
                throw new errors.ValidationError({
                    message: 'Invalid Ghost export file: expected db[0].data or data structure'
                });
            }

            this.#originalExport = ghostExport;
            this.#ctx = data;
        }
    }

    async getRemoteMedia(requestURL: string): Promise<RemoteMediaResponse> {
        // Enforce http - http > https redirects are commonplace
        const updatedRequestURL = requestURL.replace(/^\/\//g, 'http://');

        // Encode to handle special characters in URLs
        const encodedRequestURL = encodeURI(updatedRequestURL);

        try {
            return await this.fetchWithCookies(updatedRequestURL);
        } catch {
            try {
                return await this.fetchWithCookies(encodedRequestURL);
            } catch (err: any) {
                throw new errors.InternalServerError({message: 'Failed to get remote media', err});
            }
        }
    }

    /**
     * Fetch a URL while persisting Set-Cookie headers across redirects.
     * Node's fetch with redirect:'follow' does not send cookies set by
     * intermediate redirects, which breaks cookie-gated hotlink protection
     * (e.g. WordPress "Media Permalink Lock" plugin).
     */
    private async fetchWithCookies(url: string): Promise<RemoteMediaResponse> {
        const cookies = new Map<string, string>();
        let currentUrl = url;

        for (let i = 0; i < 10; i++) {
            const headers: Record<string, string> = {};
            if (cookies.size > 0) {
                headers.cookie = Array.from(cookies.values()).join('; ');
            }

            const response = await fetch(currentUrl, {
                redirect: 'manual',
                signal: AbortSignal.timeout(60000),
                headers
            });

            // Persist cookies from Set-Cookie headers across redirects
            for (const setCookie of response.headers.getSetCookie()) {
                const nameValue = setCookie.split(';')[0].trim();
                const eqIndex = nameValue.indexOf('=');
                if (eqIndex > 0) {
                    cookies.set(nameValue.slice(0, eqIndex), nameValue);
                }
            }

            // Follow redirects manually
            if (response.status >= 300 && response.status < 400) {
                const location = response.headers.get('location');
                if (!location) {
                    break;
                }
                currentUrl = new URL(location, currentUrl).href;
                continue;
            }

            const arrayBuffer = await response.arrayBuffer();
            return {
                body: Buffer.from(arrayBuffer),
                headers: {
                    'content-type': response.headers.get('content-type') ?? undefined
                },
                statusCode: response.status
            };
        }

        throw new errors.InternalServerError({message: 'Too many redirects'});
    }

    async extractFileDataFromResponse(requestURL: string, response: RemoteMediaResponse): Promise<MediaData | null> {
        let extension: string | undefined;
        let fileMime: string | undefined;
        let body = response.body;

        // Attempt to get the file extension from the file itself
        try {
            const fileInfo = await fileTypeFromBuffer(body);
            if (fileInfo) {
                extension = fileInfo.ext;
                fileMime = fileInfo.mime;
            }
        } catch {
            // fileTypeFromBuffer threw — fall through to content-type/URL fallback below
        }

        // If fileTypeFromBuffer didn't detect the type, fall back to the content-type header and URL extension
        if (!extension || !fileMime) {
            const contentType = response.headers['content-type'];
            if (contentType) {
                fileMime = contentType.split(';')[0].trim();
            }

            const extensionFromPath = extname(new URL(requestURL).pathname)
                .replace(/^\./, '')
                .split(/[^a-z0-9]/i)
                .filter(Boolean)[0];
            if (extensionFromPath) {
                extension = extensionFromPath;
            }
        }

        // If mime is in array, it needs converting to a supported image format.
        if (fileMime && needsConverting.includes(fileMime)) {
            const converted = await convertImageBuffer(body, fileMime);
            body = converted.buffer;
            extension = converted.extension;
            fileMime = converted.mime;
        }

        if (!extension || !fileMime) {
            // console.log(`No file extension or mime found in response for file: ${requestURL}`);
            return null;
        }

        // const fileName = parse(requestURL).name + '.' + requestURL.split(/[#?]/)[0].split('.').pop().trim();
        const fileNameNoExt = parse(requestURL).name;

        // CASE: Query strings _can_ form part of the unique image URL, so rather that strip them include the in the file name
        // Then trim to last 248 chars (this will be more unique than the first 248), and trim leading & trailing dashes.
        // 248 is on the lower end of limits from various OSes and file systems
        const newFileName = slugify(parse(fileNameNoExt).base, {
            requiredChangesOnly: true
        })
            .slice(-248)
            .replace(/^-|-$/, '');

        return {
            fileBuffer: body,
            fileName: `${newFileName}.${extension}`,
            fileMime: fileMime,
            extension: `.${extension}`
        };
    }

    async resolveFileName(src: string, folder: string, newExtension?: string) {
        const assetUrl = new URL(src);

        // Decode percent-encoded values, but keep the original value when malformed.
        const decodeSegment = (segment: string): string => {
            try {
                return decodeURIComponent(segment);
            } catch {
                return segment;
            }
        };

        // Turn a pathname into normalized segments and expand nested encoded paths
        // (e.g. ".../https%3A%2F%2Fcdn.example.com%2Ffile.jpg" becomes multiple segments).
        const expandPathSegments = (pathname: string): string[] => {
            return pathname
                .split('/')
                .flatMap(segment => decodeSegment(segment).split('/'))
                .map(segment => segment.trim())
                .filter(Boolean);
        };

        // Split URL into directory segments + terminal file segment.
        const pathnameSegments = expandPathSegments(assetUrl.pathname);
        const rawFileSegment = pathnameSegments.pop() ?? 'file';
        const detectedExtension = extname(rawFileSegment) || extname(assetUrl.pathname);
        const fileExtension = newExtension ?? detectedExtension;
        const fileNameNoExt = detectedExtension ? rawFileSegment.slice(0, -detectedExtension.length) : rawFileSegment;

        // Build normalized directory path from hostname + pathname segments.
        const dirSegments = [assetUrl.host, ...pathnameSegments].map(normalizePathSegment).filter(Boolean);

        // Start filename with the normalized basename from the URL pathname.
        let normalizedFileNameBase = normalizePathSegment(fileNameNoExt);
        const fileNameParts: string[] = [];

        // Keep query params in the filename, and support path-like queries by treating
        // most query pieces as nested directories (preserving prior behavior).
        if (assetUrl.search) {
            const decodedSearch = decodeSegment(assetUrl.search.replace(/^\?/, ''));
            const searchLooksLikePath = decodedSearch.includes('/') && !decodedSearch.includes('=');

            if (searchLooksLikePath) {
                const querySegments = decodedSearch
                    .split('/')
                    .map(segment => segment.trim())
                    .filter(Boolean);

                const extensionNoDot = fileExtension.replace(/^\./, '').toLowerCase();
                if (extensionNoDot && querySegments[querySegments.length - 1]?.toLowerCase() === extensionNoDot) {
                    querySegments.pop();
                }

                if (querySegments.length > 0) {
                    const queryPathSegments = querySegments.slice(0, -1);
                    const queryFileSegment = querySegments[querySegments.length - 1];

                    // Preserve previous behavior where path-like query components become nested directories.
                    if (normalizedFileNameBase) {
                        dirSegments.push(normalizedFileNameBase);
                    }
                    dirSegments.push(...queryPathSegments.map(normalizePathSegment).filter(Boolean));

                    // The final query segment becomes the new filename base.
                    normalizedFileNameBase = normalizePathSegment(queryFileSegment);
                    fileNameParts.push(slugify(querySegments.join('/')));
                }
            } else {
                fileNameParts.push(slugify(decodedSearch));
            }
        }

        // Keep hash fragments as part of the file identity too.
        if (assetUrl.hash) {
            fileNameParts.push(slugify(decodeSegment(assetUrl.hash.replace(/^#/, ''))));
        }

        // Compose final filename + extension, then resolve collisions in FileCache.
        const fileName = [normalizedFileNameBase, ...fileNameParts].filter(Boolean).join('-');
        const theNewFileName = `${fileName}${fileExtension}`;

        const finalBasePath = join(...[...dirSegments, theNewFileName].filter(Boolean));

        // And now pass this to the file cache, which returns:
        // {
        //     filename: 'path/to/photo.jpg',
        //     storagePath: '/content/images/path/to/photo.jpg',
        //     outputPath: 'the-temp-dir/1234/abcd//content/images/path/to/photo.jpg'
        // }
        const assetFile = this.#fileCache.resolveFileName(finalBasePath, folder);

        return assetFile;
    }

    async storeMediaLocally(src: string, media: MediaData | null): Promise<string | null> {
        if (!media || !media.fileMime) {
            // console.log(`No file mime found for file: ${src}`);
            return null;
        }

        const folder = getFolderForMimeType(media.fileMime);

        if (!folder) {
            // console.log(`No storage folder found for file mime: ${media.fileMime}`);
            return null;
        }

        const assetFile = await this.resolveFileName(src, folder, media.extension);

        let imageOptions = Object.assign(assetFile, {optimize: this.#defaultOptions.optimize});

        // Different URLs can resolve to the same file (e.g. its http and https versions), so queue writes per path.
        // Paths are compared in lowercase because some file systems ignore case.
        const writeKey = assetFile.outputPath.toLowerCase();
        const previousWrite = this.#pendingWrites.get(writeKey);
        const write = (async () => {
            await previousWrite?.catch(() => {});
            return this.#fileCache.writeContentFile(media.fileBuffer, imageOptions);
        })();
        this.#pendingWrites.set(writeKey, write);

        try {
            return await write;
        } finally {
            if (this.#pendingWrites.get(writeKey) === write) {
                this.#pendingWrites.delete(writeKey);
            }
        }
    }

    async storeBase64MediaLocally(media: MediaData | null): Promise<string | null> {
        if (!media || !media.fileMime) {
            return null;
        }

        const folder = getFolderForMimeType(media.fileMime);

        if (!folder) {
            return null;
        }

        // For base64 images, use the filename directly without resolving URLs
        const imageOptions = {
            filename: media.fileName,
            outputPath: `/content/${folder}/${media.fileName}`,
            optimize: this.#defaultOptions.optimize
        };

        const newLocal = await this.#fileCache.writeContentFile(media.fileBuffer, imageOptions);

        return newLocal;
    }

    async replaceSrc(src: string, inlinedSrc: string, content: string): Promise<string> {
        if (inlinedSrc.startsWith('/content/')) {
            const theRealSrc = this.localizeSrc(inlinedSrc);
            content = content.replace(src, theRealSrc);
        } else {
            // Don't do anything yet
        }

        return content;
    }

    localizeSrc(src: string) {
        if (src.startsWith('/content/')) {
            src = join(GHOST_URL, src);
        }

        return src;
    }

    async downloadExtractSave(src: string, content: string): Promise<DownloadResult> {
        // Create a cache item, or find a existing item
        const cacheEntry = (await this.#assetCache.add(src)) as AssetCacheEntry;
        const {id: cacheId, localPath, skip} = cacheEntry;

        // Check the cache to see if we have a local src. If we do, use that to replace the found src
        if (localPath) {
            content = await this.replaceSrc(src, localPath, content);
            return {
                path: localPath,
                content
            };
        }

        // Check if this was previously attempted and failed
        if (skip) {
            // Don't try again, and don't add another failure record
            return {
                path: src,
                content
            };
        }

        let downloading = true;
        try {
            // Get the file
            const response = await this.getRemoteMedia(src);
            downloading = false;

            if (!response) {
                // logging.warn(`Failed to download remote media: ${src}`);
                await this.#assetCache.update(cacheId, 'skip', 'no response');
                this.#recordFailure({url: src, error: 'No response from server'});
                return {
                    path: src,
                    content
                };
            }

            // Update the cache with the status code (for fault-finding later on)
            await this.#assetCache.update(cacheId, 'status', response?.statusCode);

            const fileData = await this.extractFileDataFromResponse(src, response);

            // Store the file locally
            const filePath = await this.storeMediaLocally(src, fileData);
            if (!filePath) {
                await this.#assetCache.update(cacheId, 'skip', 'no storage found');
                this.#recordFailure({url: src, error: 'Failed to store media locally'});
                // logging.warn(`Failed to store media locally: ${src}`);
                return {
                    path: src,
                    content
                };
            }

            // Store the local path in the cache
            await this.#assetCache.update(cacheId, 'localPath', filePath);

            return {
                path: filePath,
                content
            };
        } catch (error: any) {
            if (this.#strictErrors && !downloading) {
                throw error;
            }
            // Log the error and continue with other assets
            const errorMessage = error?.message || 'Unknown error';
            await this.#assetCache.update(cacheId, 'skip', errorMessage);
            this.#recordFailure({url: src, error: errorMessage});

            // Return original src so the content remains valid
            return {
                path: src,
                content
            };
        }
    }

    async downloadExtractSaveBase64(dataUri: string, content: string): Promise<DownloadResult> {
        // Create a hash of the data URI to use as cache key
        const hash = createHash('md5').update(dataUri).digest('hex');
        const cacheKey = `base64-${hash}`;

        // Create a cache item, or find an existing item
        const cacheEntry = (await this.#assetCache.add(cacheKey)) as AssetCacheEntry;
        const {id: cacheId, localPath} = cacheEntry;

        // Check the cache to see if we have a local src. If we do, use that to replace the found src
        if (localPath) {
            content = await this.replaceSrc(dataUri, localPath, content);
            return {
                path: localPath,
                content
            };
        }

        // Extract file data from base64
        const fileData = await this.extractFileDataFromBase64(dataUri);

        if (!fileData) {
            await this.#assetCache.update(cacheId, 'skip', 'invalid base64 data');
            return {
                path: dataUri,
                content
            };
        }

        // Store the file locally without calling resolveFileName for base64
        const filePath = await this.storeBase64MediaLocally(fileData);
        if (!filePath) {
            await this.#assetCache.update(cacheId, 'skip', 'no storage found');
            return {
                path: dataUri,
                content
            };
        }

        // Store the local path in the cache
        await this.#assetCache.update(cacheId, 'localPath', filePath);

        // Replace the data URI with the local path
        content = await this.replaceSrc(dataUri, filePath, content);

        return {
            path: filePath,
            content
        };
    }

    async findMatchesInString(content: string): Promise<string[]> {
        if (this.#allowAllDomains) {
            return this.findAllUrlsExceptBlocked(content);
        }
        return this.findUrlsFromAllowedDomains(content);
    }

    /** Find the Ghost site's own files. Without a URL to fetch them from, they're left as they are. */
    #findGhostFiles(content: string): string[] {
        return this.#baseUrl ? (content.match(GHOST_FILE_REGEX) ?? []) : [];
    }

    async #inlineGhostFiles(content: string): Promise<string> {
        const newSrcs = new Map<string, string>();
        for (const src of new Set(this.#findGhostFiles(content))) {
            if (this.#findOnlyMode) {
                this.#foundItems.push(src);
                continue;
            }

            const absoluteSrc = await this.normalizeUrl(src);
            const {path: newSrc} = await this.downloadExtractSave(absoluteSrc, '');
            if (newSrc !== absoluteSrc) {
                newSrcs.set(src, this.localizeSrc(newSrc));
            }
        }

        // Replace them in one go, as a new path can be the same as another file's old one
        return newSrcs.size > 0 ? content.replace(GHOST_FILE_REGEX, src => newSrcs.get(src) ?? src) : content;
    }

    private findUrlsFromAllowedDomains(content: string): string[] {
        const theMatches: string[] = [];

        for (const domain of this.#allowedDomains) {
            // NOTE: the src could end with a quote, apostrophe or double-backslash, comma, space, or ) - hence the termination symbols
            const srcTerminationSymbols = `("|\\)|'|(?=(?:,https?))| |<|\\\\|&quot;|$)`;
            const regex = new RegExp(`(${escapeStringRegexp(domain)}.*?)(${srcTerminationSymbols})`, 'igm');
            const matches = content.matchAll(regex);

            // Simplify the matches so we only get the result needed
            let matchesArray = Array.from(matches, (m: any) => m[1]);

            // Trim trailing commas from each match
            matchesArray = matchesArray.map(item => {
                return item.replace(/,$/, '');
            });

            theMatches.push(...matchesArray);
        }

        return theMatches;
    }

    private findAllUrlsExceptBlocked(content: string): string[] {
        // Match any http/https URL with same termination symbols as allowedDomains matching
        const srcTerminationSymbols = `("|\\)|'|(?=(?:,https?))| |<|\\\\|&quot;|$)`;
        const urlRegex = new RegExp(`(https?://[^\\s"'<>)\\\\,]+?)(${srcTerminationSymbols})`, 'igm');
        const matches = content.matchAll(urlRegex);

        let matchesArray = Array.from(matches, (m: any) => m[1]);

        // Trim trailing commas from each match
        matchesArray = matchesArray.map(item => {
            return item.replace(/,$/, '');
        });

        const noAllowedDomains = this.#allowedDomains.length === 0;
        const noCustomBlockedDomains = this.#blockedDomains.length === DEFAULT_BLOCKED_DOMAINS.length;
        const requireFileExtension = noAllowedDomains && noCustomBlockedDomains;

        return matchesArray.filter(url => {
            if (this.isBlockedDomain(url)) {
                return false;
            }

            if (requireFileExtension && !this.hasFileExtension(url)) {
                return false;
            }

            return true;
        });
    }

    private isBlockedDomain(url: string): boolean {
        if (this.#blockedDomains.length === 0) {
            return false;
        }

        for (const blocked of this.#blockedDomains) {
            if (blocked instanceof RegExp) {
                if (blocked.test(url)) {
                    return true;
                }
            } else {
                // Prefix match for plain URLs
                if (url.startsWith(blocked)) {
                    return true;
                }
            }
        }
        return false;
    }

    private hasFileExtension(url: string): boolean {
        try {
            const pathname = new URL(url).pathname;
            // Check if pathname ends with a file extension (e.g., .jpg, .png, .mp4)
            return /\.[a-z0-9]+$/i.test(pathname);
        } catch {
            return false;
        }
    }

    async findBase64ImagesInString(content: string): Promise<string[]> {
        const theMatches: string[] = [];

        // Match data URI scheme for images: data:image/[mime-type];base64,[base64-data]
        // Termination symbols similar to URL matching
        const base64Regex = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi;
        const matches = content.matchAll(base64Regex);

        // Extract the full data URI from each match
        for (const match of matches) {
            theMatches.push(match[0]);
        }

        return theMatches;
    }

    async extractFileDataFromBase64(dataUri: string): Promise<MediaData | null> {
        // Parse the data URI to extract mime type and base64 data
        const matches = dataUri.match(/^data:image\/([^;]+);base64,(.+)$/);

        if (!matches) {
            return null;
        }

        const mimeType = `image/${matches[1]}`;
        const base64Data = matches[2];

        // Decode base64 to buffer
        let body: Buffer = Buffer.from(base64Data, 'base64');

        // Generate a hash of the buffer for a consistent filename (for deduplication)
        const hash = createHash('md5').update(body).digest('hex');

        // Get file type from buffer
        let extension;
        let fileMime = mimeType;

        try {
            const fileInfo = await fileTypeFromBuffer(body);
            if (fileInfo) {
                extension = fileInfo.ext;
                fileMime = fileInfo.mime;
            }
        } catch {
            // Fallback to the mime from the data URI
            const mimeToExtMap: Record<string, string> = {
                'image/jpeg': 'jpg',
                'image/jpg': 'jpg',
                'image/png': 'png',
                'image/gif': 'gif',
                'image/webp': 'webp',
                'image/svg+xml': 'svg',
                'image/avif': 'avif',
                'image/heif': 'heif',
                'image/heic': 'heic',
                'image/tiff': 'tif'
            };
            extension = mimeToExtMap[mimeType] || 'jpg';
        }

        // If mime is in array, it needs converting to a supported image format
        if (needsConverting.includes(fileMime)) {
            const converted = await convertImageBuffer(body, fileMime);
            body = converted.buffer;
            extension = converted.extension;
            fileMime = converted.mime;
        }

        if (!extension || !fileMime) {
            return null;
        }

        // Use hash as filename for deduplication
        const fileName = `base64-${hash}.${extension}`;

        return {
            fileBuffer: body,
            fileName: fileName,
            fileMime: fileMime,
            extension: `.${extension}`
        };
    }

    async normalizeUrl(src: string): Promise<string> {
        // Replace the Ghost URL placeholder with the actual URL
        if (this.#baseUrl) {
            src = src.replace(GHOST_URL, this.#baseUrl);
        }

        // If UTL is like `//example.com`, add `https:` to the start
        if (src.startsWith('//')) {
            src = `https:${src}`;
        }

        // If URL is relative, add the base URL
        if (src.startsWith('/')) {
            src = `${this.#baseUrl}${src}`;
        }

        return src;
    }

    async inlineContent(content: string): Promise<string> {
        // Do this first, as every other asset is replaced with a `__GHOST_URL__` path
        content = await this.#inlineGhostFiles(content);

        // Process base64 images first if enabled
        if (this.#processBase64Images) {
            const base64Matches = await this.findBase64ImagesInString(content);

            for (const dataUri of base64Matches) {
                // If in findOnlyMode, just push data URIs to an array and continue
                if (this.#findOnlyMode) {
                    this.#foundItems.push(dataUri);
                    continue;
                }

                const result = await this.downloadExtractSaveBase64(dataUri, content);
                content = result.content;
            }
        }

        // Then process domain-based images
        const matches = await this.findMatchesInString(content);

        for (const src of matches) {
            // If in findOnlyMode, just puch srcs to an array and continue
            if (this.#findOnlyMode) {
                this.#foundItems.push(src);
                continue;
            }

            const absoluteSrc = await this.normalizeUrl(src);

            // Only the path is used here. For cached assets, `result.content` already has one occurrence replaced, and
            // replacing again would hit the next URL starting with this one (e.g. `photo.jpg` in `photo.jpg?w=300`).
            const {path: filePath} = await this.downloadExtractSave(absoluteSrc, content);

            // Replace the newly inlined src in the content
            content = await this.replaceSrc(src, filePath, content);
        }

        return content;
    }

    async inlinePostTagUserObject(post: GhostContentObject): Promise<void> {
        await this.#processFields(this.#getRowFields(post));
    }

    /**
     * Process assets for a single object (post, tag, or author) using get/set methods.
     * The object is duck-typed — it needs get(field) and set(field, value).
     * Downloads and localizes images in content fields (html, lexical, codeinjection)
     * and image URL fields (feature_image, og_image, profile_image, etc.).
     * Fields not in the object's schema are silently skipped.
     */
    async processAssets(obj: {get(field: string): any; set(field: string, value: any): any}): Promise<void> {
        await this.#processFields(this.#getFields(obj));
    }

    #getFields(obj: {get(field: string): any; set(field: string, value: any): any}): AssetField[] {
        const toField = (name: string, isContent: boolean): AssetField => ({
            isContent,
            get: () => {
                try {
                    return obj.get(name);
                } catch {
                    return null; // Not in the object's schema
                }
            },
            set: value => obj.set(name, value)
        });

        return [...CONTENT_FIELDS.map(name => toField(name, true)), ...this.#keys.map(name => toField(name, false))];
    }

    #getRowFields(row: Record<string, any>): AssetField[] {
        return this.#getFields({
            get: field => row[field],
            set: (field, value) => {
                row[field] = value;
            }
        });
    }

    async #processFields(fields: AssetField[]): Promise<void> {
        if (this.#findOnlyMode) {
            await this.#listAssets(fields);
            return;
        }

        for (const field of fields) {
            const value = field.get();
            if (!value || typeof value !== 'string') {
                continue;
            }

            if (field.isContent) {
                field.set(await this.inlineContent(value));
                continue;
            }

            const absoluteSrc = await this.normalizeUrl(value);
            if (absoluteSrc.startsWith(GHOST_URL)) {
                continue; // There's no URL to fetch it from
            }

            const {path: newSrc} = await this.downloadExtractSave(absoluteSrc, absoluteSrc);
            if (newSrc !== absoluteSrc) {
                field.set(this.localizeSrc(newSrc));
            }
        }
    }

    /** Add the assets `#processFields` would store to `foundItems`, once each. */
    async #listAssets(fields: AssetField[]): Promise<void> {
        const found = await this.#findAssetUrls(fields);

        if (this.#processBase64Images) {
            for (const field of fields) {
                const value = field.isContent && field.get();
                if (value && typeof value === 'string') {
                    found.push(...(await this.findBase64ImagesInString(value)));
                }
            }
        }

        const listed = new Set(this.#foundItems);
        for (const item of new Set(found)) {
            if (!listed.has(item)) {
                this.#foundItems.push(item);
            }
        }
    }

    /**
     * Find the remote asset URLs `#processFields` would download, without downloading them.
     * Embedded data URIs and anything else that isn't an http(s) URL are left for `#processFields` to handle.
     */
    async #findAssetUrls(fields: AssetField[]): Promise<string[]> {
        const urls = new Set<string>();
        for (const field of fields) {
            const value = field.get();
            if (!value || typeof value !== 'string') {
                continue;
            }

            const srcs = field.isContent
                ? [...(await this.findMatchesInString(value)), ...this.#findGhostFiles(value)]
                : [value];
            for (const src of srcs) {
                const url = await this.normalizeUrl(src);
                if (/^https?:\/\//i.test(url) && URL.canParse(url)) {
                    // Matches are slices that keep the whole content string in memory, so copy each one
                    urls.add(JSON.parse(JSON.stringify(url)));
                }
            }
        }

        return [...urls];
    }

    /**
     * Process every post, tag and author in a MigrateContext, with a task for each one and the assets it is currently
     * downloading listed beneath it. Return the result from an mg-queue task:
     *
     *     task: async task => scraper.processContext(context, task)
     *
     * Everything is numbered together. Pass the task to show how many there are of each type with it.
     *
     * Up to `concurrency` assets download at once. A post's assets go first, and later posts use any spare downloads. If
     * an asset can't be stored, or a post can't be saved, no new work starts and the task fails once active work has
     * finished. Use the queue's `exitOnError` to stop the rest of the queue too.
     */
    processContext(context: AssetEntityContext, step?: StepProgress): Subtasks {
        const {countPosts, countUsedTags, countUsedAuthors} = context.db.stmts;
        const types = [
            {label: 'Post', stream: 'streamPosts', total: countPosts.get()!.count},
            {label: 'Tag', stream: 'streamTags', total: countUsedTags.get()!.count},
            {label: 'Author', stream: 'streamAuthors', total: countUsedAuthors.get()!.count}
        ] as const;

        const getFields = this.#getFields.bind(this);
        // Saving a post also saves its tags and authors, which is safe as each group finishes before the next
        const groups = types.map(({label, stream, total}): AssetGroup => ({
            label,
            total,
            summary: countOf(total, label.toLowerCase()),
            // Entities are read as tasks reach them, so memory doesn't grow with the size of the content
            async *items() {
                for await (const entity of context[stream]({batchSize: 25})) {
                    yield {
                        name: getItemName(entity.data, entity.ghostId),
                        fields: getFields(entity),
                        save: () => entity.save(context.db)
                    };
                }
            }
        }));
        return this.#processGroups(groups, step);
    }

    /**
     * Process everything with assets in the Ghost JSON export file or data objects passed to the constructor, with the
     * same tasks, download order and error handling as `processContext`. Post meta is processed with its post, and
     * settings have one task for the site and one for the theme. For a file, call `writeUpdatedJson` afterwards to save
     * the result.
     */
    processJson(step?: StepProgress): Subtasks {
        if (this.#jsonFilePath && !this.#originalExport) {
            throw new errors.ValidationError({
                message: 'The Ghost export file has not been read yet. Call init() before processing it'
            });
        }

        const ctx = this.#ctx;
        const data = ctx.result?.data;

        const metaByPost = new Map<unknown, GhostContentObject[]>();
        for (const meta of ctx.posts_meta ?? data?.posts_meta ?? []) {
            metaByPost.set(meta.post_id, [...(metaByPost.get(meta.post_id) ?? []), meta]);
        }
        const posts = (ctx.posts ?? data?.posts ?? []).map(post => {
            const meta = metaByPost.get(post.id) ?? [];
            metaByPost.delete(post.id);
            return [post, ...meta];
        });
        const unmatchedMeta = [...metaByPost.values()].flat();

        /** Each item is a row, followed by any others to process with it. */
        const createGroup = (label: string, items: GhostContentObject[][], plural?: string): AssetGroup => ({
            label,
            total: items.length,
            summary: countOf(items.length, label.toLowerCase(), plural),
            items: () =>
                items.map(rows => ({
                    name: getItemName(rows[0], rows[0].id),
                    fields: rows.flatMap(row => this.#getRowFields(row)),
                    save: () => {}
                }))
        });
        const toItems = (rows: GhostContentObject[] = []) => rows.map(row => [row]);

        const createSettingsGroup = (name: string, fields: AssetField[]): AssetGroup => ({
            total: fields.length > 0 ? 1 : 0,
            summary: name.toLowerCase(),
            items: () => (fields.length > 0 ? [{name, fields, save: () => {}}] : [])
        });

        const groups = [
            createGroup('Post', posts),
            createGroup('Post meta', toItems(unmatchedMeta), 'post meta'),
            createGroup('Tag', toItems(ctx.tags ?? data?.tags)),
            createGroup('Author', toItems(ctx.users ?? data?.users)),
            createGroup('Newsletter', toItems(ctx.newsletters ?? data?.newsletters)),
            createGroup('Snippet', toItems(ctx.snippets ?? data?.snippets)),
            createSettingsGroup('Site settings', this.#getSettingsFields(ctx.settings ?? data?.settings)),
            createSettingsGroup(
                'Theme settings',
                this.#getThemeSettingsFields(ctx.custom_theme_settings ?? data?.custom_theme_settings)
            )
        ];
        return this.#processGroups(groups, step);
    }

    #getSettingsFields(settings: SettingsItem[] = []): AssetField[] {
        return settings.flatMap((setting): AssetField[] => {
            const {key, value} = setting;
            const isContent = key === 'codeinjection_head' || key === 'codeinjection_foot';

            // The Portal button can also use a built-in icon, such as `icon-1`
            if (isContent || (this.#settingsKeys.includes(key) && String(value).includes('/'))) {
                return [
                    {
                        isContent,
                        get: () => setting.value,
                        set: newValue => {
                            setting.value = newValue;
                        }
                    }
                ];
            }

            if (key === 'navigation' || key === 'secondary_navigation') {
                let links: any;
                try {
                    links = JSON.parse(value);
                } catch {
                    return [];
                }
                return (Array.isArray(links) ? links : [])
                    .filter(link => link?.icon)
                    .map(link => ({
                        isContent: false,
                        get: () => link.icon,
                        set: icon => {
                            link.icon = icon;
                            setting.value = JSON.stringify(links);
                        }
                    }));
            }

            return [];
        });
    }

    #getThemeSettingsFields(settings: CustomThemeSettingsItem[] = []): AssetField[] {
        return settings
            .filter(({type, value}) => type === 'image' && value)
            .map(setting => ({
                isContent: false,
                get: () => setting.value,
                set: value => {
                    setting.value = value;
                }
            }));
    }

    /** Process each group in turn, with a task for each item and its assets. */
    #processGroups(groups: AssetGroup[], step?: StepProgress): Subtasks {
        const itemCount = groups.reduce((sum, {total}) => sum + total, 0);
        if (itemCount > 0) {
            // Explains the total, as items of every type are numbered together
            const summaries = groups.filter(({total}) => total > 0).map(({summary}) => summary);
            step?.update({output: summaries.join(', ')});
        }

        let stopped = false;
        const stop = (error: unknown): never => {
            stopped = true;
            throw error;
        };

        let freeDownloads = this.#concurrency;
        const waiting: {itemOrder: number; start: () => void}[] = [];
        const downloads = new Map<string, Promise<void>>();

        /** Wait for a download slot. Earlier items go first, and later ones only use slots they leave free. */
        const takeSlot = async (itemOrder: number): Promise<void> => {
            if (freeDownloads > 0) {
                freeDownloads -= 1;
                return;
            }
            await new Promise<void>(start => {
                waiting.push({itemOrder, start});
            });
        };
        const releaseSlot = async (): Promise<void> => {
            // Let the item that was last given a slot ask for its next one first
            await setImmediate();
            if (waiting.length === 0) {
                freeDownloads += 1;
                return;
            }
            const next = waiting.reduce((first, other) => (other.itemOrder < first.itemOrder ? other : first));
            waiting.splice(waiting.indexOf(next), 1);
            next.start();
        };

        const download = (url: string, itemOrder: number, onStart: () => void): Promise<void> => {
            const existing = downloads.get(url);
            if (existing) {
                onStart();
                return existing;
            }
            const work = (async () => {
                await takeSlot(itemOrder);
                try {
                    onStart();
                    if (!stopped) {
                        await this.downloadExtractSave(url, '');
                    }
                } finally {
                    downloads.delete(url);
                    releaseSlot();
                }
            })();
            // The queue handles the error when it runs the task, which can be after the download fails
            work.catch(() => {});
            downloads.set(url, work);
            return work;
        };

        const createDownloadTask = (url: string, title: string, itemOrder: number): Task => {
            let work: Promise<void>;
            return {
                title,
                // The queue shows a task as running once this resolves, so wait here until it has a download slot
                skip: async () => {
                    await new Promise<void>(onStart => {
                        work = download(url, itemOrder, onStart);
                    });
                    return false;
                },
                task: () => work.catch(stop)
            };
        };

        // Items are updated one at a time, as those sharing an embedded image would write to the same file
        let lastUpdate: Promise<void> = Promise.resolve();
        const update = ({fields, save}: AssetItem): Promise<boolean> => {
            const work = lastUpdate.then(async () => {
                if (stopped) {
                    return false;
                }
                await this.#processFields(fields);
                if (!this.#findOnlyMode) {
                    save();
                }
                return true;
            });
            lastUpdate = work.then(
                () => {},
                () => {}
            );
            return work;
        };

        const createItemTask = (item: AssetItem, title: string, itemOrder: number, onClose: () => void): Task => ({
            title,
            task: async ctx => {
                try {
                    const urls = this.#findOnlyMode ? [] : await this.#findAssetUrls(item.fields);
                    const tasks = urls
                        .filter(url => {
                            const cached = this.#assetCache.findBySrc(url);
                            return !cached?.localPath && !cached?.skip;
                        })
                        .map((url, index, {length}) =>
                            createDownloadTask(url, `${index + 1}/${length}: ${url}`, itemOrder)
                        );
                    return new Subtasks(tasks, {
                        // Downloads have their own limit, shared by every item
                        concurrency: Math.max(1, tasks.length),
                        after: async () => {
                            try {
                                const updated = await update(item).catch(stop);
                                const failed = urls.filter(url => this.#assetCache.findBySrc(url)?.skip).length;
                                if (failed) {
                                    ctx.update({title: `${title} (${failed} failed)`});
                                }
                                if (!updated) {
                                    // Another item failed first, so don't show this one as done
                                    ctx.skip();
                                }
                            } finally {
                                onClose();
                            }
                        }
                    });
                } catch (error) {
                    onClose();
                    return stop(error);
                }
            }
        });

        const items = async function* (): AsyncGenerator<Task> {
            const open = new Set<Promise<void>>();
            let itemOrder = 0;
            for (const {label, items: getItems} of groups) {
                for await (const item of getItems()) {
                    // Let the previous item claim its download slots first, and the progress display update
                    await setImmediate();
                    if (stopped) {
                        return;
                    }
                    itemOrder += 1;
                    let onClose = () => {};
                    const closed = new Promise<void>(resolve => {
                        onClose = resolve;
                    });
                    open.add(closed);
                    closed.then(() => open.delete(closed));
                    const title = `${itemOrder}/${itemCount}: ${label ? `${label}: ` : ''}${item.name}`;
                    yield createItemTask(item, title, itemOrder, onClose);
                }
                await Promise.all(open);
            }
        };

        const guardedItems = async function* (): AsyncGenerator<Task> {
            try {
                yield* items();
            } catch (error) {
                stop(error);
            }
        };

        return new Subtasks(guardedItems(), {
            concurrency: this.#concurrency,
            total: itemCount,
            // List every item on small sites, but only the active ones on larger sites
            keepOnScreen: itemCount <= MAX_LISTED_ITEMS
        });
    }

    async doSettingsObject(settings: SettingsItem[]): Promise<void> {
        await this.#processFields(this.#getSettingsFields(settings));
    }

    async doCustomThemeSettingsObject(settings: CustomThemeSettingsItem[]): Promise<void> {
        await this.#processFields(this.#getThemeSettingsFields(settings));
    }

    async doNewslettersObject(newsletters: NewsletterItem[]): Promise<void> {
        await this.#processFields(newsletters.flatMap(newsletter => this.#getRowFields(newsletter)));
    }

    close(): void {
        this.#assetCache.close();
    }

    #recordFailure(failure: FailedDownload): void {
        if (this.#retainFailures) {
            this.#failedDownloads.push(failure);
        }
        this.#onFailure?.(failure);
    }

    get foundItems() {
        return this.#foundItems;
    }

    get failedDownloads() {
        return this.#failedDownloads;
    }

    async writeUpdatedJson(outputPath?: string): Promise<string> {
        const filePath = outputPath ?? this.#jsonFilePath;

        if (!filePath) {
            throw new errors.ValidationError({
                message: 'No output path specified and no input JSON file to derive one from'
            });
        }

        if (!this.#originalExport) {
            throw new errors.InternalServerError({
                message: 'No Ghost export data available. Did you initialize with a JSON file?'
            });
        }

        // Write back in the same format as the input
        if ((this.#originalExport as any).db) {
            (this.#originalExport as any).db[0].data = this.#ctx;
        } else {
            (this.#originalExport as any).data = this.#ctx;
        }

        try {
            await writeFile(filePath, JSON.stringify(this.#originalExport, null, 4));
        } catch (err) {
            throw new errors.InternalServerError({
                message: `Failed to write updated Ghost export file: ${filePath}`,
                err: err instanceof Error ? err : undefined
            });
        }

        return filePath;
    }

    /**
     * @deprecated Use `processJson` with mg-queue. This does the same from a single Listr task, with what is being
     * processed as its output.
     */
    getTasks(): AssetListrTask[] {
        return [
            {
                title: 'Assets',
                task: async (_ctx, listrTask) => {
                    const queue = new Queue({
                        concurrency: 1,
                        exitOnError: true,
                        renderer: {
                            onTaskStart({title, parentTitle, depth}) {
                                if (depth > 0) {
                                    listrTask.output = depth > 1 ? `${parentTitle}: ${title}` : title;
                                }
                            },
                            onTaskComplete() {},
                            onTaskError() {},
                            onTaskSkip() {},
                            onQueueEnd() {}
                        }
                    });
                    const {errors: taskErrors} = await queue.run([
                        {title: 'Assets', task: async () => this.processJson()}
                    ]);
                    if (taskErrors.length > 0) {
                        throw taskErrors[0].error;
                    }
                    const failed = this.failedDownloads.length;
                    listrTask.output = failed > 0 ? `${failed} failed` : null;
                }
            }
        ];
    }
}
