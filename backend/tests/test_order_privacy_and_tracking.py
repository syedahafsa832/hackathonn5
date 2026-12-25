import asyncio, inspect, os, sys
from unittest.mock import MagicMock, patch

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("SUPABASE_URL", "http://localhost")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test")

from src.agent import customer_success_agent as agent_module  # noqa: E402
from src.services.tools import V3Tools  # noqa: E402
from src.services.tracking_service import resolve_aftership_api_key  # noqa: E402


def test_orders_by_email_never_uses_an_address_from_the_message_text():
    source = inspect.getsource(agent_module)
    block = source[source.index('"All my orders" is only ever'):source.index('tool_results["orders_by_email"] =')]
    assert 'customer_info.get("channel") != "chat"' in block
    assert "email_match" not in block


def _lookup(order, email="a@b.co"):
    response = MagicMock(status_code=200)
    response.json.return_value = {"orders": [order]}
    with patch("requests.get", return_value=response):
        return asyncio.new_event_loop().run_until_complete(V3Tools().get_order_status(
            "1001", shop_domain="x.myshopify.com", access_token="t", customer_email=email))


def _order(status, fulfillments):
    return {"order_number": 1001, "email": "a@b.co", "fulfillment_status": status,
            "financial_status": "paid", "line_items": [], "fulfillments": fulfillments}


def _package(number, state=None):
    return {"tracking_number": number, "tracking_url": number and f"https://t.example/{number}",
            "tracking_company": number and "DHL", "shipment_status": state}


@pytest.mark.parametrize("status,packages,expected", [
    (None, [], "unfulfilled"),
    ("fulfilled", [_package("A1", "in_transit")], "fulfilled"),
    ("fulfilled", [_package("A1", "delivered")], "fulfilled"),
    ("partial", [_package("A1", "in_transit")], "partial"),
    ("fulfilled", [_package("A1"), _package("B2")], "fulfilled"),
    ("fulfilled", [_package(None)], "fulfilled"),
])
def test_tracking_reports_only_what_shopify_has(status, packages, expected):
    result = _lookup(_order(status, packages))
    assert result["status"] == expected
    assert [f["tracking_number"] for f in result["fulfillments"]] == [p["tracking_number"] for p in packages]
    assert result["tracking_url"] == (packages[0]["tracking_url"] if packages else None)


def test_wrong_email_gets_no_order_details():
    result = _lookup(_order("fulfilled", [_package("A1")]), email="other@b.co")
    assert "fulfillments" not in result and result["ownership_mismatch"] is True


def test_each_merchant_uses_its_own_tracking_key(monkeypatch):
    from src.services import tracking_service
    monkeypatch.setattr(tracking_service, "PLATFORM_AFTERSHIP_API_KEY", None)
    assert resolve_aftership_api_key({}) is None
    assert resolve_aftership_api_key({"aftership_api_key": "merchant-a"}) == "merchant-a"
