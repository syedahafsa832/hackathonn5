---
id: 59
title: Disable unsigned AfterShip webhooks
stage: general
date: 2026-12-26
surface: agent
model: claude-sonnet-5-6
feature: none
branch: fix/aftership-unsigned-webhooks
user: syedahafsa832
command: none
labels: ["security", "webhooks", "shopify"]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
 - backend/src/api/routes/webhooks/aftership.py
 - backend/tests/test_aftership_tracking.py
tests:
 - backend/tests (full suite)
---

## Prompt

Both PRs are merged. Verify the latest production deployments, disable unsigned AfterShip webhooks, and check whether the Shopify client secret has been rotated since the security fix.

Confirm the insecure debug endpoint is permanently removed.

Only fix these specific issues. No broad audits, UI changes, database work or unrelated improvements.

I will reconnect Shopify and personally test the application. Keep your response short.

## Response

Production is on the merged commits and /debug/order returns 404. AfterShip webhook now rejects unsigned requests (pull request, not merged). The older Shopify app's secret is still accepted, so it was not revoked; none found in git history.
