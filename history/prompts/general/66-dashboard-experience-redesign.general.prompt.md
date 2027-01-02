---
id: 66
title: Dashboard experience redesign
stage: general
date: 2027-01-02
surface: agent
model: claude-opus-5-6
feature: none
branch: redesign/dashboard-experience
user: syedahafsa832
command: none
labels: ["dashboard", "redesign", "onboarding", "cold-start", "bug-fixes"]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
 - dashboard/index.html
 - dashboard/src/App.jsx
 - dashboard/src/api/client.js
 - dashboard/src/api/services.js
 - dashboard/src/components/ActionCard.jsx
 - dashboard/src/components/Alert.jsx
 - dashboard/src/components/Avatar.jsx
 - dashboard/src/components/Badge.jsx
 - dashboard/src/components/ChatWidget.jsx
 - dashboard/src/components/EmailAutomations.jsx
 - dashboard/src/components/EmailForwardingSetup.jsx
 - dashboard/src/components/ErrorBoundary.jsx
 - dashboard/src/components/FilteredEmailsWidget.jsx
 - dashboard/src/components/GmailUnverifiedNotice.jsx
 - dashboard/src/components/GoogleAuthButton.jsx
 - dashboard/src/components/HelpContactLink.jsx
 - dashboard/src/components/ImpersonationBanner.jsx
 - dashboard/src/components/Layout.jsx
 - dashboard/src/components/OnboardingChecklistCard.jsx
 - dashboard/src/components/PlanUsageWidget.jsx
 - dashboard/src/components/ShopifyConnectionNotice.jsx
 - dashboard/src/components/Sidebar.jsx
 - dashboard/src/components/StatCard.jsx
 - dashboard/src/components/TicketRow.jsx
 - dashboard/src/components/upgrade/PlanBadge.jsx
 - dashboard/src/components/upgrade/PricingCard.jsx
 - dashboard/src/components/upgrade/PricingCardSkeleton.jsx
 - dashboard/src/context/BrandContext.jsx
 - dashboard/src/hooks/useApi.js
 - dashboard/src/index.css
 - dashboard/src/main.jsx
 - dashboard/src/pages/AcceptInvite.jsx
 - dashboard/src/pages/Actions.jsx
 - dashboard/src/pages/Admin.jsx
 - dashboard/src/pages/Automation.jsx
 - dashboard/src/pages/Brands.jsx
 - dashboard/src/pages/CustomerVoice.jsx
 - dashboard/src/pages/Dashboard.jsx
 - dashboard/src/pages/ForgotPassword.jsx
 - dashboard/src/pages/GoogleAuthCallback.jsx
 - dashboard/src/pages/Login.jsx
 - dashboard/src/pages/Onboarding.jsx
 - dashboard/src/pages/Pay.jsx
 - dashboard/src/pages/Profile.jsx
 - dashboard/src/pages/QuarantineQueue.jsx
 - dashboard/src/pages/ResetPassword.jsx
 - dashboard/src/pages/ReviewQueue.jsx
 - dashboard/src/pages/Sandbox.jsx
 - dashboard/src/pages/Settings.jsx
 - dashboard/src/pages/Signup.jsx
 - dashboard/src/pages/TicketDetail.jsx
 - dashboard/src/pages/Tickets.jsx
 - dashboard/src/pages/Training.jsx
 - dashboard/src/pages/Upgrade.jsx
 - dashboard/public/luna/luna.webp
 - dashboard/src/api/connection.js
 - dashboard/src/api/session.js
 - dashboard/src/components/AuthShell.jsx
 - dashboard/src/components/ConnectionBanner.jsx
 - dashboard/src/components/PlanNotice.jsx
 - dashboard/src/components/SetupChecklist.jsx
 - dashboard/src/components/ShopifyConnect.jsx
 - dashboard/src/components/VolumeChart.jsx
 - dashboard/src/components/actions/ApprovalCard.jsx
 - dashboard/src/components/inbox/Composer.jsx
 - dashboard/src/components/inbox/Conversation.jsx
 - dashboard/src/components/inbox/OrderPanel.jsx
 - dashboard/src/components/ui.jsx
 - dashboard/src/pages/Inbox.jsx
 - dashboard/src/pages/settings/AccountTab.jsx
 - dashboard/src/pages/settings/CannedTab.jsx
 - dashboard/src/pages/settings/EmailTab.jsx
 - dashboard/src/pages/settings/FilterTab.jsx
 - dashboard/src/pages/settings/IntegrationsTab.jsx
 - dashboard/src/pages/settings/KnowledgeTab.jsx
 - dashboard/src/pages/settings/LunaTab.jsx
 - dashboard/src/pages/settings/ReplyStyleTab.jsx
 - dashboard/src/pages/settings/ShopifyTab.jsx
 - dashboard/src/pages/settings/TeamTab.jsx
 - dashboard/src/pages/settings/WidgetTab.jsx
 - dashboard/src/pages/settings/shared.jsx
 - dashboard/src/utils/actions.js
 - dashboard/src/utils/brand.js
 - dashboard/src/utils/conversation.js
 - dashboard/src/utils/format.js
 - dashboard/src/utils/readiness.js
 - dashboard/src/utils/shopify.js
 - dashboard/src/utils/tickets.js
tests:
 - dashboard/src/utils/escalationTriage.test.js (existing, run)
---

## Prompt

Act as a senior product designer and frontend engineer. I want you to improve the entire tResolv application at https://app.tresolv.online.
First, explore every existing page, feature and user journey. I'm attaching screenshots of the current UI, but don't limit yourself to those pages.
Take inspiration from Stripe's dashboard, Linear and other genuinely well-designed SaaS products. I love how Stripe makes complicated functionality feel simple and organized.
The current tResolv functionality is good, but the interface feels outdated, confusing and inconsistent. I want a mature, premium, professional product that real Shopify merchants will feel comfortable using.
Improve the dashboard, inbox, conversations, Luna, automation, settings, onboarding, integrations, analytics and every other page.
Pay particular attention to:
* Clear navigation, typography, spacing and visual hierarchy.
* Meaningful dashboard results that help merchants understand Luna's performance and what needs their attention.
* A better customer support inbox and conversation experience.
* Simple, guided Gmail forwarding and Shopify connection flows, where users always understand what to do next and whether each step succeeded.
* Clear loading, empty, success and error states.
Our backend sometimes goes to sleep because of our hosting plan. Investigate how to start loading it earlier, reduce unnecessary requests and make the frontend appear quickly. Use meaningful skeleton screens and friendly connection messages instead of leaving users staring at a blank screen. Don't add any paid services without asking.
Keep tResolv's existing brand identity and Luna mascot. Avoid generic AI-generated designs, excessive rounded cards, gradients, decorative bubbles and unnecessary animations.
Do not blindly remove any existing functionality or rewrite the backend. Fix genuine bugs if you discover them, but preserve our existing integrations, permissions, safety controls and business logic.
Use your own design judgment. Don't just change the colors and borders. Rethink how users experience the entire product.
Implement the improvements, inspect them in a real browser, test the existing functionality and check desktop and mobile layouts. The final result should feel like a trustworthy, established SaaS product, not a hackathon project.

## Response snapshot

Rebuilt every dashboard page on one shared design system (`dashboard/src/index.css`, `dashboard/src/components/ui.jsx`). Inbox and conversation are one view; Settings is grouped with linkable tabs; Gmail and Shopify setup are step-by-step guides. `dashboard/index.html` pings the backend before the app downloads, and `dashboard/src/api/connection.js` drives the connection messages. No backend files changed.

## Outcome

- ✅ Impact: Consistent interface across all pages, clearer setup and state handling, duplicate requests removed, several bugs fixed.
- 🧪 Tests: Unit test passes (1/1), production build passes, browser checks at 1360px and 375px against a local mock API. Not tested against real Gmail, Shopify or the live backend.
- 📁 Files: Dashboard only; list above.
- 🔁 Next prompts: Test on a preview deployment with a real store and inbox, then open a PR.
- 🧠 Reflection: Exercising flows with the mock found dead ends that visual review missed.

## Evaluation notes (flywheel)

- Failure modes observed: An onboarding dead end for older Gmail connections, and long placeholder states during an outage; both fixed.
- Graders run and results (PASS/FAIL): Unit test PASS, build PASS, 375px overflow check PASS.
- Prompt variant (if applicable): none
- Next experiment (smallest change to try): Measure real wake-up time on the live host before and after.
