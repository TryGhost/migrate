# AGENTS.md

This file provides guidance to AI Agents when working with code in this repository.

## Overview

This is a Ghost blog migration toolkit - a monorepo with 45+ packages for migrating content from various platforms to Ghost. Requires **Node >= 22.21.1**.

## Package Manager & Dependencies

- **Always use `pnpm` for all commands.** This repository uses pnpm workspaces with Nx.
- Install dependencies with `pnpm add`, like `pnpm add some-package`. If the dependency is for development, pass the `-D` flag, like `pnpm add -D some-package`. Exact versions are pinned automatically via `savePrefix: ""` in `pnpm-workspace.yaml`.
- **Always pin exact versions.** Use `"1.2.3"` in `pnpm-workspace.yaml` catalog entries or single-package dependency specs, not `"^1.2.3"` or `"~1.2.3"`.
- **Use `workspace:*`** for dependencies on other packages in this monorepo.
- **Use the default catalog for shared dependency versions.** If a dependency is used by more than one workspace package, define the exact version once in the `catalog` section of `pnpm-workspace.yaml` and reference it from package manifests with `"catalog:"`.
- **Keep single-use dependencies local.** If a dependency is only used by one package and is not already in the catalog, keep the exact version in that package's `package.json`.
- Before adding or changing a dependency, check whether it already exists in `pnpm-workspace.yaml`. Reuse the catalog entry when present instead of adding a duplicate exact version.

## Common Commands

### Development
```bash
pnpm install                   # Install dependencies
pnpm dev                       # Local dev with tsx
pnpm dev:debug                 # Dev with DEBUG=@tryghost*,migrate:* enabled
```

### Building
```bash
pnpm build                     # Build all TypeScript packages
pnpm build:watch               # Watch mode for TypeScript
```

### Testing
```bash
pnpm test                      # Run tests + lint for all packages
pnpm test:only                 # Run tests only (no lint)

# Single package
cd packages/<name> && pnpm test
```

### Linting & Formatting

Linting (oxlint) and formatting (oxfmt) are configured once at the repo root
(`.oxlintrc.json`, `.oxfmtrc.json`) and run over the whole repo — individual
packages do not have their own lint config or scripts.

```bash
pnpm lint                      # Lint (oxlint) + check formatting (oxfmt)
pnpm lint:fix                  # Auto-fix lint issues and reformat
pnpm format                    # Reformat all files (oxfmt)
```

## Project Structure

```
packages/
├── migrate/              # CLI entry point
├── mg-context/           # Base classes (MigrateBase, MigrateContext)
├── mg-fs-utils/          # File system utilities
├── mg-assetscraper/      # Media asset downloading
├── mg-webscraper/        # Web scraping utilities
├── mg-json/              # Ghost JSON formatting
├── mg-html-lexical/      # HTML → Lexical conversion
├── mg-<source>-*/        # Source adapters (medium, wp, substack, etc.)
└── mg-<source>-members/  # Member import adapters
```

## ESM Import Requirements

**This is a pure ESM codebase.** All packages have `"type": "module"`.

### Critical Rules:
1. **Always include `.js` extensions** in relative imports, even for TypeScript:
   ```javascript
   // Correct
   import {foo} from './lib/utils.js';
   import Bar from '../Bar.js';

   // Wrong - will fail at runtime
   import {foo} from './lib/utils';
   import Bar from '../Bar';
   ```

2. **Use `import`, never `require()`**:
   ```javascript
   // Correct
   import errors from '@tryghost/errors';

   // Wrong
   const errors = require('@tryghost/errors');
   ```

3. **Export patterns**:
   ```javascript
   // Named exports for utilities
   export {toGhostJSON, hydrate};

   // Default export for main functionality
   export default ClassName;
   ```

## TypeScript Setup

TypeScript packages live in `src/` and compile to `build/`.

### Standard tsconfig.json:
```json
{
  "compilerOptions": {
    "target": "es2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "rootDir": "src",
    "outDir": "build",
    "strict": true,
    "declaration": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

### Package.json exports for TypeScript:
```json
{
  "type": "module",
  "types": "./build/index.d.ts",
  "exports": {
    ".": {
      "types": "./build/index.d.ts",
      "source": "./src/index.ts",
      "default": "./build/index.js"
    }
  },
  "files": ["build", "!build/test"],
  "publishConfig": {
    "exports": {
      ".": {
        "types": "./build/index.d.ts",
        "default": "./build/index.js"
      }
    }
  }
}
```

**Why this shape:**
- The `types` condition inside `exports` is required — when an `exports` map is present, TypeScript under `moduleResolution: NodeNext` resolves types through it and ignores the top-level `types` field. The top-level field is kept for older resolution modes and must point at `./build/index.d.ts` (the file `tsc` actually emits).
- The `source` condition lets workspace packages import each other's TypeScript directly during development, but `src/` is not published (`files: ["build"]`), so `publishConfig.exports` overrides the map at publish time to drop `source` — otherwise the published package would point at a file that doesn't exist.
- `!build/test` keeps the compiled tests out of the published tarball.

### Publishing working types

Every package is TypeScript and publishes its types. `tsc` never emits hand-written `.d.ts` files, so:
- `src/types.d.ts` is only for `declare module` shims of untyped **third-party** dependencies. Never shim a workspace package; import its real types.
- Any type that appears in a public signature lives in a real `.ts` module (usually `src/lib/types.ts`, wrapped in `/* c8 ignore start */` … `/* c8 ignore stop */`) and is exported from `src/index.ts` with `export type {...}`.
- Public signatures must not use types from a shimmed module; describe what you need with a local interface instead.
- `pnpm test:types` (part of `pnpm test`) type-checks every package's built `.d.ts` the way a consumer would, with `skipLibCheck: false`.

## Testing Patterns

### Framework
- **All packages** use Node's built-in test runner (`node:test`) with `node:assert/strict`
- **c8** for coverage (100% required)

### Test File Location
Tests live in `src/test/*.test.ts` and run from the compiled `build/test/`. Paths built from `import.meta.url` must allow for that, e.g. fixtures via `fileURLToPath(new URL('../../src/test/fixtures/', import.meta.url))`.

### Test File Naming
Always use `*.test.ts` (not `.spec`).

### Example Test:
```typescript
import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {MyClass} from '../lib/MyClass.js';

describe('MyClass', function () {
    it('creates instance', function () {
        const instance = new MyClass();
        assert.ok(instance);
    });
});
```

### Running Tests
```bash
# All packages
pnpm test

# Single package
cd packages/mg-<name> && pnpm test

# Coverage is automatic and requires 100%
```

### Fixtures
Place test fixtures in `src/test/fixtures/`.

## Creating New Packages

### For a new package:

1. **Create directory structure**:
   ```
   packages/mg-newsource/
   ├── package.json
   ├── tsconfig.json
   └── src/
       ├── index.ts
       ├── lib/
       │   └── mapper.ts
       └── test/
           └── mapper.test.ts
   ```

2. **package.json template**:
   ```json
   {
     "name": "@tryghost/mg-newsource",
     "version": "0.0.1",
     "type": "module",
     "types": "./build/index.d.ts",
     "exports": {
       ".": {
         "types": "./build/index.d.ts",
         "source": "./src/index.ts",
         "default": "./build/index.js"
       }
     },
     "files": ["build", "!build/test"],
     "publishConfig": {
       "access": "public",
       "exports": {
         ".": {
           "types": "./build/index.d.ts",
           "default": "./build/index.js"
         }
       }
     },
     "scripts": {
       "build": "tsc --build",
       "test": "c8 --src src --all --check-coverage --100 --exclude '**/test/**' --exclude '**/*.d.ts' node --test 'build/test/**/*.test.js'",
       "test:local": "pnpm build && pnpm test"
     },
     "devDependencies": {
       "@types/node": "catalog:",
       "c8": "catalog:",
       "typescript": "catalog:"
     },
     "dependencies": {
       "@tryghost/mg-context": "workspace:*",
       "@tryghost/mg-fs-utils": "workspace:*"
     }
   }
   ```

3. **Key dependencies to consider**:
   - `@tryghost/mg-context` - Base classes with schema validation
   - `@tryghost/mg-fs-utils` - File operations, CSV parsing, ZIP handling
   - `@tryghost/mg-utils` - XML parsing and HTML/DOM manipulation (see below)
   - `@tryghost/mg-assetscraper` - Download media assets
   - `@tryghost/mg-webscraper` - Web scraping

Copy `tsconfig.json` from an existing package such as `mg-tinynews` or `mg-fs-utils`.

## HTML & XML Parsing

**Use `@tryghost/mg-utils` for all HTML and XML parsing. Do not use `cheerio` or `jsdom`.**

Powered by [linkedom](https://github.com/WebReflection/linkedom) — lightweight and memory-efficient. See the [`mg-utils` README](packages/mg-utils/README.md) for full API documentation.

```javascript
import {xmlUtils, domUtils} from '@tryghost/mg-utils';

// XML: parse to plain JS object
const parsed = await xmlUtils.parseXml(xmlString);
const channel = parsed.rss.channel;
const items = [].concat(channel.item || []); // normalize single/array

// HTML: use processFragment for automatic cleanup
const output = domUtils.processFragment(html, (frag) => {
    frag.$('.unwanted').forEach(el => el.remove());
    return frag.html();
});

// Async version when the callback needs to await
const output = await domUtils.processFragmentAsync(html, async (frag) => {
    // ... async operations ...
    return frag.html();
});
```

## Error Handling

Use `@tryghost/errors` for structured errors:

```javascript
import errors from '@tryghost/errors';

throw new errors.InternalServerError({
    message: 'Description of what went wrong',
    context: additionalData
});
```

## Code Style

- **Do not use lodash.** Use native JS instead: `Array.find`, `Array.includes`, `Object.entries`, `Array.isArray`, `for...of`, etc. Lodash is being actively removed from this codebase.
- Linting with `oxlint` and formatting with `oxfmt`, configured at the repo root and run over the whole repo
- No console.log in production (use `// eslint-disable-next-line no-console` if needed)
- Use async/await, not promise chains
- TypeScript: use private fields (`#fieldName`) for encapsulation
- Prefer literal characters over unicode escapes in code and tests. Use `"` not `\u201c`, `'` not `\u2018`, `—` not `\u2014`, etc.
