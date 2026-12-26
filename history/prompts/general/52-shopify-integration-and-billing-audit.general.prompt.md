---
id: 52
title: Shopify integration and billing audit
stage: general
date: 2026-12-25
surface: agent
model: claude-sonnet-5-6
feature: none
branch: feat/holiday-launch
user: syedahafsa832
command: none
labels: ["shopify","billing","audit"]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
  - none (read-only audit; this record only)
tests:
  - offline check of shop domain normalization
---

## Prompt

Audit tResolv's current Shopify integration and determine whether we can legally and technically use Paddle for subscriptions instead of Shopify Billing.
tResolv is our standalone AI customer support SaaS. We have our own website, dashboard, user accounts and backend. Shopify is connected so Luna can check products, orders, tracking, returns, refunds, cancellations and address changes.
We have no real paying customers yet. All existing accounts are our test accounts.
Pull the latest code from GitHub and inspect both repositories:

* https://github.com/syedahafsa832/hackathonn5
* https://github.com/syedahafsa832/tResolv

Verify the current branches and latest commits before starting.
I need answers to the following:

1. How exactly does a merchant connect their Shopify store to tResolv?
2. Are we using one shared Shopify client ID and app configuration for every merchant, or separate merchant-specific credentials?
3. Are we using OAuth, custom app credentials or another authorization method?
4. Is our Shopify integration publicly distributed, custom distributed, unpublished, or only configured for development?
5. Can our current integration legally connect multiple unrelated Shopify merchants?
6. Does our current setup require Shopify App Store approval?
7. Which Shopify API permissions do we request, and which are necessary for order lookup, products, tracking, refunds, cancellations and address changes?
8. Do we currently have any Shopify Billing implementation?
9. Can we keep our standalone application and use Paddle for our $9/month subscription without violating Shopify's current requirements?
10. What would need to change if our current integration is unsuitable for external billing?

Inspect the actual Shopify connection code, onboarding flow, OAuth callbacks, configuration files, environment-variable names, token storage and payment implementation.
Do not expose credentials, access tokens or secrets.
Also research how Wilmo handles Shopify integrations:
https://www.wilmo.ai/academy/shopify
https://www.wilmo.ai/integrations/shopify
https://apps.shopify.com/wilmo
Compare their documented integration approach with ours. Do not assume their payment provider or exemptions without evidence.
Use current official documentation:
https://shopify.dev/docs/apps/launch/distribution
https://shopify.dev/docs/apps/launch/billing
https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements
https://shopify.dev/docs/apps/build/authentication-authorization/authenticate-standalone-apps
https://www.shopify.com/legal/api-terms
https://www.paddle.com/billing/pakistan
Also review this recent clarification from Shopify:
https://community.shopify.dev/t/can-an-existing-app-store-app-also-sell-subscriptions-through-its-own-web-funnel/38727
At the end, give me:

* Our exact current Shopify integration architecture.
* Relevant source files and line numbers.
* Verified distribution and installation status, if accessible.
* Whether Paddle is permitted for our current business model.
* Whether Shopify Billing is required.
* Whether Shopify's written approval is needed.
* The simplest compliant payment solution.
* Any changes required in our existing code.
* Any information I must personally check in the Shopify Dev Dashboard.

Clearly separate facts verified from our code, facts verified from Shopify documentation and things you cannot verify.
Do not change code, install anything, implement payments, modify production or publish a Shopify app.
This is a read-only investigation. We will decide which payment integration to build after reviewing the findings.

## Response snapshot

A shared-client-ID app serving unrelated merchants needs public distribution, App Store review and Shopify billing unless Shopify grants a written exception. Found an OAuth callback flaw that can send the client secret to an outside host, no expiring-token support, and no compliance webhooks.

## Outcome

- ✅ Impact: Do not enable Paddle for Shopify merchants without written approval.
- 🧪 Tests: No test suite run; offline domain check only.
- 📁 Files: No code changed.
- 🔁 Next prompts: Fix the OAuth flaw; check Dev Dashboard; choose billing.
- 🧠 Reflection: Billing rules should have been checked before building Paddle.

## Evaluation notes (flywheel)

- Failure modes observed: Dev Dashboard not signed in.
- Graders run and results (PASS/FAIL): n/a
- Prompt variant (if applicable): n/a
- Next experiment (smallest change to try): n/a
