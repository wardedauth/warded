# T9 — Read the release workflow with a YAML parser in its invariant test

Status: accepted (2026-12-01, scope of issue #13)

## Goal

The invariant test of `.github/workflows/release.yml` reads the file with a YAML
parser and compares structure, so that every spelling YAML allows for a key is
checked the same way as the plain one.

## Behaviour

- `scripts/test/release-workflow.test.ts` parses the workflow with the `yaml`
  package (root devDependency, not shipped in any published package) and checks
  every invariant it checked before on the parsed document: trigger, shell,
  permissions, cache, secrets, the tag source, pinned actions, job order and
  conditions, the steps up to each tag check and the whole publish job as
  reviewed, the tag and tarball checks, and the publish rules.
- The reviewed parts are written as YAML in the test and compared as parsed
  structures, so comments and layout do not matter and spelling does not either.
- Merge keys are resolved before the comparison, so a key brought in through
  `<<: *anchor` counts like a key written in place.
- On top of that, the workflow uses plain YAML only: every key is a plain
  scalar, and no node carries a tag, an anchor, or an alias. Another parser
  (the one that runs the workflow) cannot then read the file differently.
- A document that does not parse cleanly (an error, a duplicate key, more than
  one document) fails the test.

## Acceptance criteria

- AC-1: The test reads the workflow with a YAML parser; the committed workflow
  keeps every invariant, and every earlier mutation is still caught.
- AC-2: A key after a tag check written explicitly (`? key`), with a tag
  (`!!str key`), as an alias (`*anchor`), or through a merge key
  (`<<: *anchor`) is caught by the same invariant as the plain key, and by the
  plain-YAML rule.
- AC-3: A tarball check that can no longer fail the job is caught by its own
  fail-closed check.
- AC-4: A workflow with a duplicate key or a parse error fails the test.

## Permissions

None change.

## Data

None.

## Edge cases

- Block scalars of run steps: a literal block or a plain scalar on one line;
  folded, quoted, or multi-line plain run values are refused as before.
- Key order inside a mapping does not matter for the comparison.

## Error handling

Any parse error or warning is a violation; the test never skips a check.

## Out of scope

Changes to `release.yml` or the release scripts.

## AC → test

| AC | Test |
|---|---|
| AC-1 | `scripts/test/release-workflow.test.ts` "keeps every invariant of the release path" and the earlier mutation tests |
| AC-2 | `scripts/test/release-workflow.test.ts` "catches a key in any YAML spelling after a tag check" |
| AC-3 | `scripts/test/release-workflow.test.ts` "refuses a tarball check that cannot fail the job" |
| AC-4 | `scripts/test/release-workflow.test.ts` "refuses a workflow that does not parse cleanly" |
