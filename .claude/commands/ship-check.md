Run pnpm typecheck, pnpm test, pnpm lint. Then review everything not yet pushed (git diff origin/main) for:
(1) types redefined outside packages/schema, (2) new dependencies,
(3) any code path that could hit a non-test Stripe key, (4) guardian code
without tests. Report findings as a checklist. Fix nothing yet.