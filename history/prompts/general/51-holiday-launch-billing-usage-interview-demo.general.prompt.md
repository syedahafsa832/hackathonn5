---
id: 51
title: Holiday launch: billing, usage, interview demo
stage: general
date: 2026-12-25
surface: agent
model: claude-sonnet-5-6
feature: none
branch: feat/holiday-launch
user: syedahafsa832
command: none
labels: ["billing","paddle","usage","preview","website"]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
  - backend/migrations/068_billing_usage_preview.sql
  - backend/src/services/{plan,billing,preview}_service.py
  - backend/src/api/routes/{billing,preview}.py
  - dashboard/src/pages/{Upgrade,Pay}.jsx
  - resolv-site (branch feat/holiday-launch in the tResolv repo)
tests:
  - backend/tests/test_billing_paddle.py
  - backend/tests/test_interview_preview.py
  - backend/tests/test_monthly_conversation_limit.py
  - backend/tests/test_ai_cost.py
---

## Prompt

Work on tResolv (tresolv.online), our standalone AI customer support SaaS that connects with Shopify stores.
Luna is our AI support employee. We are preparing to acquire our first paying customers. All existing accounts are our own test accounts.
We are bootstrapped. Keep everything simple, secure, reliable and inexpensive.
Inspect both the marketing website and application code before making changes. Reuse our existing functionality, design system and infrastructure.
Implement the following:
1. Pricing and holiday offer
Introduce a $9/month holiday plan with 50 AI-assisted conversations per month.
There is no scheduled price increase. Customers joining during the offer should continue receiving their agreed price.
Keep larger plans on the separate pricing page.
Update pricing consistently across the website, dashboard and backend.
Keep the 14-day free trial with 25 AI replies. No credit card required for the trial and no automatic charges when it ends.
Remove outdated founding-offer wording and never present test accounts as real customers.
Make the holiday enrollment deadline configurable.
Never automatically charge for extra usage or upgrade customers.
2. Usage tracking
Improve our existing plan_service.py instead of rebuilding it.
Count email and storefront chat consistently.
Count a conversation once when Luna successfully assists with a customer case. Include up to six AI turns within seven days.
Do not count spam, duplicates, failed replies or human-only cases.
Prevent simultaneous requests from exceeding usage limits.
Reset monthly usage according to the customer's actual subscription billing period.
Show remaining usage and the renewal date. Notify merchants once at 80% and again at 100%.
When the limit is reached, preserve incoming customer messages and route new cases to a human.
Keep existing conversations accessible.
3. Paddle payments
tResolv is a standalone SaaS that connects with Shopify. We want to use Paddle Billing, not Shopify Billing.
Inspect our actual Shopify connection and distribution method to confirm that external billing is permitted before enabling live payments.
Replace the customer-facing manual payment process with secure Paddle subscriptions.
Implement:

* $9 monthly recurring subscription.
* Paddle hosted checkout.
* Server-side payment and subscription verification.
* Renewals, failed payments and cancellations.
* Correct subscription expiry and access control.
* Manage Subscription using Paddle's hosted customer portal.
* Correct handling of refunds and chargebacks.

Verify webhook signatures, prevent duplicate events from processing twice, and handle events arriving in the wrong order.
Never trust frontend payment confirmations or store card details.
Use Paddle Sandbox first. Keep sandbox and live credentials separate.
Update our legal pages according to Paddle's current requirements. Do not advertise a promotional money-back guarantee.
Keep all test accounts and existing data working.
4. AI costs and customer safety
Prioritize our existing Cloudflare Workers AI integration.
Reduce unnecessary AI calls, large prompts, conversation history and retries without reducing answer quality.
Track actual models, token usage and estimated costs.
Preserve approved fallback providers and existing email-data restrictions.
Keep editable replies, brand tone, human approval, human takeover and sensitive-action approval working.
Default new merchants to supervised support.
Luna must use verified store information and ask for human help when uncertain instead of inventing answers.
The merchant must remain in control.
5. Interview Luna
Build a public personalized demo where Shopify merchants enter their website URL and interview Luna.
No signup, installation or payment required.
Read relevant public products, FAQs, shipping and return policies.
Allow ten free questions about their store.
Show source links with answers. Clearly explain when information cannot be verified.
Use clearly labelled fictional orders for order-tracking demonstrations. Never access real customer data in the public preview.
Reuse our existing sandbox and AI services.
Keep each preview isolated from other visitors and real merchant data.
Protect against unsafe URLs, private-network access, malicious website instructions and excessive requests.
Limit each preview to eight public pages, ten questions and 24 hours.
Add persistent daily limits and a shared $20 monthly preview budget. Stop additional AI spending when limits are reached and offer the existing sample demo instead.
After the interview, invite merchants to start their free trial or join the holiday offer.
6. Website — Job Interview + Golden Holiday theme
Preserve our existing hero component, website design system, fonts, animations, original Luna assets and all working sections.
Build the new hero as a separate component that we can enable or disable. Do not delete the original hero.
The selected creative direction is an employee interview.
Use this headline:
“Your next employee is waiting for an interview.”
Supporting text:
“Give Luna your store. Ask her what your customers ask. See if you'd hire her.”
Show our original Luna character sitting behind a small interview desk with a notebook, pen, résumé and nameplate.
Add a tiny speech bubble saying “hi, future boss.”
Include:

* A store URL input.
* An “Interview Luna for free” button.
* “10 free questions · No signup · No installation”
* “She handles the questions. You stay in control.”

Make it premium, playful and very easy to understand.
Use subtle golden holiday styling on top of our existing brand:

* Warm ivory and cream.
* Champagne gold accents.
* Original Luna teal.
* Deep teal for text and buttons.
* Subtle paper textures, ribbons and small gold confetti.

Do not redesign Luna.
No Christmas imagery, Santa hats, Christmas trees, religious decorations, alcohol imagery, fake countdowns or overwhelming animations.
Add a dismissible holiday banner:
“The Holiday Hiring Event — Hire Luna for $9/month.”
Create a small golden salary tag or employment-offer card showing Luna's $9 monthly price, 50 conversations and no automatic overage charges.
Keep the styling restrained. The website should feel like a premium AI product, not a discount shopping website.
Use subtle animations such as Luna blinking, holding her pen and opening her notebook when the interview begins.
Respect reduced-motion settings and make the experience responsive and accessible.
Preserve our existing product demonstrations, safety section, navigation, SEO, FAQ and footer.
Keep larger plans separate. Do not add fake testimonials, fake customer counts or misleading discount percentages.
Do not announce the live holiday offer until customers can genuinely purchase it.
7. Testing and delivery
Implement the actual changes on development branches.
Test:

* Pricing and free-trial limits.
* Paddle checkout and subscription lifecycle.
* Usage tracking, simultaneous requests and notifications.
* Email and chat functionality.
* Human approval and sensitive actions.
* Merchant data isolation.
* Interview security and spending limits.
* Mobile and desktop layouts.
* Existing functionality and regressions.

Inspect the finished website visually and fix layout problems.
Do not build Mystery Shopper or unrelated features.
Do not merge, deploy, activate live payments, publish the holiday campaign or modify production data without approval.
Complete everything possible with available access. Do not stop at a plan.
At the end, provide the changed files, development preview, screenshots, test results, remaining blockers and the exact Paddle setup steps I need to complete personally.
Use official documentation where needed. Keep the implementation simple and avoid unnecessary dependencies or infrastructure.

## Response snapshot

Implemented the holiday plan, atomic conversation usage limits, Paddle Billing (sandbox by default), AI cost logging, supervised Go Live, the public Interview Luna demo and the job-interview website theme on feat/holiday-launch in both repos. Nothing was merged, deployed, or applied to a database. Live payments and the offer stay off.

## Outcome

- ✅ Impact: Code ready for review; needs migration 068, Paddle sandbox setup and legal details.
- 🧪 Tests: 1952 passed, 104 failed (identical set on the untouched base), 1 skipped; 15 SQL checks on local Postgres passed.
- 📁 Files: 31 app files, 24 website files.
- 🔁 Next prompts: Sandbox checkout end to end after keys are added.
- 🧠 Reflection: Tests could load a developer .env; a conftest now blocks this.

## Evaluation notes (flywheel)

- Failure modes observed: Earlier test runs may have loaded real .env credentials.
- Graders run and results (PASS/FAIL): n/a
- Prompt variant (if applicable): n/a
- Next experiment (smallest change to try): n/a
