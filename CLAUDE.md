# Working on this repository

## Implementation goes through subagents

For any implementation work (code, tests, CSS, migrations), delegate to subagents
instead of writing it all in the main conversation. Pick the model and effort to
fit each piece:

- **Haiku, low effort:** mechanical edits, renames, copy changes, small test fixes.
- **Sonnet, medium effort:** a feature in one package (`pwa/`, `backend/` or
  `android/`) with clear acceptance criteria.
- **Opus, high effort:** changes that span packages, schema or API design,
  auth and privacy-sensitive code, tricky bugs.

Independent pieces (for example backend and PWA halves of one feature) can run in
parallel. The main conversation plans the work, reviews each result, runs the
checks (`tsc`, `eslint`, `vitest`) and handles git.
