---
id: 53
title: First customer readiness and premium UI
stage: general
date: 2026-12-25
surface: agent
model: claude-sonnet-5-6
feature: none
branch: feat/holiday-launch
user: syedahafsa832
command: none
labels: ["launch", "shopify", "security", "pricing", "interview-luna", "website"]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
 - backend/src/lib/shop_domain.py
 - backend/src/services/shopify_oauth.py
 - backend/src/services/shopify_tokens.py
 - backend/src/services/shopify_billing.py
 - backend/src/api/routes/shopify_auth.py
 - backend/src/api/routes/early_access.py
 - backend/src/api/routes/webhooks/shopify.py
 - backend/src/services/preview_service.py
 - backend/src/agent/customer_success_agent.py
 - backend/migrations/069_shopify_security.sql
 - backend/scripts/refresh_shopify_tokens.py
 - dashboard/src/pages/Upgrade.jsx
 - dashboard/src/components/EmailForwardingSetup.jsx
 - docs/launch-runbook.md
 - tResolv repo: resolv-site (hero, interview room, pricing, early access)
tests:
 - backend/tests/test_shopify_oauth_security.py
 - backend/tests/test_shopify_billing_and_early_access.py
 - backend/tests/test_order_privacy_and_tracking.py
---

## Prompt

<pasted_content id="4e61">
tResolv — First Customer Readiness & Premium UI
Work on tResolv, our standalone AI customer support SaaS for Shopify merchants. Luna is our AI support employee.
We are preparing for our first real paying customer. All existing accounts are our test accounts. We are bootstrapped, so avoid unnecessary expenses.
Inspect the latest code, current branches and unmerged changes in:
https://github.com/syedahafsa832/hackathonn5
https://github.com/syedahafsa832/tResolv
Some holiday pricing, Interview Luna and website changes have already been made. Inspect and improve them instead of starting again.
Implement and test everything below. Do not simply return a plan.
1. Improve the website UI significantly
The current golden holiday hero has the right concept but does not look premium enough.
Research the visual quality, typography, spacing, interactions and simplicity of websites such as Linear, Stripe, Notion, Intercom, Wilmo and other well-designed SaaS products.
Do not copy them. Maintain our original identity.
Preserve our original hero as a separate component, original Luna assets, fonts, navigation, product demonstrations, safety section, FAQ, SEO and footer.
New hero
Keep the employee interview concept:
“Your next employee is waiting for an interview.”
Supporting text:
“Give Luna your store. Ask her what your customers ask. See if you'd hire her.”
Keep the store URL input and Interview Luna button.
However, redesign the visual execution:

* Remove the excessive yellowish background and heavy paper texture.
* Use clean, warm ivory with subtle champagne-gold details.
* Improve typography, spacing, alignment and visual hierarchy.
* Make the hero feel balanced and spacious without wasting screen space.
* Use the original high-quality Luna artwork.
* Make Luna's interview desk look natural and professionally illustrated, not like disconnected CSS rectangles.
* Integrate the résumé, notebook and nameplate naturally into the scene.
* Keep the small “hi, future boss” speech bubble close to Luna.
* Make the $9 employment offer feel like part of the illustration rather than another disconnected SaaS card.
* Use tasteful gold foil, a small gold ribbon or an elegant salary tag.
* Avoid excessive borders, shadows, gradients, textures and confetti.

Make the main action immediately obvious:
Interview Luna for free.
Show:
10 free questions · No signup · No installation
Also communicate:
She handles the questions. You stay in control.
The user should immediately understand that Luna is an AI customer support employee for Shopify stores.
Golden holiday styling
Make the website feel like a special year-end hiring event, not a cheap discount website.
Use subtle gold accents, warm ivory, original Luna teal and deep teal.
Keep decorations minimal and sophisticated.
No Christmas trees, Santa hats, religious imagery, alcohol imagery or fake countdowns.
Make the holiday theme configurable so it can be disabled later.
2. Redesign the Interview Luna experience
The current interview page looks like a developer testing interface.
Make it feel like an actual job interview.
Research the cleanest AI conversation interfaces and product onboarding experiences.
Create a focused layout:

* Luna sitting on one side with subtle animated reactions.
* A clean, spacious interview conversation on the other side.
* The merchant's store name and website.
* A clear indicator showing questions remaining.
* Suggested interview questions.
* A comfortable message input.
* Expandable sources beneath individual answers.

Do not show a huge list of raw website URLs at the top.
Do not display fictional order data before the merchant asks about orders.
Instead, provide a separate “Try a sample order” action and clearly label the data as fictional.
Remove all developer-facing text, test placeholders and stand-in answers from the customer experience.
Create polished states for:

* Luna studying the store.
* Interview ready.
* Luna thinking.
* Missing information.
* Website unavailable.
* Interview completed.
* Usage limit reached.

Use subtle, purposeful Luna animations. Do not make the interface childish.
When the interview finishes, show a natural invitation to hire Luna or apply for the $9 holiday offer.
Make the entire experience excellent on mobile as well.
3. Make Interview Luna genuinely functional
Do not use mocked answers in the actual customer experience.
A merchant enters their public store URL and asks ten questions without signing up.
Read relevant public products, FAQs, shipping policies and return policies.
Generate real answers using our existing Cloudflare Workers AI integration and relevant store information.
Show accurate source links.
If Luna cannot verify an answer, she must say so.
Use clearly labelled fictional orders for order-tracking demonstrations.
Never access private Shopify data during public previews.
Reuse existing sandbox and AI services.
Keep sessions isolated. Protect against unsafe URLs, private-network access, malicious website instructions and excessive usage.
Limit each preview to eight pages, ten questions and 24 hours.
Implement persistent daily limits and a shared $20 monthly preview budget.
When the budget is exhausted, provide our existing sample demo instead of spending more.
Do not build Mystery Shopper.
4. Pricing
Implement our $9/month holiday plan with 50 AI-assisted conversations.
There is no scheduled automatic price increase.
Keep all four pricing options:

* Holiday: $9/month, 50 conversations.
* Starter: proposed $19/month, 100 conversations.
* Growth: proposed $39/month, 300 conversations.
* Scale: custom requirements.

The current screenshots still show $49 and $99. Check the existing pricing configuration and identify all locations requiring updates. Implement the proposed pricing in development and flag the regular tier changes for final approval before launch.
Do not remove larger plans.
Make the Holiday plan the featured option during the campaign. Do not use an unsupported “Most popular” label.
Keep pricing cards consistent in height, typography, spacing, buttons and feature descriptions.
Clearly explain what merchants receive and what happens when they reach their allowance.
Keep the 14-day free trial with 25 AI replies. No credit card required and no automatic charges.
Update pricing consistently across the website, dashboard and backend.
Remove outdated founding-offer wording and fake customer counts.
5. Usage limits
Improve the existing plan_service.py rather than rebuilding it.
Count email and chat consistently.
Count one conversation when Luna successfully assists with a customer case. Include up to six AI turns within seven days.
Do not count spam, duplicate messages, failed replies or human-only cases.
Prevent concurrent requests from exceeding allowances.
Reset usage according to the actual billing period.
Notify merchants once at 80% and again at 100%.
Show remaining usage and renewal dates.
Preserve incoming messages and hand new cases to a human when the allowance is exhausted.
Never automatically charge overages or upgrade customers.
6. Shopify connection and security
We have four Shopify apps:
CustomerSupport, tResolv, resolv and lastcustomersupport.
Identify which app our deployed backend actually uses by checking the configured Shopify client ID against available app information.
Never expose secrets.
Verify the existing distribution method. We believe it uses custom distribution.
Preserve the current app for authorized testing and prepare a separate public app configuration if needed for unrelated merchants.
Keep our existing standalone website, dashboard and backend.
Fix the previously identified OAuth vulnerability immediately:

* Strictly validate Shopify store domains.
* Verify callback signatures.
* Use secure, one-time authorization state.
* Prevent credentials from being sent to unauthorized destinations.
* Implement expiring access tokens and secure automatic refresh.
* Migrate necessary REST operations to supported GraphQL operations.
* Request only necessary permissions.
* Add required privacy webhooks and uninstall handling.
* Verify customer identity before exposing private order information.
* Preserve merchant data isolation.

Keep financial and sensitive actions behind merchant approval.
Our Render outbound IP ranges are:
74.220.50.0/24
74.220.58.0/24
We have configured the Shopify IP allowlist. Verify that legitimate requests are covered.
Prepare a safe client-secret rotation procedure.
Do not delete Shopify apps, expose credentials or rotate live secrets without approval.
7. Payments and early access
We are not paying the $19 Shopify App Store registration fee yet.
Prepare Shopify App Pricing for our $9 monthly subscription and test everything possible using development stores.
Preserve Paddle code but keep it disabled for Shopify subscriptions unless Shopify grants an applicable written exception.
Until live installation and billing are approved, use an early-access application instead of a purchase button.
Make the application simple and save interested merchants in our existing database.
Do not accept off-platform payments as a workaround for Shopify requirements.
Prepare registration, app review, subscription verification, renewal, cancellation and billing instructions.
Do not pay fees, submit the app or activate live billing.
8. Tracking without AfterShip
Do not purchase AfterShip or require customers to purchase it.
Make Shopify fulfillment information the primary tracking source.
Use available shipment status, tracking numbers, courier names, tracking URLs and delivery events.
If live carrier information is unavailable, give the verified tracking link and explain the limitation.
Never invent parcel locations or delivery dates.
Keep AfterShip optional.
Inspect our existing platform-level and merchant-specific API-key support and ensure tracking data stays merchant-isolated.
Test shipped, unfulfilled, delivered and partially fulfilled orders, multiple packages and missing tracking information.
9. Email forwarding and merchant onboarding
Make onboarding work for a completely new merchant.
Test:
Signup → Shopify connection → product and policy import → support email authorization → forwarding setup → verification → AI consent → first incoming support message → AI draft → approval → successful reply.
Give each merchant a secure, unique forwarding address.
Provide clear instructions for forwarding only their intended support messages.
Preserve Gmail send-only permissions and our existing email-forwarding architecture.
Do not introduce unnecessary mailbox-reading permissions.
Ensure correct merchant routing, thread preservation, duplicate protection and authorized sender identity.
Make error messages and connection statuses understandable.
Allow merchants to send a test email and review Luna's first response before going live.
10. AI quality and costs
Prioritize Cloudflare Workers AI.
Reduce unnecessary AI calls, context length and retries without sacrificing accuracy.
Track model usage, token consumption and estimated costs.
Default new merchants to supervised support.
Preserve brand tone, editable replies, human takeover, approval controls and sensitive-action safeguards.
Luna should use verified information and ask for help when uncertain.
Test difficult messages, conflicting policies, missing information, provider outages and failed Shopify operations.
11. Learn from Wilmo
Research:
https://www.wilmo.ai/
https://www.wilmo.ai/about
https://www.wilmo.ai/academy/shopify
https://www.wilmo.ai/integrations/shopify
Study founder Villads Leth's early customer acquisition and onboarding approach.
Learn from their simplicity, customer support quality and founder-assisted onboarding.
Do not copy their design, billing arrangements or unsupported claims.
Do not add expensive integrations just because competitors offer them.
12. Full first-customer testing
Use fresh authorized test accounts and designated development stores.
Test the complete experience:
Website → Interview Luna → early-access application → signup → trial → Shopify connection → knowledge import → email forwarding → incoming message → AI response → approval → outgoing reply → tracking → sensitive-action approval → human takeover → usage limits → test subscription → cancellation.
Repeat using a second independent test merchant to verify data isolation.
Test disconnected stores, expired tokens, duplicate emails, provider failures and exhausted allowances.
Do not perform real financial actions or send real customer emails during testing.
Fix discovered issues and run regression tests.
13. Visual quality and delivery
Open the actual finished website in a browser.
Inspect desktop, tablet and mobile layouts.
Take full-page screenshots and review them critically.
Check typography, spacing, responsiveness, accessibility, animations, buttons, loading states and actual functionality.
Do not consider the UI finished simply because it follows the written instructions.
Make it look like a professionally designed, premium SaaS product.
Work on development branches. Preserve existing work.
Do not merge, deploy, change production data, purchase services or activate live payments without approval.
At the end, provide:

* Implemented changes.
* Changed files.
* Desktop and mobile screenshots.
* Development preview links.
* Actual test results.
* The active Shopify app, if verified.
* Remaining security and launch blockers.
* Exact dashboard steps I need to complete.
* A first-customer onboarding checklist.

Complete everything possible with available access.
Our goal is not another beautiful demo with broken functionality. Our goal is a premium, trustworthy product that our first real customer can safely use.
</pasted_content id="4e61">

## Response snapshot

Redesigned the hero and Interview Luna, added early access, hardened Shopify OAuth and tokens,
added Shopify App Pricing verification (off by default), fixed an order-privacy leak and wrote the
launch runbook. Nothing pushed, merged, deployed or applied to a database. Active Shopify app not
verified (Dev Dashboard needs login). REST to GraphQL migration not done.

## Outcome

- ✅ Impact: branches ready for review; launch blockers listed in docs/launch-runbook.md
- 🧪 Tests: full suite 104 failed / 1994 passed, no new failures against baseline; 44 targeted tests pass after the rotation change; site and dashboard builds pass
- 📁 Files: see front matter
- 🔁 Next prompts: GraphQL migration; live dev-store end-to-end test
- 🧠 Reflection: no live end-to-end test was possible without dev-store credentials and applied migrations

## Evaluation notes (flywheel)

- Failure modes observed: popup text repeated across pages skewed preview answers (fixed in extraction)
- Graders run and results (PASS/FAIL): unit tests PASS for new code; pre-existing failures remain
- Prompt variant (if applicable): none
- Next experiment (smallest change to try): run the onboarding checklist on one development store
