import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

// Other projects import commands and sources by these paths, which predate the build/ folder.
describe('Package exports', function () {
    it('loads a command by its public path', async function () {
        const command = (await import('@tryghost/migrate/commands/substack.js')).default;
        const built = (await import('../commands/substack.js')).default;

        assert.equal(command, built);
        assert.equal(command.id, 'substack');
    });

    it('loads a source by its public path', async function () {
        const source = (await import('@tryghost/migrate/sources/substack.js')).default;
        const built = (await import('../sources/substack.js')).default;

        assert.equal(source, built);
        assert.equal(typeof source.getTaskRunner, 'function');
    });
});
