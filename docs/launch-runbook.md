# tResolv first-customer launch runbook

Branch `feat/holiday-launch` in both repos. Nothing here has been deployed or applied.
Do the steps in order. Steps marked **(approval)** change production or cost money.

## 1. Confirm which Shopify app is live

Not verified yet. Local `.env` files hold a client ID ending `dd06b9`; Render may differ.

1. Render → backend service → Environment → `SHOPIFY_CLIENT_ID` (do not reveal the secret).
2. Shopify Dev Dashboard → each of CustomerSupport, tResolv, resolv, lastcustomersupport → Settings → compare the Client ID.
3. On the matching app, open Distribution and note: custom or public.

A custom app can only be installed on the store(s) in one Plus organisation or the single store it was made for.
To onboard unrelated merchants by OAuth you need a public app. Keep the current app for your own testing.

## 2. Deploy **(approval)**

1. Back up the database.
2. Apply `backend/migrations/068_billing_usage_preview.sql`, then `069_shopify_security.sql`.
3. Set on Render:

| Variable | Value / note |
|---|---|
| `SECRET_KEY` | Required. OAuth refuses to start without it. |
| `ENCRYPTION_SECRET` | If it is **not** set today, leave it unset: tokens are encrypted with `SECRET_KEY`, and adding a new value makes stored tokens unreadable. |
| `API_BASE_URL` | Public backend URL, e.g. `https://customer-success-backend.onrender.com` |
| `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` | From the app confirmed in step 1 |
| `SHOPIFY_SCOPES` | Default is `read_products,read_content,read_orders,write_orders,write_draft_orders`. An old value here overrides it. |
| `PREVIEW_ENABLED`, `PREVIEW_MONTHLY_BUDGET_USD` | Interview Luna. Default on, $20. |
| `HOLIDAY_OFFER_ENABLED`, `HOLIDAY_OFFER_ENDS_AT` | Holiday offer switch |
| `SHOPIFY_BILLING_ENABLED` | Leave unset until section 5 is approved |
| `PADDLE_LIVE_ENABLED`, `PADDLE_SHOPIFY_EXCEPTION` | Leave unset |

4. Deploy backend, then dashboard, then website. Website switches: `NEXT_PUBLIC_HOLIDAY_THEME=false` turns the holiday styling off, `NEXT_PUBLIC_HIRE_HERO=false` restores the original hero.
5. App configuration in the Dev Dashboard:
   - Redirect URL: `{API_BASE_URL}/shopify/oauth/callback`
   - Privacy (compliance) webhooks and `app/uninstalled`, `app_subscriptions/update`: `{API_BASE_URL}/api/webhooks/shopify/compliance`
6. Reconnect each test store once, so it gets an expiring token.
7. **IP allowlist:** from the deployed service, connect a test store and import products. A rejected call means Render's outbound ranges (74.220.50.0/24, 74.220.58.0/24) are not covered. This cannot be tested from a laptop.

## 3. Rotate the Shopify client secret **(approval)**

Source: https://shopify.dev/docs/apps/build/authentication-authorization/manage-credentials

1. Dev Dashboard → app → Settings → Credentials → Rotate → Generate new secret. The old one stays active.
2. Render: set `SHOPIFY_CLIENT_SECRET_PREVIOUS` = old secret, `SHOPIFY_CLIENT_SECRET` = new secret. If `SHOPIFY_WEBHOOK_SECRET` equals the old secret, leave it until step 4: Shopify keeps signing webhooks with the oldest unrevoked secret.
3. From a Render shell in `backend/`: `python -m scripts.refresh_shopify_tokens`. Every store must refresh. Fix or reconnect any listed as failed. Stores with old non-expiring tokens must be reconnected.
4. Revoke the old secret in the Dev Dashboard. Set `SHOPIFY_WEBHOOK_SECRET` to the new one if it is in use.
5. Watch logs for `Invalid Shopify webhook signature`, then remove `SHOPIFY_CLIENT_SECRET_PREVIOUS`.

If the secret has leaked, revoke it at once and accept that merchants must reconnect.

## 4. Public app, review and protected data

1. Prepare a second, public app (do not edit or delete the existing ones). Same redirect and webhook URLs.
2. Request protected customer data access (name, email, address) with the reason: answering a customer's order questions.
3. **REST is still used for orders, products and content. Migrate to GraphQL Admin API before submitting**; new public apps must use GraphQL.
4. Listing needs: privacy policy, support email, demo store, screencast of install → import → draft → approval.
5. Registration fee ($19) and submission: your decision. Not paid, not submitted.

## 5. Billing through Shopify App Pricing **(approval)**

1. In the public app, set up app pricing with plans named exactly `Holiday` ($9/month), `Starter` ($19, proposed), `Growth` ($39, proposed). The backend matches on these names.
2. Set `SHOPIFY_APP_HANDLE` and `SHOPIFY_BILLING_ENABLED=true`. For development stores only, also `SHOPIFY_BILLING_ALLOW_TEST=true`.
3. Test on a dev store: subscribe → Upgrade page shows the plan → change plan → cancel → access removed after the next sync.
4. Renewal and cancellation are handled by Shopify. The backend reads the subscription when the merchant opens Upgrade and calls `POST /api/v2/billing/shopify/sync`.
   Verify on a dev store that renewal and `app_subscriptions/update` keep `paid_until` current before charging a real merchant.
5. Remove `SHOPIFY_BILLING_ALLOW_TEST` before real merchants.

Until then the site shows the early-access application (table `early_access_applications`). Check it daily. Take no off-platform payments.

## 6. Privacy requests

`customers/data_request` and `customers/redact` are recorded in `shopify_privacy_requests`, **not fulfilled automatically**, and no alert is sent.
Check weekly; complete each within 30 days and mark it done. `app/uninstalled` and `shop/redact` erase stored Shopify tokens automatically;
on `shop/redact`, also delete that shop's customer data.

## 7. First-customer onboarding checklist

Do this with them on a call.

- [ ] Merchant signs up; trial shows 25 AI replies, no card
- [ ] Shopify connected to the correct `.myshopify.com` store
- [ ] Import finished; spot-check the return and shipping policy text
- [ ] Forwarding address added; only support mail is forwarded (use the filter option for a mixed inbox)
- [ ] Gmail send-only access connected; sender address is theirs
- [ ] AI processing consent ticked by the merchant
- [ ] Reply mode is **Supervised**
- [ ] Merchant sends a test email from their own address about a real test order
- [ ] You read the draft together: facts, tone, tracking link
- [ ] Approve it; reply arrives once, in the same thread
- [ ] Ask for a refund in a second test: it must wait for approval
- [ ] Take over a conversation manually
- [ ] Show remaining conversations and renewal date
- [ ] Agree who checks drafts, how often, and how they reach you
