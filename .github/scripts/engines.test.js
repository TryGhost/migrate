import assert from 'node:assert/strict';
import {readFileSync, readdirSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {describe, it} from 'node:test';

const repoRoot = join(import.meta.dirname, '..', '..');
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

const rootEngines = readJson(join(repoRoot, 'package.json')).engines;

const publishedPackages = readdirSync(join(repoRoot, 'packages'))
    .map(dir => join(repoRoot, 'packages', dir, 'package.json'))
    .filter(file => existsSync(file))
    .map(file => readJson(file))
    .filter(pkg => !pkg.private);

describe('engines', function () {
    it('root package.json declares a Node version', function () {
        assert.ok(rootEngines?.node);
    });

    it('finds published packages', function () {
        assert.ok(publishedPackages.length > 0);
    });

    for (const pkg of publishedPackages) {
        it(`${pkg.name} matches the root engines field`, function () {
            assert.deepEqual(pkg.engines, rootEngines);
        });
    }
});
