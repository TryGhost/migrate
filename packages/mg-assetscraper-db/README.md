# Asset Scraper

Downloads remote assets from Ghost migration data and replaces URLs with local Ghost paths.

## What It Does

- Discovers remote assets (images, media, files) in posts, tags, and authors (and settings, newsletters, and snippets with the deprecated `getTasks()`)
- Downloads and stores them locally in Ghost's content structure (`/content/images`, `/content/media`, `/content/files`)
- Replaces remote URLs with `__GHOST_URL__/content/...` paths
- Caches downloads in SQLite to avoid re-downloading duplicates
- Auto-converts unsupported formats (HEIC/HEIF → JPEG, AVIF → WebP)

## Usage

```javascript
import AssetScraper from '@tryghost/mg-assetscraper-db';
import fsUtils from '@tryghost/mg-fs-utils';
import {MigrateContext} from '@tryghost/mg-context';
import {makeTaskRunner} from '@tryghost/listr-smart-renderer';

// Create file cache for storing downloaded assets
const fileCache = new fsUtils.FileCache('my-migration');

// Migration data to process
const context = new MigrateContext({dbPath: './migration.sqlite'});
await context.init();
// ...add posts, with their tags and authors

// Initialize scraper
const scraper = new AssetScraper(fileCache, {
    domains: [
        'https://old-site.com',
        'https://cdn.image-service.com'
    ],
    concurrency: 5
});

await scraper.init();

// Download the assets and update the posts, tags, and authors that use them
const taskRunner = makeTaskRunner({
    title: 'Fetch assets',
    task: (ctx, task) => scraper.processContext(context, task)
}, {topLevel: true});
await taskRunner.run();

// Check for any failed downloads
console.log(scraper.failedDownloads);

scraper.close();
await context.close();
```

`processContext` works with [mg-context](../mg-context)'s `MigrateContext`, and saves each post, tag, and author for you. Each one has a task, with the assets being downloaded listed beneath it. Posts, tags, and authors are each numbered separately. With more than 30 in total, only the active ones are listed:

```
› Fetch assets
 › 1/3: Post: Lorem Ipsum - lorem-ipsum
  ⠙ 1/25: https://old-site.com/1.jpg
  ⠙ 2/25: https://old-site.com/2.jpg
```

Set `concurrency` to change how many assets download at once (default 5). The assets in one post are downloaded before those in the next, and later posts only use downloads the earlier ones leave spare. Each active download is held in memory, so use a low number for sites with large media files. Failed downloads keep their original URL and are counted on the post, such as `(1 failed)`.

### Process one object at a time

Use `processAssets` to write your own loops instead. It downloads one asset at a time, and doesn't show progress. It's duck-typed — it works with any object that has `get(field)` and `set(field, value)` methods, so it handles posts, tags, and authors equally. Fields not in the object's schema are silently skipped.

It processes two categories of fields:

1. **Content fields** (`html`, `lexical`, `codeinjection_head`, `codeinjection_foot`) — scans the content string for asset URLs, downloads them, and replaces URLs inline
2. **Image URL fields** (`feature_image`, `og_image`, `twitter_image`, `profile_image`, `cover_image`, etc.) — downloads the image at the URL and replaces it with a local `__GHOST_URL__/content/images/...` path

Process posts, tags, and authors in separate loops. Tags and authors are much smaller sets than posts, so they get their own passes rather than being processed redundantly on every post:

```javascript
await context.forEachPost(async (post) => {
    await scraper.processAssets(post);
});

await context.forEachTag(async (tag) => {
    await scraper.processAssets(tag);
});

await context.forEachAuthor(async (author) => {
    await scraper.processAssets(author);
});
```

No explicit `save()` is needed — `forEachPost`, `forEachTag`, and `forEachAuthor` each save automatically after the callback returns. The asset cache deduplicates downloads across all three loops, so the same image URL is only fetched once.

### Scrape from all domains

Use `allowAllDomains` to scrape assets from any domain, optionally excluding specific ones. You can also supple a regular expression (as a literal or object)

```javascript
const scraper = new AssetScraper(fileCache, {
    allowAllDomains: true,
    blockedDomains: [
        'https://ads.example.com',
        /https?:\/\/[a-z0-9-]+.example.com/,
        new RegExp('https?://[a-z0-9-]+.other-example.com')
    ]
});
```

**Note:** When using `allowAllDomains` without any custom `domains` or `blockedDomains`, only URLs with file extensions (e.g., `.jpg`, `.png`, `.mp4`) are scraped. This prevents scraping non-asset URLs like API endpoints or web pages. Adding custom domain configuration disables this filter.

## Options

| Option                | Type                   | Default     | Description                                                               |
|-----------------------|------------------------|-------------|---------------------------------------------------------------------------|
| `domains`             | `string[]`             | `[]`        | Whitelist of allowed domains to scrape from (include protocol)            |
| `allowAllDomains`     | `boolean`              | `false`     | Scrape from any domain instead of using whitelist                         |
| `blockedDomains`      | `(string \| RegExp)[]` | `[]`        | Domains to exclude when `allowAllDomains` is `true`                       |
| `optimize`            | `boolean`              | `true`      | Optimize images using sharp                                               |
| `findOnlyMode`        | `boolean`              | `false`     | Only discover assets, don't download (access via `scraper.foundItems`)    |
| `concurrency`         | `number`               | `5`         | Maximum assets `processContext()` downloads at once                       |
| `baseUrl`             | `string`               | `undefined` | Base URL for resolving relative URLs (only needed for Ghost JSON exports) |
| `processBase64Images` | `boolean`              | `false`     | Extract embedded base64 images and save as files                          |

## Deprecated: `getTasks()`

> **Deprecated:** use `processContext()` for new migrations. `getTasks()` remains for scraping Ghost JSON export files, and settings, newsletters, and snippets, which `processContext()` doesn't support.

`getTasks()` isn't affected by `concurrency`. It works on up to 5 items of each type at a time, downloading each one's assets in turn.

### Scrape from data objects

```javascript
import AssetScraper from '@tryghost/mg-assetscraper-db';
import fsUtils from '@tryghost/mg-fs-utils';
import {makeTaskRunner} from '@tryghost/listr-smart-renderer';

// Create file cache for storing downloaded assets
const fileCache = new fsUtils.FileCache('my-migration');

// Migration data to process
const ctx = {
    posts: [...],
    tags: [...],
    users: [...],
    settings: [...],
    newsletters: [...]
};

// Initialize scraper
const scraper = new AssetScraper(fileCache, {
    domains: [
        'https://old-site.com',
        'https://cdn.image-service.com'
    ]
}, ctx);

await scraper.init();

// Run asset scraping tasks
const tasks = scraper.getTasks();
const taskRunner = makeTaskRunner(tasks, {
    concurrent: 5
});
await taskRunner.run();

// Check for any failed downloads
console.log(scraper.failedDownloads);
```

### Scrape from a Ghost JSON export file

Instead of passing data objects, you can pass a path to a Ghost JSON export file. The scraper reads the file, processes all assets, and can write an updated file with local asset paths.

```javascript
import AssetScraper from '@tryghost/mg-assetscraper-db';
import fsUtils from '@tryghost/mg-fs-utils';
import {makeTaskRunner} from '@tryghost/listr-smart-renderer';

const fileCache = new fsUtils.FileCache('my-migration', {
    tmpPath: '/path/to/tmp',
    batchName: 'batch-name'
});

const scraper = new AssetScraper(fileCache, {
    allowAllDomains: true
}, '/path/to/ghost.json');

await scraper.init();

const tasks = scraper.getTasks();
const taskRunner = makeTaskRunner(tasks, {
    verbose: false,
    exitOnError: false,
    concurrent: false
});
await taskRunner.run();

// Write the updated JSON with local asset references
await scraper.writeUpdatedJson();

// Or write to a different path
await scraper.writeUpdatedJson('/path/to/output.json');
```

Downloaded assets are stored under the FileCache's zip directory in Ghost's content structure (e.g. `{tmpPath}/mg/{cacheKey}/zip/content/images/...`).

Both Ghost export formats are supported:

- `{ db: [{ data: { posts: [...], ... } }] }` — standard Ghost export
- `{ data: { posts: [...], ... } }` — flat format

The output preserves whichever format the input used.

### Context Object

The context object contains the Ghost migration data to process. Pass data directly or via `result.data`:

```javascript
// Direct format
{
    posts: [...],
    posts_meta: [...],
    tags: [...],
    users: [...],
    settings: [...],
    custom_theme_settings: [...],
    snippets: [...],
    newsletters: [...]
}

// Alternative format
{
    result: {
        data: {
            posts: [...],
            // etc.
        }
    }
}
```

## Supported File Types

- **Images:** JPEG, PNG, GIF, WebP, SVG, ICO, AVIF, HEIC, HEIF
- **Media:** MP4, WebM, OGG, MP3, WAV, M4A
- **Files:** PDF, JSON, XML, RTF, OpenDocument formats, Microsoft Office formats

## Notes

- HEIC/HEIF images are automatically converted to JPEG
- AVIF images are automatically converted to WebP
- The SQLite cache prevents re-downloading assets across multiple runs
- Failed downloads are tracked in `scraper.failedDownloads`:

```javascript
[
    {
        url: 'https://example.com/image.jpg',
        error: 'Failed to store media locally'   // Reason for failure
    }
]
```
