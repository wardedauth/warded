# 0005 — Lint with oxlint
Date: 2026-11-30 · Status: accepted

## Context

Warded uses TypeScript 7, the native compiler. CI and the local checks need a linter that
catches correctness bugs and suspicious code in TypeScript and in the tests.

## Problem

ESLint with typescript-eslint is the usual choice, but typescript-eslint 8.74 (the
current release) supports TypeScript only below 6.1. Running it would mean a second,
older TypeScript next to the compiler that builds the package.

## Options

- **ESLint, typescript-eslint, and TypeScript 6.0 for linting only.** The largest rule
  set, type-aware rules, and plugins such as eslint-plugin-security. Two TypeScript
  versions in one repository, which can disagree about types, and the linter lags behind
  the compiler.
- **oxlint.** A native linter with its own TypeScript parser, the ESLint core rules and
  the typescript, unicorn, import, and vitest rule sets; no TypeScript version
  constraint; fast. Fewer rules, no general plugin ecosystem, and type-aware rules only
  through a separate add-on.
- **Biome.** Linter and formatter in one native tool. Its rule set overlaps less with
  ESLint's, and it would also decide the formatting question now.

## Recommendation

oxlint, with the categories `correctness` and `suspicious` as errors and warnings denied.
It runs against the same TypeScript the package is built with, and it adds one
development dependency.

## Decision

Accepted by the maintainers: oxlint (`.oxlintrc.json`), run as `pnpm lint` in CI and in
the local checks.

## Consequences

- Security-specific lint rules are not covered by a plugin; the security checklist and
  its attack tests carry that part.
- Revisit when typescript-eslint supports TypeScript 7, or when type-aware rules become
  necessary.
