import {join} from 'node:path';
import type {Readable} from 'node:stream';
import {parse, type Options as CsvParseOptions} from 'csv-parse';
import {parse as parseSync} from 'csv-parse/sync';
import {createReadStream} from 'node:fs';
import {pipeline} from 'node:stream';
import {outputFile, ensureDirSync} from 'fs-extra/esm';
import errors from '@tryghost/errors';

export type {CsvParseOptions};

/** A parsed CSV row: with `columns: true`, an object keyed by the header row. */
export type CsvRow = Record<string, any>;

/**
 * Parse a CSV file and make available as JSON
 * @param filePath - name of file to read
 * @param options - optional options to pass to `csv-parse`
 */
const parseCSV = <T = CsvRow>(
    filePath: string,
    options: CsvParseOptions = {columns: true, skip_empty_lines: true, trim: true}
): Promise<T[]> => {
    const parser = parse(options);
    const data: T[] = [];
    return new Promise((resolve, reject) => {
        const fileStream = createReadStream(filePath);
        fileStream.on('error', error => {
            return reject(error);
        });
        fileStream
            .pipe(parser)
            .on('data', async row => {
                data.push(row);
            })
            .on('end', () => {
                return resolve(data);
            })
            .on('error', error => {
                return reject(error);
            });
    });
};

/**
 * Parse a CSV string and make available as JSON
 * @param csvString - CSV as a string
 * @param options - optional options to pass to `csv-parse`
 */
const parseString = <T = CsvRow>(
    csvString: string,
    options: CsvParseOptions = {columns: true, skip_empty_lines: true, trim: true}
): T[] => {
    const data = parseSync(csvString, options) as T[];

    return data;
};

/**
 * Parse a CSV file or readable stream one row at a time
 * @param input - path to a CSV file, or a readable stream of CSV data
 * @param options - optional options to pass to `csv-parse`
 */
async function* streamRows<T = CsvRow>(
    input: string | Readable,
    options: CsvParseOptions = {columns: true, skip_empty_lines: true, trim: true}
): AsyncGenerator<T> {
    const source = typeof input === 'string' ? createReadStream(input) : input;
    // pipeline() destroys both streams when either fails or the caller stops early; errors surface while iterating.
    const parser = pipeline(source, parse(options), () => {});
    for await (const row of parser) {
        yield row;
    }
}

/**
 * Convert a JSON file into a CSV format
 * @param data - the data to format
 * @param fields - the fields to pick and use as column header
 */
const jsonToCSV = (
    data: Record<string, any>[] | null | undefined,
    fields: string[] = data && data[0] && typeof data[0] === 'object' ? Object.keys(data[0]) : []
): string => {
    if (!data || !Array.isArray(data) || data.length === 0) {
        return fields.length > 0 ? `${fields.join(',')}\r\n` : '';
    }
    let csv = `${fields.join(',')}\r\n`;
    let entry;
    let field;
    let j;
    let i;

    for (j = 0; j < data.length; j = j + 1) {
        entry = data[j];

        for (i = 0; i < fields.length; i = i + 1) {
            field = fields[i];

            let fieldToAdd;

            if (entry[field] !== null && entry[field] !== undefined) {
                const value = entry[field] instanceof Date ? entry[field].toISOString() : entry[field].toString();
                // RFC 4180: quote a field holding a delimiter, a quote or a line break, and double its quotes
                fieldToAdd = /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
            } else {
                fieldToAdd = '';
            }

            csv += fieldToAdd;
            if (i !== fields.length - 1) {
                csv += ',';
            }
        }
        csv += '\r\n';
    }

    return csv;
};

const writeCSV = async (data: string, filePath: string, fileName?: string): Promise<string> => {
    // Ensure the directory we want to wite to exists
    ensureDirSync(filePath);

    const outputPath = join(filePath, fileName || `${Date.now()}.csv`);

    try {
        await outputFile(outputPath, data);
    } catch (error) {
        throw new errors.InternalServerError({message: 'Could not create CSV file', error});
    }

    return outputPath;
};

/**
 * Check if a CSV has the required keys
 * @param data.filePath Path to CSV file
 * @param data.required Array of keys the CSV must include
 * @param data.blocked Array of keys the CSV must not include
 */
const hasKeys = async ({
    filePath,
    required = [],
    blocked = []
}: {
    filePath: string;
    required?: string[];
    blocked?: string[];
}): Promise<boolean> => {
    const parsed = await parseCSV(filePath);
    const firstRow = parsed[0];
    const colKeys = Object.keys(firstRow);

    const hasRequiredKeys = required.every(v => colKeys.includes(v));
    const hasBlockedKeys = colKeys.some(r => blocked.includes(r));

    return hasRequiredKeys && !hasBlockedKeys;
};

export default {
    parseCSV,
    parseString,
    streamRows,
    jsonToCSV,
    writeCSV,
    hasKeys
};
