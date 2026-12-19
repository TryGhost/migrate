import fsUtils from '@tryghost/mg-fs-utils';
import type {CuratedMembersContext, CuratedMemberRow} from './types.js';

const parseCSV = fsUtils.csv.parseCSV;

export default async (ctx: CuratedMembersContext): Promise<CuratedMemberRow[]> => {
    const {options} = ctx;

    // grab the main file "signups"
    let parsed = await parseCSV<CuratedMemberRow>(options.pathToFile);

    return parsed;
};
