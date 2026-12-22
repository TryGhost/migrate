# Asset Scraper

Downloads remote assets from Ghost migration data and replaces URLs with local Ghost paths.

## What It Does

- Discovers remote assets (images, media, files) in posts, tags, and authors (and newsletters, snippets, and settings in Ghost JSON export files)
- Downloads and stores them locally in Ghost's content structure (`/content/images`, `/content/media`, `/content/files`)
- Replaces remote URLs with `__GHOST_URL__/content/...` paths
- Caches downloads in SQLite to avoid re-downloading duplicates
- Auto-converts unsupported formats (HEIC/HEIF → JPEG, AVIF → WebP)

## Usage

```javascript
import AssetScraper from '@tryghost/mg-assetscraper-db';
import fsUtils from '@tryghost/mg-fs-utils';
import {MigrateContext} from '@tryghost/mg-context';
import {Queue} from '@tryghost/mg-queue';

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
const queue = new Queue({renderer: 'dynamic'});
await queue.run([{
    title: 'Fetch assets',
    task: async task => scraper.processContext(context, task)
}]);

// Check for any failed downloads
console.log(scraper.failedDownloads);

scraper.close();
await context.close();
```

`processContext` returns subtasks for [mg-queue](../mg-queue). It works with [mg-context](../mg-context)'s `MigrateContext`, and saves each post, tag, and author for you. Each one has a task, with the assets being downloaded listed beneath it. Everything is numbered together, and passing it the `task` shows how many there are of each type. With more than 30 in total, only the active ones are listed:

```
› Fetch assets
 → 3 posts, 1 tag, 1 author
 › 1/5: Post: Lorem Ipsum - lorem-ipsum
  ⠙ 1/25: https://old-site.com/1.jpg
  ⠙ 2/25: https://old-site.com/2.jpg
 0 of 5 completed
```

Set `concurrency` to change how many assets download at once (default 5). The assets in one post are downloaded before those in the next, and later posts only use downloads the earlier ones leave spare. Each active download is held in memory, so use a low number for sites with large media files. Failed downloads keep their original URL and are counted on the post, such as `(1 failed)`.

### Scrape from a Ghost JSON export file

Pass the path to a Ghost JSON export file before the options, and use `processJson` instead of `processContext`:

```javascript
import AssetScraper from '@tryghost/mg-assetscraper-db';
import fsUtils from '@tryghost/mg-fs-utils';
import {Queue} from '@tryghost/mg-queue';

const fileCache = new fsUtils.FileCache('my-migration');

const scraper = new AssetScraper(fileCache, '/path/to/export.json', {
    domains: ['https://cdn.image-service.com'],
    baseUrl: 'https://my-ghost-site.com',
    concurrency: 5
});

await scraper.init();

const queue = new Queue({renderer: 'dynamic'});
await queue.run([{
    title: 'Fetch assets',
    task: async task => scraper.processJson(task)
}]);

// Save the export with its new asset paths
await scraper.writeUpdatedJson('/path/to/output.json');

scraper.close();
```

**Note:** `writeUpdatedJson()` overwrites the original export file if you don't give it a path.

Tasks, `concurrency`, and failed downloads work as they do for `processContext`. It covers posts (with their post meta), tags, authors, newsletters, and snippets, then has one task for site settings and one for theme settings.

Ghost exports refer to the site's own files as `__GHOST_URL__/content/...`. Set `baseUrl` to the site's full URL to download these, including those within post content. For example, `__GHOST_URL__/content/images/photo.jpg` is downloaded from `https://my-ghost-site.com/content/images/photo.jpg`. You don't need to add the site to `domains` as well. Other uses of `__GHOST_URL__`, such as links to pages, aren't changed, and files that fail to download keep their `__GHOST_URL__` path. Without `baseUrl`, all `__GHOST_URL__` files are left as they are.

Both Ghost export formats are supported, and the output uses the same one as the input:

- `{ db: [{ data: { posts: [...], ... } }] }` — standard Ghost export
- `{ data: { posts: [...], ... } }` — flat format

### Process one object at a time

Use `processAssets` to write your own loops instead. It downloads one asset at a time, and doesn't show progress. It's duck-typed — it works with any object that has `get(field)` and `set(field, value)` methods, so it handles posts, tags, and authors equally. Fields not in the object's schema are silently skipped.

It processes two categories of fields:

1. **Content fields** (`html`, `lexical`, `mobiledoc`, `codeinjection_head`, `codeinjection_foot`) — scans the content string for asset URLs, downloads them, and replaces URLs inline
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

| Option                | Type                   | Default     | Description                                                                                  |
|-----------------------|------------------------|-------------|----------------------------------------------------------------------------------------------|
| `domains`             | `string[]`             | `[]`        | Whitelist of allowed domains to scrape from (include protocol)                               |
| `allowAllDomains`     | `boolean`              | `false`     | Scrape from any domain instead of using whitelist                                            |
| `blockedDomains`      | `(string \| RegExp)[]` | `[]`        | Domains to exclude when `allowAllDomains` is `true`                                          |
| `optimize`            | `boolean`              | `true`      | Optimize images using sharp                                                                  |
| `findOnlyMode`        | `boolean`              | `false`     | List assets in `scraper.foundItems`, without downloading or changing anything                |
| `concurrency`         | `number`               | `5`         | Maximum assets `processContext()` and `processJson()` download at once                       |
| `baseUrl`             | `string`               | `undefined` | Full URL of the site to fetch relative image URLs and `__GHOST_URL__/content/...` files from |
| `processBase64Images` | `boolean`              | `false`     | Extract embedded base64 images and save as files                                             |

## Deprecated: `getTasks()`

> **Deprecated:** use `processContext()` for new migrations, or `processJson()` for Ghost JSON export files.

`getTasks()` returns a list with a single [Listr](https://listr2.kilic.dev) task, which runs `processJson()`. The post and asset being processed are shown as the task's output, rather than each having a task. `concurrency` and failed downloads work the same way, and `processJson()` also accepts the data objects described here.

### Scrape from data objects

```javascript
import AssetScraper from '@tryghost/mg-assetscraper-db';
import fsUtils from '@tryghost/mg-fs-utils';
import {Listr} from 'listr2';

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
const taskRunner = new Listr(tasks);
await taskRunner.run();

// Check for any failed downloads
console.log(scraper.failedDownloads);
```

### Scrape from a Ghost JSON export file

Instead of passing data objects, you can pass a path to a Ghost JSON export file. The scraper reads the file, processes all assets, and can write an updated file with local asset paths.

```javascript
import AssetScraper from '@tryghost/mg-assetscraper-db';
import fsUtils from '@tryghost/mg-fs-utils';
import {Listr} from 'listr2';

const fileCache = new fsUtils.FileCache('my-migration', {
    tmpPath: '/path/to/tmp',
    batchName: 'batch-name'
});

const scraper = new AssetScraper(fileCache, {
    allowAllDomains: true
}, '/path/to/ghost.json');

await scraper.init();

const tasks = scraper.getTasks();
const taskRunner = new Listr(tasks);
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
