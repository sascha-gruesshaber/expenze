# Baseline

Date: 2026-04-26

Commands run:

## npm install

Result:
- Completed successfully.
- postinstall created .env from .env.template.
- npm reported 19 vulnerabilities: 6 moderate, 13 high.
- We did not run npm audit fix automatically.

## npm run check

Result:
- Failed because the project has no "check" script.

## npm run build

Result:
- Completed successfully.
- Vite built the production frontend.
- Warning: some chunks are larger than 500 kB after minification.

Notes:
- .env must remain ignored by Git.
- Vulnerabilities should be reviewed deliberately later, not fixed blindly.
