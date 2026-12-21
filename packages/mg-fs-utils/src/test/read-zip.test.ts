import assert from 'node:assert/strict';
import {describe, it, before, after} from 'node:test';
import {readZipEntries} from '../lib/read-zip.js';
import {execFileSync} from 'node:child_process';
import {readdirSync, unlink} from 'node:fs';
import {URL, fileURLToPath} from 'node:url';
import {join} from 'node:path';
const __dirname = fileURLToPath(new URL('../../src/test/', import.meta.url));
const inputPath = join(__dirname, '/fixtures/read-zip/');
const inputZipPath = join(__dirname, '/fixtures/posts.zip');
const doubleInputZipPath = join(__dirname, '/fixtures/posts-double.zip');

describe('Read Zip', function () {
    before(function () {
        // Pass arguments directly, with no shell; the listing stands in for the shell's `*`
        const entries = readdirSync(inputPath).filter(name => !name.startsWith('.'));

        execFileSync('zip', ['-r', inputZipPath, ...entries], {
            cwd: inputPath
        });

        execFileSync('zip', [doubleInputZipPath, inputZipPath], {
            cwd: inputPath
        });
    });

    after(function () {
        unlink(inputZipPath, err => {
            if (err) {
                throw err;
            }
        });

        unlink(doubleInputZipPath, err => {
            if (err) {
                throw err;
            }
        });
    });

    it('Can read files in zip without extracting it', async function () {
        let zipEntries = await readZipEntries(inputZipPath);

        assert.ok(Array.isArray(zipEntries));
        assert.equal(zipEntries.length, 5);
        for (const member of [
            'posts/123402.podcast.html',
            'posts/123404.draft-text.html',
            'posts/123403.thread.html',
            'posts/123401.plain-text.html',
            'posts.csv'
        ]) {
            assert.ok(zipEntries.includes(member));
        }
    });

    it('Throws when no zip path is provided', async function () {
        await assert.rejects(readZipEntries(), (err: any) => {
            assert.ok(err.message.includes('No zip path provided'));
            return true;
        });
    });

    it('Can read nested zips', async function () {
        let zipEntries = await readZipEntries(doubleInputZipPath);

        assert.ok(Array.isArray(zipEntries));
        assert.equal(zipEntries.length, 5);
        for (const member of [
            'posts/123402.podcast.html',
            'posts/123404.draft-text.html',
            'posts/123403.thread.html',
            'posts/123401.plain-text.html',
            'posts.csv'
        ]) {
            assert.ok(zipEntries.includes(member));
        }
    });
});
