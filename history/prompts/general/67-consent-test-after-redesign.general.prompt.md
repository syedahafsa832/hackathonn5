---
id: 67
title: Consent test after redesign
stage: general
date: 2027-01-02
surface: agent
model: claude-opus-5-6
feature: none
branch: redesign/dashboard-experience
user: syedahafsa832
command: none
labels: ["ci", "consent", "pull-request"]
links:
  spec: null
  ticket: null
  adr: null
  pr: https://github.com/syedahafsa832/hackathonn5/pull/58
files:
 - dashboard/src/components/EmailForwardingSetup.jsx
 - backend/tests/test_email_ai_processing_consent_migration.py
tests:
 - backend tests that read dashboard files (93 passed, 1 skipped)
 - dashboard production build and escalationTriage unit test (passed)
---

## Prompt

Open the PR

Turn on Auto-fix

push all

## Response snapshot

Opened PR 58. The app refused Auto-fix because the active gh account is not the PR author.
The targeted-backend-tests check failed: it expected two copies of the consent request in
EmailForwardingSetup.jsx, and the redesign has one. Restored the constant's original name and
updated the test to expect one request, sent only after the box is ticked, before sending is
connected and forwarding is turned on.

## Outcome

- Impact: consent wording, version and server enforcement are unchanged.
- Next: watch the pull request checks.
