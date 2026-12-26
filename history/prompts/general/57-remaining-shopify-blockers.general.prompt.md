---
id: 57
title: Remaining Shopify blockers
stage: general
date: 2026-12-26
surface: agent
model: claude-sonnet-5-6
feature: none
branch: feat/holiday-launch
user: syedahafsa832
command: none
labels: ["shopify", "oauth", "isolation"]
links:
  spec: null
  ticket: null
  adr: null
  pr: https://github.com/syedahafsa832/hackathonn5/pull/51
files:
 - backend/src/services/shopify_scope_service.py
 - backend/src/services/shopify_oauth.py
 - backend/src/services/shopify_service.py
 - backend/src/services/shopify_sync.py
 - backend/src/services/tools.py
 - backend/src/services/actions_manager.py
 - backend/src/api/routes/brands.py
 - backend/main.py
 - docs/shopify.app.public.toml.example
tests:
 - backend/tests/test_shopify_connect_blockers.py
---

## Prompt

Continue from the existing tResolv code. Do not repeat completed work.
Focus ONLY on the remaining Shopify issues.
Use the updated hackathonn5.env file inside the backend folder. I have already configured the Shopify scopes, client ID and IP allowlist. Verify the actual granted permissions before asking me to change anything.

* Complete any remaining Shopify GraphQL migration.
* Finish Shopify OAuth security fixes and expiring token handling wherever incomplete.
* Verify product imports, order lookup, tracking, refunds, cancellations, address changes and exchanges.
* Fix any Shopify-related bugs that prevent a new merchant from connecting and using tResolv.
* Make sure tracking works without requiring AfterShip.
* Verify customer identity and merchant isolation.
* Prepare the existing integration for future public distribution and Shopify billing, without paying registration fees or activating payments.

The Supabase database is already connected and the migrations are applied. Leave unrelated database work alone. You may use the live database for necessary controlled testing with our test accounts, but preserve existing data.
Do not redo the UI, pricing, Interview Luna, email forwarding or any unrelated functionality. I will personally test those and report specific problems.
Do not perform real financial transactions during testing.
Do not merge or deploy without approval.
Only fix actual remaining Shopify blockers. Keep your token usage low and your final report short.
Tell me what you fixed, what still blocks us, and whether anything genuinely requires my involvement.

## Response snapshot

Fixed scope, token and merchant-isolation blockers. Verified granted scopes and several mutations on the development store. Refund and cancel remain unrun.

## Outcome

- ✅ Impact: new stores are no longer blocked by the scope check; no server-wide store token is used.
- 🧪 Tests: 2113 passed, 1 skipped.
- 📁 Files: see front matter.
- 🔁 Next prompts: close the live endpoint, add two scopes, deploy.
- 🧠 Reflection: the live database tokens cannot be decrypted with the local key.

## Evaluation notes (flywheel)

- Failure modes observed: refund and cancel blocked by the connector.
- Graders run and results (PASS/FAIL): test suite PASS.
- Prompt variant (if applicable): none
- Next experiment (smallest change to try): run refund and cancel from the deployed dashboard.
