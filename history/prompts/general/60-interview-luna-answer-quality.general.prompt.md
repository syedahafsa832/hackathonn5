---
id: 60
title: Interview Luna Answer Quality
stage: general
date: 2026-12-28
surface: agent
model: gpt-6-luna
feature: interview-luna
branch: main
user: Zohaib
command: implementation
labels: [preview, retrieval, answer-quality]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
 - backend/src/services/preview_service.py
 - backend/src/services/preview_knowledge.py
 - backend/tests/test_interview_quality.py
 - backend/scripts/evaluate_interview_quality.py
 - resolv-site/components/InterviewRoom.jsx (separate tResolv worktree)
tests:
 - 92 focused backend tests passed
 - Next.js production build passed
 - Live public-site inference on three businesses and synthetic controls
---

## Prompt

PULL ALL CODE FROM GITHUB AND I personally tested the live Interview Luna feature and found a serious answer-quality problem.

Test website:\
[https://bonanzasatrangi.com/](https://bonanzasatrangi.com/)

I asked: "How long does shipping take?"

Luna answered that domestic delivery takes 2–3 working days and international delivery takes 5–7 working days, but incorrectly treated these as conflicting information and said she would confirm with a human.

I asked Gemini the same question, and it gave a much better and more complete answer.

The actual information is available here:

[https://bonanzasatrangi.com/pages/shipping-policy](https://bonanzasatrangi.com/pages/shipping-policy)

[https://bonanzasatrangi.com/pages/faqs](https://bonanzasatrangi.com/pages/faqs)

Domestic delivery: 2–3 working days, or 6–8 during sales.

International delivery: 5–7 working days, or 12–15 during sales.

Investigate why Luna missed this information and incorrectly escalated the question.

Improve the existing website reading, information retrieval, page selection and AI reasoning wherever necessary.

Prioritize relevant FAQs, shipping policies, return policies, product information and other important customer support pages rather than unnecessary pages like About Us.

Understand the difference between genuinely conflicting information and different conditions, such as domestic versus international delivery, normal versus sale periods, and discounted versus full-price products.

Luna should confidently answer when reliable information is available. She should only ask for human assistance when necessary.

Also replace the generic suggested questions with intelligent, store-specific questions based on the website Luna has actually studied.

For Bonanza Satrangi, examples could include:

- Can I exchange a discounted dress?
- How long does delivery take during a sale?
- Do you offer cash on delivery?
- Can I exchange an online purchase in-store?
- Can I cancel my order?

Generate relevant questions dynamically for every business. Do not hardcode these examples.

Keep answers natural, helpful, accurate and supported by real sources. Never invent information.

Compare Luna's answers against the actual website and other capable AI assistants where available.

Test several different businesses so that the improvement works universally, not just for Bonanza Satrangi.

First improve the existing system and model before considering more expensive alternatives. Preserve our preview limits, security and cost controls.

Do not redesign the UI, change pricing, redo Shopify integration or work on unrelated features.

Fix the actual answer-quality problem and test it properly. Keep your report short and avoid unnecessary token usage.

## Response snapshot

Improved public page selection, retrieval, conditional reasoning and suggested questions. Tested live against Bonanza Satrangi, Death Wish Coffee and Basecamp, including a second configured provider comparison.

## Outcome

- Impact: Shipping answers include normal and sale timelines for both destinations.
- Tests: 92 focused tests and frontend production build passed.
- Files: Preview service, knowledge selection, evaluation script, tests and interview component.
- Next prompts: None.
- Reflection: Different policy conditions require explicit scope preservation.

## Evaluation notes

- Failure modes observed: False conflicts, missing exceptions, and explicit instruction override in a synthetic page.
- Grader results: Focused tests PASS. Live checks reviewed against public pages.
- Prompt variant: Conditional policy reasoning.
- Next experiment: Monitor live answer quality across additional businesses.
