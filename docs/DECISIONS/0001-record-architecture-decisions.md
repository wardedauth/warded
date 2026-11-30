# 0001 — Record architecture decisions
Date: 2026-11-30 · Status: accepted

## Context

Warded promises stability. Stability needs decisions that are written down, so that later
changes can be judged against the original reasoning, in public.

## Decision

Significant decisions are recorded as Architecture Decision Records (ADRs) in
`docs/DECISIONS/`, numbered `NNNN-<title>.md`, with an index in `docs/DECISIONS/README.md`.
An ADR has the sections Context, Decision, and Consequences; one that weighs alternatives
adds Problem, Options, and Recommendation before the Decision.

A new ADR starts as `proposed` in a pull request (the RFC process in `GOVERNANCE.md`) and
becomes `accepted` when it is merged. An accepted ADR is never rewritten in substance; a
new ADR supersedes it, and the old one is marked `superseded by NNNN`.

## Consequences

Reviewers can ask of any design-relevant pull request which ADR it follows or changes.
