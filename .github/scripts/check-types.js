import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

/**
 * The built entry point of every package that publishes types: `packages/<name>/<main>` for each package whose
 * package.json has a `types` field. Throws when a package declares types that have not been built.
 */
export function typedEntryPoints(cwd = process.cwd()) {
    const packagesDir = join(cwd, 'packages');
    const entries = [];
    for (const name of readdirSync(packagesDir).sort()) {
        const manifestPath = join(packagesDir, name, 'package.json');
        if (!existsSync(manifestPath)) {
            continue;
        }
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        if (!manifest.types) {
            continue;
        }
        const types = resolve(packagesDir, name, manifest.types);
        if (!existsSync(types)) {
            throw new Error(`${manifest.name} declares types at ${manifest.types}, which is not built`);
        }
        entries.push({name: manifest.name, entry: resolve(packagesDir, name, manifest.main ?? 'build/index.js')});
    }
    return entries;
}

/**
 * Type-check every package's published declarations the way a consumer would: a project outside the workspace
 * imports each built entry point and runs `tsc` with `skipLibCheck: false`, so a .d.ts that references a global type
 * or an untyped module fails here instead of in a user's build.
 */
export function checkPublishedTypes(cwd = process.cwd()) {
    const entries = typedEntryPoints(cwd);
    const dir = mkdtempSync(join(tmpdir(), 'migrate-check-types-'));
    try {
        writeFileSync(join(dir, 'index.ts'), entries.map(({entry}) => `import ${JSON.stringify(entry)};\n`).join(''));
        writeFileSync(
            join(dir, 'tsconfig.json'),
            JSON.stringify({
                compilerOptions: {
                    target: 'es2022',
                    module: 'NodeNext',
                    moduleResolution: 'NodeNext',
                    strict: true,
                    noEmit: true,
                    skipLibCheck: false,
                    types: ['node'],
                    typeRoots: [join(cwd, 'node_modules', '@types')]
                },
                files: ['index.ts']
            })
        );
        execFileSync(join(cwd, 'node_modules', '.bin', 'tsc'), ['-p', join(dir, 'tsconfig.json')], {
            cwd,
            stdio: 'inherit'
        });
        return entries;
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const entries = checkPublishedTypes();
        process.stdout.write(`Published types of ${entries.length} packages type-check.\n`);
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    }
}
