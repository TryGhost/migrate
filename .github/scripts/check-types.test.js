import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';
import {typedEntryPoints} from './check-types.js';

function workspace(t, packages) {
    const cwd = mkdtempSync(join(tmpdir(), 'migrate-check-types-test-'));
    t.after(() => rmSync(cwd, {recursive: true, force: true}));
    for (const [dir, {manifest, files = []}] of Object.entries(packages)) {
        mkdirSync(join(cwd, 'packages', dir, 'build'), {recursive: true});
        if (manifest) {
            writeFileSync(join(cwd, 'packages', dir, 'package.json'), JSON.stringify(manifest));
        }
        for (const file of files) {
            writeFileSync(join(cwd, 'packages', dir, file), '');
        }
    }
    return cwd;
}

describe('typedEntryPoints', function () {
    it('lists the built entry point of each package that publishes types', function (t) {
        const cwd = workspace(t, {
            typed: {
                manifest: {name: '@tryghost/typed', main: 'build/index.js', types: './build/index.d.ts'},
                files: ['build/index.d.ts']
            },
            untyped: {manifest: {name: '@tryghost/untyped', main: 'index.js'}},
            leftover: {}
        });

        assert.deepEqual(typedEntryPoints(cwd), [
            {name: '@tryghost/typed', entry: join(cwd, 'packages', 'typed', 'build', 'index.js')}
        ]);
    });

    it('defaults the entry point to build/index.js', function (t) {
        const cwd = workspace(t, {
            typed: {manifest: {name: '@tryghost/typed', types: './build/index.d.ts'}, files: ['build/index.d.ts']}
        });

        assert.equal(typedEntryPoints(cwd)[0].entry, join(cwd, 'packages', 'typed', 'build', 'index.js'));
    });

    it('throws when declared types have not been built', function (t) {
        const cwd = workspace(t, {typed: {manifest: {name: '@tryghost/typed', types: './build/index.d.ts'}}});

        assert.throws(() => typedEntryPoints(cwd), /@tryghost\/typed declares types at \.\/build\/index\.d\.ts/);
    });
});
