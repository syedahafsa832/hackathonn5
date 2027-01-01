---
id: 63
title: Luna Conflicts Dates And Release
stage: general
date: 2027-01-01
surface: agent
model: claude-opus-5-6
feature: interview-luna
branch: fix/interview-luna-live
user: syedahafsa832
command: implementation and release
labels: [preview, contradictions, dates, crawler-security, mascot, deployment]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
 - backend/src/services/preview_service.py
 - backend/src/services/preview_knowledge.py
 - backend/tests/test_interview_quality.py
 - resolv-site/components/InterviewRoom.jsx (tResolv repository)
 - resolv-site/app/globals.css (tResolv repository)
tests:
 - backend/tests/test_interview_preview.py
 - backend/tests/test_interview_quality.py
 - Next.js production build
---

## Prompt

commit and push all

Great progress. Now finish the remaining issues and make Interview Luna production-ready.
The exact question from my previous screenshot was:
"I ordered two caps from CAPS Apparel, but only one arrived. Does that mean you've lost my other cap?"
Luna previously failed to answer this question. Test it again against CAPS' actual FAQ.
Also fix the following:

* When two policies genuinely contradict each other, explain the difference instead of guessing. Distinguish conflicting information from policies that apply under different conditions.
* Make sure Luna includes important exceptions, deadlines and eligibility conditions.
* Make her answers friendly, helpful and concise, like an experienced human support employee.
* Never invent delivery dates, refund eligibility or order information.
* Check that her animations look natural on desktop and mobile.
* Verify that external help-centre crawling is secure and cannot access private or internal URLs.

Test these specific CAPS questions multiple times:

1. I ordered two caps but only received one. Is my other cap missing?
2. My Christmas gift arrived on December 20. I ordered it on December 10. Can I return it on January 25?
3. I ordered a black Wool Fisherman Beanie three weeks ago, but my tracking hasn't updated. Can you help?
4. Can I cancel my order after placing it?
5. Will I have to pay import duties?

Review all previous uncommitted Luna changes, avoid overwriting unrelated work, run all relevant tests, commit and push the verified fixes, and deploy through our existing production workflow.
Make sure previously cached store research does not prevent users from receiving the improved answers.
After deployment, test https://tresolv.online/interview?url=capsapparel.com directly in production.
Preserve our existing Cloudflare infrastructure, security, spending controls and ten-question limit. Do not purchase anything or bypass website security restrictions.
Give me the actual production answers, deployment status and any remaining limitations. Do not report success based only on local tests.
CAPS is a real potential paying customer, and we need to record their personalized demonstration as soon as the live experience is ready.

## Response

Contradictory return windows and charges are found in code and given to the model with the result for the customer's dates. Calendar arithmetic is done in code. Part-delivered and overdue orders get their own guidance. Ranges must come from a cited page. Help-centre redirects may not leave the help centre, feed links must be https, and IPv6 forms carrying private IPv4 addresses are refused. Interviews opened before the upgrade are re-read once. A brief provider failure is retried once. The page labels policy conflicts and keeps Luna visible on phones.
