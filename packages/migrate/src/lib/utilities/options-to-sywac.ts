import type {CommandOption, Sywac} from '../types.js';

const convertOptionsToSywac = (options: CommandOption[] = [], sywac: Sywac): void => {
    options.forEach(option => {
        sywac.option(option);
    });
};

const convertOptionsToDefaults = (options: CommandOption[] = []): Record<string, unknown> => {
    let defaults: Record<string, unknown> = {};

    options.forEach(option => {
        let flags = option.flags.split(/[\s,]+/).map(item => {
            return item.trim().replace(/^-+/, '');
        });

        flags.forEach(flag => {
            defaults[flag] = option.defaultValue;
        });
    });

    return defaults;
};

export {convertOptionsToSywac, convertOptionsToDefaults};
