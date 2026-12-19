import fsUtils from '@tryghost/mg-fs-utils';
import type {TinynewsMemberRow, TinynewsMembersContext} from './types.js';

const parseCSV = fsUtils.csv.parseCSV;

export default async (ctx: TinynewsMembersContext): Promise<TinynewsMemberRow[]> => {
    const {options} = ctx;

    let parsed = await parseCSV<TinynewsMemberRow>(options.pathToFile);

    return parsed;
};
