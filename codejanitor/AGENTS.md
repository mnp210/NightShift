# CodeJanitor Agent Instructions

- Read the repository structure and `README.md` before making changes.
- Keep edits minimal, focused on a single issue, and covered by focused unit tests.
- Never commit `.env` files, API tokens, passwords, or secrets.
- Never modify authentication, authorization, cryptography, secrets handling, CI credentials, or database migrations unattended.
- Never weaken SonarQube quality gates or fabricate logs/test results.
- Never auto-merge pull requests; leave final review and merging to a human.
- Run `npm run typecheck`, `npm run build`, and `npm test` after every change.
