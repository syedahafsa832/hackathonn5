---
id: 64
title: Open Luna Interview Limit
stage: general
date: 2027-01-01
surface: agent
model: claude-opus-5-6
feature: interview-luna
branch: fix/interview-luna-visitor-limit
user: syedahafsa832
command: raise limit and release
labels: [preview, limits, deployment]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
 - backend/src/services/preview_service.py
tests:
 - backend/tests/test_interview_preview.py
 - backend/tests/test_interview_quality.py
---

## Prompt

open it uppppp

(Attached screenshot: "Luna's interview slots are full" for luisa-paixao.com.)

## Response

The visitor had used all three interviews allowed per connection per day. Raised the
per-connection caps from 3 to 20 interviews and from 30 to 100 questions a day.
Unchanged: 100 interviews a day in total, ten questions per interview, $20 a month.

## Outcome

119 preview tests pass.
