# T11 — Logo, tagline, and badges at the head of both READMEs

Status: draft (2026-12-02), waiting for acceptance

## Goal

The repository README and the package README of `@warded/core` (the one npm
shows) open with the same head: the Warded lockup, the tagline, and three
badges, followed by the existing status warning. The License section of both
says that the Warded name and logo are trademarks not covered by the license.

## Behaviour

- Both READMEs start with the same head, which replaces the former title line
  and the bold tagline:
  1. The lockup, centered, as SVG in a light and a dark variant (a `picture`
     element; the dark one for `prefers-color-scheme: dark`), 56 px high, alt
     text "Warded". The image URLs are absolute raw URLs on `main`
     (`https://raw.githubusercontent.com/wardedauth/warded/main/.github/assets/warded-lockup-{light,dark}.svg`),
     because npm does not resolve relative image paths.
  2. The tagline as text, centered: "Secure, stable authentication for
     TypeScript", without a full stop.
  3. Three badges, centered, in the default style: the npm version of
     `@warded/core`, the status of `.github/workflows/ci.yml` on `main`, and
     the license. Each links to its source (npm page, workflow runs on `main`,
     `LICENSE`) with an absolute URL. There is no badge for the scheduled
     published-versions check: a red badge would make a possible incident public
     before it is handled.
- The existing warning box follows the head unchanged and still comes before
  any install instructions. Every status wording stays where it is.
- The License section of both READMEs adds: "The Warded name and logo are
  trademarks and are not covered by the license." (Apache-2.0 section 6
  already excludes trademarks; this makes it explicit.)
- `.github/assets/warded-lockup-light.svg` (fill `#0B0C10`) and
  `.github/assets/warded-lockup-dark.svg` (fill `#EEF1F7`) are the brand's
  lockup files, byte-identical: no edits, no CSS, no recolouring.

## Acceptance criteria

- AC-1: Both READMEs start with the same head in the order lockup, tagline,
  badges, with the exact image URLs, alt text, height, and tagline above, and
  only absolute URLs.
- AC-2: The two lockup files exist under `.github/assets/` with pinned SHA-256
  digests, each with its single fill colour, and contain no script, style,
  link, embedded image, or event handler.
- AC-3: The existing warning box of each README directly follows the head,
  unchanged, before the first section heading.
- AC-4: The License section of each README contains the trademark sentence.
- AC-5: The packed `@warded/core` tarball contains `README.md` with the head.

## Permissions

None change.

## Data

None. The badges and the raw image URLs are loaded by the reader's browser from
shields.io, GitHub, and raw.githubusercontent.com; the repository sends nothing.

## Edge cases

- The raw image URLs resolve only after the merge to `main`; before that the
  image shows its alt text.
- A renderer that ignores `picture` or `source` shows the light variant.
- A renderer that strips `align` shows the head left-aligned; the content stays
  the same.

## Error handling

None at runtime. The test fails when the head, the warning box order, the
trademark sentence, or an asset digest changes.

## Out of scope

Organisation avatar, repository social preview, any banner image, other brand
files, and changes to the wording of the warning boxes.

## AC → test

| AC | Test |
|---|---|
| AC-1 | `scripts/test/readme-head.test.ts` "opens both READMEs with the same head" |
| AC-2 | `scripts/test/readme-head.test.ts` "ships the lockup files unchanged" |
| AC-3 | `scripts/test/readme-head.test.ts` "keeps the warning box right after the head" |
| AC-4 | `scripts/test/readme-head.test.ts` "states the trademark sentence in the License section" |
| AC-5 | `pnpm pack` of `packages/warded` (verify gate "pack" and a manual check of the tarball's README) |
