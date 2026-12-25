---
id: 54
title: Stage 1 first customer readiness
stage: general
date: 2026-12-25
surface: agent
model: claude-sonnet-5-6
feature: none
branch: feat/holiday-launch
user: syedahafsa832
command: none
labels: ["shopify", "graphql", "verification", "tests", "release"]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
 - backend/src/services/shopify_graphql.py
 - backend/src/services/order_verification.py
 - backend/migrations/070_chat_verification.sql
 - backend/src/agent/customer_success_agent.py
 - backend/src/services/return_actions_integration.py
 - dashboard/src/pages/Admin.jsx
 - docs/launch-runbook.md
 - resolv-site/components/InterviewRoom.jsx (tResolv repo)
tests:
 - backend/tests/test_shopify_graphql.py
 - backend/tests/test_order_verification.py
 - backend/tests/test_usage_notifications.py
 - backend/tests/test_forwarding_guarantees.py
---

## Prompt

Continue working on tResolv from the existing feat/holiday-launch branches in both repositories.
Do not restart the project or discard any completed work.
Our goal is to finish Stage 1 and make the product technically ready for our first customer, without paying Shopify registration fees yet.
1. Shopify app identity
The Shopify client ID I have is:
318aa2414af4212af29db595006dc4b0
You previously found a different local client ID ending in dd06b9.
Investigate this difference. Determine which app and configuration each ID belongs to wherever access permits.
Do not replace production credentials blindly or expose secrets.
Give me the exact remaining Render and Shopify Dashboard checks.
2. Fix remaining test failures
Investigate the 104 existing failed tests and the test file that fails to load.
Separate genuine bugs, outdated tests and missing test configuration.
Fix actual product bugs, particularly Shopify, email processing, billing, customer privacy and merchant isolation.
Do not simply delete, skip or weaken tests to make them pass.
Run the complete test suite again after all changes.
3. Complete Shopify integration
Finish the REST-to-GraphQL migration using Shopify's current requirements.
Preserve product imports, order lookup, tracking, refunds, cancellations, address changes and other existing supported functionality.
Finish expiring token refresh, uninstall handling and privacy webhooks.
Add an admin notification when a privacy request requires attention.
Implement proper customer identity verification for private order details. An order number and email alone should not be enough. Use a secure verification flow before revealing private customer information.
Test with authorized development stores.
Prepare the public app configuration without paying registration fees or submitting it.
Keep our existing custom app for authorized testing.
4. Finish Interview Luna
The local test harness is not sufficient for release.
Connect the interview experience to our actual backend and persistent database in a development environment.
Verify that preview limits, session isolation and spending controls work across restarts.
Test real public stores, conflicting policies, unavailable websites, missing information, the ten-question limit and the completed interview state.
Never show mocked answers as real store answers.
Keep fictional sample orders clearly labelled.
Ensure early-access applications are actually saved persistently and can be reviewed by our team.
5. Complete pricing
Use these proposed development prices:
Holiday: $9/month, 50 conversations.
Starter: $19/month, 100 conversations.
Growth: $39/month, 300 conversations.
Scale: custom pricing and requirements.
Keep all four pricing plans.
Ensure the website, merchant dashboard and backend use consistent prices and entitlements.
Keep the 14-day trial with 25 AI replies.
No automatic price increase or overage charges.
Verify notifications at 80% and 100% usage.
Keep payment functionality disabled until Shopify approval.
6. Test real onboarding
Test the complete merchant experience using two independent authorized test accounts and development stores.
Verify:

* Signup and login.
* Shopify connection.
* Product and policy import.
* Unique email forwarding addresses.
* Email verification and AI consent.
* Incoming support emails.
* AI-generated drafts.
* Merchant approval.
* Successful outgoing test replies.
* Correct email threading.
* Shopify tracking without AfterShip.
* Human takeover.
* Sensitive-action approval.
* Usage limits.
* Tenant isolation.

Do not purchase AfterShip or require it for basic tracking.
Prioritize Cloudflare Workers AI.
7. Improve visual quality
Inspect the actual website and dashboard in the browser.
Research Linear, Stripe, Notion, Intercom and Wilmo for visual quality and onboarding simplicity.
Improve the existing Golden Holiday hero and Interview Luna UI where needed.
Use our original Luna artwork and branding. Keep the original hero available.
Make every loading, error, empty and completed state look polished.
Check desktop, tablet and mobile.
8. Prepare release
Review all migrations, environment variables, rollback procedures and database backups.
Prepare the credential rotation procedure, but do not rotate live credentials without approval.
Run the complete backend and frontend tests after the final changes.
Commit the completed work on the existing development branches. Do not merge or deploy to production.
Do not pay fees, purchase services, enable live billing or submit the Shopify app.
Provide a final report with:

* Actual test results.
* Remaining failures and their reasons.
* Working features demonstrated in the browser.
* Desktop and mobile screenshots.
* Database migration requirements.
* Exact dashboard steps I need to complete.
* Remaining production launch blockers.

Do not declare tResolv ready unless the full customer journey has actually been tested.
Complete as much work as possible instead of returning another implementation plan.

## Response snapshot

Fixed the failing tests and the product bugs behind them, moved Shopify calls to GraphQL, added emailed-code verification for chat order details and admin alerts for privacy requests and early-access applications. Two-merchant onboarding and a real development database were not done: both need the owner's accounts. Not merged, deployed or published.

## Outcome

- ✅ Impact: order details now require proof of identity; Shopify integration no longer depends on REST.
- 🧪 Tests: full backend suite, dashboard test and build, website build.
- 📁 Files: see front matter.
- 🔁 Next prompts: provide Shopify Dashboard access, a development database and two test stores.
- 🧠 Reflection: an email typed into a message had been accepted as proof of identity.

## Evaluation notes (flywheel)

- Failure modes observed: GraphQL mutations not yet run against a store.
- Graders run and results (PASS/FAIL): test suite PASS.
- Prompt variant (if applicable): none
- Next experiment (smallest change to try): run each mutation once on a development store.
