# Migrate Mailchimp Members `csv` Export

Converts a Mailchimp members `csv` export and generates a `csv` file you can import into a Ghost installation.


## Install

To install the CLI, which is required for the Usage commands below:

```sh
npm install --global @tryghost/migrate
```

To use this package in your own project:

`npm install @tryghost/mg-mailchimp-members --save`

or

`pnpm add @tryghost/mg-mailchimp-members`


## Usage

To run basic Mailchimp member migration, the required command is this:

```sh
migrate mailchimp-members --pathToCsv /path/to/members.csv
```

A more complex command for a Mailchimp member migration looks like this:

```sh
migrate mailchimp-members --pathToCsv /path/to/members.csv, /path/to/another-members.csv --addLabel 'Migrated' --includeUnsubscribed false --verbose true
```

It's possible to pass more options, in order to achieve a better migration file for Ghost:

- **`--pathToZip`** (required)
    - Path to members ZIP file
    - string - default: `null`
- **`--pathToCsv`** (required)
    - Path to members CSV file
    - array - default: `null`
- **`--addLabel`**
    - Label to add to all members
    - string - default: `null`
- **`--segments`**
    - Comma-separated list of column names to read segments/groups from, e.g. `--segments 'Interests, Lorem Ipsum, Dolor Simet'`
    - If a member has a value in one of these columns, it's added as a label. Comma-separated values become one label each (escaped commas, `\,`, don't split the label, but the comma is dropped as Ghost splits labels on every comma when importing). If the value is only `yes`, `true`, `1` or `x`, the column name is used as the label. Empty, `no`, `false` and `0` values are ignored
    - array - default: `null`
- **`--includeUnsubscribed`** 
    - Include unsubscribed members in the migration, but set to not receive emails
    - bool - default: `false`
- **`--cache`** 
    - Persist local cache after migration is complete (Only if `--zip` is `true`)
    - bool - default: `true`
- **`-V` `--verbose`** 
    - Show verbose output
    - bool - default: `false`
- **`--zip`** 
    - Create a zip file
    - bool - default: `false`   


## Develop

This is a mono repository, managed with [Nx](https://nx.dev/) and pnpm workspaces.

Follow the instructions for the top-level repo.
1. `git clone` this repo & `cd` into it as usual
2. Run `pnpm install` to install top-level dependencies.


### Run

To run a local development copy, `cd` into this directory, and use `pnpm dev` instead of `migrate` like so:

```sh
pnpm dev mailchimp-members <commands>
```


## Test

- `pnpm test` runs the package tests
- Linting and formatting are run from the repo root (`pnpm lint`, `pnpm format`)
- `pnpm test:local` build and run tests (for single-package development)


# Copyright & License

Copyright (c) 2013-2026 Ghost Foundation - Released under the [MIT license](LICENSE).
