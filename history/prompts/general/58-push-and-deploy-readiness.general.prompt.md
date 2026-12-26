---
id: 58
title: Push Shopify fixes and check deploy readiness
stage: general
date: 2026-12-26
surface: agent
model: claude-sonnet-5-6
feature: none
branch: feat/holiday-launch
user: syedahafsa832
command: none
labels: ["shopify", "deploy", "ci"]
links:
  spec: null
  ticket: null
  adr: null
  pr: https://github.com/syedahafsa832/hackathonn5/pull/51
files:
 - .gitignore
 - backend/src/lib/shop_domain.py
tests:
 - CI targeted suite on a clean copy (195 passed)
 - tests/test_shopify_oauth_security.py, tests/test_shopify_connect_blockers.py (33 passed)
---

## Prompt

Done. I removed SHOPIFY_ACCESS_TOKEN from Render and released Shopify version tresolv-10 with both read_legal_policies and write_draft_orders.

Verify that the Render restart completed and the public debug endpoint no longer exposes order information.

Push your completed fixes to the existing pull requests.

Check the changes for deployment readiness, including the reported OAuth security issue.

Do not repeat completed work or run another broad audit.

Tell me if anything actually blocks merging and deployment. After deployment, I will reconnect both Shopify stores and personally test the application.

Do not merge or deploy without my approval. Keep your response short.

## Response

Live debug endpoint no longer returns order data. Found that backend/src/lib/shop_domain.py (the OAuth shop-domain check) was never committed because .gitignore hid lib/; committed it and pushed. App imports from a clean copy.
