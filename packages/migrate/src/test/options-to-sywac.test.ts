import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {convertOptionsToDefaults, convertOptionsToSywac} from '../lib/utilities/options-to-sywac.js';
import type {CommandOption, Sywac} from '../lib/types.js';

describe('Options to Sywac', function () {
    it('Convert options to defaults', function () {
        let options: CommandOption[] = [
            {
                type: 'string',
                flags: '--url',
                defaultValue: null,
                desc: 'URL to live site',
                required: true
            },
            {
                type: 'boolean',
                flags: '-Z, --zip',
                defaultValue: true,
                desc: 'Create a zip file (set to false to skip)'
            },
            {
                type: 'array',
                flags: '--scrape',
                choices: ['all', 'img', 'web', 'media', 'files', 'none'],
                defaultValue: ['all'],
                desc: 'Configure scraping tasks'
            }
        ];

        let defaults = convertOptionsToDefaults(options);

        assert.ok('url' in defaults);
        assert.ok('Z' in defaults);
        assert.ok('zip' in defaults);
        assert.ok('scrape' in defaults);
        assert.equal(defaults.url, null);
        assert.equal(defaults.Z, true);
        assert.equal(defaults.zip, true);
        assert.deepEqual(defaults.scrape, ['all']);
    });

    it('Converts no options to no defaults', function () {
        assert.deepEqual(convertOptionsToDefaults(), {});
    });

    it('Registers each option with sywac', function () {
        const registered: CommandOption[] = [];
        const sywac: Sywac = {
            option(option) {
                registered.push(option);
                return sywac;
            }
        };
        const options: CommandOption[] = [
            {type: 'string', flags: '--url'},
            {type: 'boolean', flags: '--zip', defaultValue: true}
        ];

        convertOptionsToSywac(options, sywac);
        assert.deepEqual(registered, options);

        convertOptionsToSywac(undefined, sywac);
        assert.equal(registered.length, 2);
    });
});
