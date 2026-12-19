import assert from 'node:assert/strict';
import {describe, it, after} from 'node:test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import fsUtils from '../index.js';
import FileCache from '../lib/FileCache.js';
import {listInputFiles} from '../lib/input.js';

describe('Package exports', function () {
    it('Exposes every utility on the default export', function () {
        assert.equal(fsUtils.FileCache, FileCache);
        assert.equal(fsUtils.listInputFiles, listInputFiles);
        for (const key of ['zip', 'ghostJSON', 'csv', 'json', 'readZipEntries', 'utils'] as const) {
            assert.ok(fsUtils[key], `missing ${key}`);
        }
    });
});

describe('ghostJSON.read', function () {
    let directory: string;

    after(async function () {
        await rm(directory, {recursive: true, force: true});
    });

    it('Reads a Ghost JSON file', async function () {
        directory = await mkdtemp(join(tmpdir(), 'mg-fs-utils-ghost-json-'));
        const file = join(directory, 'ghost.json');
        const data = {db: [{meta: {version: '6.0.0'}, data: {posts: []}}]};
        await writeFile(file, JSON.stringify(data));

        assert.deepEqual(await fsUtils.ghostJSON.read(file), data);
    });
});
