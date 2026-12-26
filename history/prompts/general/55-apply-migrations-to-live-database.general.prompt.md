---
id: 55
title: Apply migrations to live database
stage: general
date: 2026-12-26
surface: agent
model: claude-sonnet-5-6
feature: none
branch: feat/holiday-launch
user: syedahafsa832
command: none
labels: ["database", "migrations", "supabase"]
links:
  spec: null
  ticket: null
  adr: null
  pr: null
files:
 - docs/launch-runbook.md
tests:
 - rolled-back SQL checks of usage functions
 - interview and early-access routes against the live database
---

## Prompt

i have puuted all the updated envs in /backend folder and connected real database the database name is Subbase, and my account, Syeda Hafsa, is connected. The project name is Customer Support, so you can do all those migrations there. I also put in the env file. It's named "hackathon env"  in the backend folder.

## Response snapshot

Applied migrations 068, 069 and 070 to Customer_support (jnistnazancykmczbpeq). Verified permissions, functions and unchanged row counts; ran Interview Luna and early access against it and removed the test rows. Nothing deployed.

## Outcome

- ✅ Impact: database is ready for the new backend.
- 🧪 Tests: database checks and live persistence checks passed.
- 📁 Files: runbook updated.
- 🔁 Next prompts: deploy approval, or two-merchant onboarding.
- 🧠 Reflection: the database is production; test data was removed after use.

## Evaluation notes (flywheel)

- Failure modes observed: none.
- Graders run and results (PASS/FAIL): database checks PASS.
- Prompt variant (if applicable): none
- Next experiment (smallest change to try): onboard one test merchant end to end.
