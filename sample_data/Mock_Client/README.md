# Mock Client – Sample Data

Place the three required Excel files here before running a local or dev test:

| File name      | Required sheets              | Purpose                                 |
|----------------|------------------------------|-----------------------------------------|
| `AGR_1251.xlsx`| Sheet1 (raw SAP AGR_1251 export) | Role assignment data                |
| `AGR_USERS.xlsx`| Sheet1 (raw SAP AGR_USERS export) | User–role mapping                  |
| `USR02.xlsx`   | Sheet1 (raw SAP USR02 export)    | User master / lock state             |

> **Note:** These files are excluded from version control via `.gitignore`.
> They contain client-specific data and must never be committed.

## Generating stub files for CI

Use any local tooling to generate blank workbook stubs with these exact names:

- AGR_1251.xlsx
- AGR_USERS.xlsx
- USR02.xlsx

The repository currently does not include a generator script for these files.
