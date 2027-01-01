---
id: 62
title: Fix Luna Research And Mascot
stage: general
date: 2027-01-01
surface: agent
model: claude-opus-5-6
feature: interview-luna
branch: main
user: Zohaib
command: implementation
labels: [preview, crawling, retrieval, answer-quality, mascot]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
 - backend/src/services/preview_service.py
 - backend/src/services/preview_knowledge.py
 - backend/src/api/routes/preview.py
 - backend/scripts/evaluate_interview_quality.py
 - backend/tests/test_interview_preview.py
 - backend/tests/test_interview_quality.py
 - resolv-site/components/LunaFigure.jsx (temp/luna-site worktree)
 - resolv-site/components/LunaDesk.jsx (temp/luna-site worktree)
 - resolv-site/components/InterviewRoom.jsx (temp/luna-site worktree)
 - resolv-site/app/globals.css (temp/luna-site worktree)
tests:
 - backend/tests/test_interview_preview.py
 - backend/tests/test_interview_quality.py
 - Provider and early-access test files
 - Next.js production build
 - Live answers for CAPS Apparel, Bonanza Satrangi and KAMsnaps checked against their policies
---

## Prompt

Improve Interview Luna urgently. This is the first experience potential paying customers have with tResolv, and it currently fails to answer even simple customer questions.
Test using capsapparel.com and the question in my attached screenshot.

* Improve website research. Discover relevant FAQs, help centres, product pages, shipping and return policies, including linked external help centres. Properly extract, organize and retain their information instead of just collecting page URLs.
* Investigate whether the problem is crawling, incomplete content extraction, retrieval, prompting or the AI model itself. Fix the root cause.
* Make Luna reason across multiple sources, understand context, recognize different policy conditions and answer naturally like an experienced customer support employee.
* Stop unnecessary escalations. Provide verified information and helpful next steps before escalating. Never invent policies or actual order details.
* Generate suggested questions specific to each store rather than repeating generic questions.
* Make the original Luna mascot feel alive with natural blinking, eye movements, subtle body movements and different reactions while researching, thinking, typing and completing answers.

Preserve our existing design, Cloudflare infrastructure, security, ten-question limit and cost controls. Avoid unnecessary new expenses.
Test CAPS Apparel, Bonanza Satrangi, Agape Nutrition and KAMsnaps using realistic customer questions. Compare answers against their actual website policies.
Do not hardcode answers for these stores. The improvements must work for any supported Shopify store.
Complete and thoroughly test everything before reporting success.

## Response snapshot

Root cause was crawling: script-embedded and external help centres were never read, and product pages used up the page limit. Added help-centre reading, passage retrieval, follow-up context, grounding checks, store-specific suggestions and an animated mascot. The model was kept.

## Outcome

- Impact: CAPS Apparel went from 8 sources to 50, and cancellation, exchange and payment questions are now answered.
- Tests: Preview, provider and early-access tests passed; site build passed.
- Files: Listed above. Nothing committed or deployed.
- Next prompts: Commit and deploy both repositories.
- Reflection: Agape Nutrition blocks automated visitors, so its answers could not be tested. The screenshot was not received.

## Evaluation notes

- Failure modes observed: Unread help centres, crowded evidence, missing context, invented arithmetic, over-shortened answers.
- Grader results: Manual comparison with the published policies of three stores.
- Prompt variant: Answer first, conditions, next step, 40 to 90 words.
- Next experiment: Help centres that only load through private scripts, such as Gladly.
