"""Refresh every store's Shopify token with the current SHOPIFY_CLIENT_SECRET.

Run from backend/ during a secret rotation, before revoking the old secret:
    python -m scripts.refresh_shopify_tokens
Prints counts and brand ids only, never tokens.
"""
from src.services.shopify_tokens import refresh_all

refreshed, failed = refresh_all()
print(f"refreshed={refreshed} failed={len(failed)}")
for brand_id in failed:
    print(f"failed brand_id={brand_id}")
