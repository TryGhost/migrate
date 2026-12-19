import errors from '@tryghost/errors';
import fsZip, {type ZipReadEntry} from './zip.js';

const readZipEntries = async (zipPath: string | null = null): Promise<string[]> => {
    if (!zipPath) {
        throw new errors.InternalServerError({message: `No zip path provided ${zipPath}`});
    }

    const zipEntries: Record<string, ZipReadEntry> = {};

    fsZip.read(zipPath, (entryName, zipEntry) => {
        zipEntries[entryName] = zipEntry;
    });

    const files: string[] = [];

    for (const entry of Object.entries(zipEntries)) {
        if (entry && !entry[1].isDirectory) {
            files.push(entry[0]);
        }
    }

    return files;
};

export {readZipEntries};
