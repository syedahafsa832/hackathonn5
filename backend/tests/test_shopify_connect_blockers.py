"""A new merchant must be able to connect, and only ever reach their own store."""
import asyncio
from unittest.mock import patch

from src.services import shopify_oauth, shopify_scope_service, shopify_service, shopify_sync, tools


def test_write_scope_satisfies_the_matching_read_scope():
    granted = ["write_products", "write_content", "write_orders"]
    assert shopify_scope_service.missing_scopes(granted, list(shopify_scope_service.REQUIRED_SCOPES)) == []


def test_old_env_scope_list_cannot_drop_a_needed_scope(monkeypatch):
    monkeypatch.setenv("SHOPIFY_SCOPES", "read_products,write_products,customer_read_customers")
    scopes = shopify_oauth.default_scopes().split(",")
    assert {"read_legal_policies", "write_draft_orders", "read_content", "write_products"} <= set(scopes)
    assert "customer_read_customers" not in scopes


def test_undecryptable_token_is_not_sent_to_shopify():
    assert shopify_service.decrypt_token("aes256gcm:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA") == ""


def test_order_lookup_never_uses_a_server_wide_token(monkeypatch):
    service = tools.v3_tools
    monkeypatch.setattr(service, "shop_name", "platform-store", raising=False)
    monkeypatch.setattr(service, "shopify_token", "platform-token", raising=False)
    with patch.object(tools.shopify_graphql, "call") as call:
        result = asyncio.run(service.get_order_status("1001"))
    assert "error" in result and not call.called


def test_sync_uses_the_brands_own_store():
    brand = {"id": "b1", "shopify_domain": "own.myshopify.com"}
    with patch.object(shopify_sync, "supabase_select", return_value=[brand]), \
         patch.object(shopify_sync, "access_token_for", return_value="own-token"), \
         patch.object(shopify_sync.shopify_graphql, "call", return_value={"orders": []}) as call:
        asyncio.run(shopify_sync.shopify_sync_service.sync_all_orders("b1"))
    assert call.call_args.args[:2] == ("own.myshopify.com", "own-token")
