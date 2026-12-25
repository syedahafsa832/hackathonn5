"""The GraphQL transport returns the shapes the rest of the backend reads."""
import pytest

from src.services import shopify_graphql as gql

SHOP = "test-shop.myshopify.com"


def _node(**over):
    node = {
        "id": "gid://shopify/Order/55", "name": "#1002", "email": "a@b.co",
        "displayFinancialStatus": "PARTIALLY_REFUNDED", "displayFulfillmentStatus": "UNFULFILLED",
        "cancelledAt": None, "paymentGatewayNames": ["manual"],
        "totalPriceSet": {"shopMoney": {"amount": "20.0"}},
        "lineItems": {"nodes": [{"id": "gid://shopify/LineItem/7", "title": "Tee", "quantity": 1,
                                 "unfulfilledQuantity": 1, "variant": {"id": "gid://shopify/ProductVariant/9"}}]},
        "fulfillments": [{"id": "gid://shopify/Fulfillment/3", "status": "SUCCESS", "displayStatus": "IN_TRANSIT",
                          "trackingInfo": [{"number": "Z1", "url": "https://t/Z1", "company": "UPS"}]}],
    }
    node.update(over)
    return node


@pytest.fixture
def replies(monkeypatch):
    queue, sent = [], []

    def fake(shop, token, query, variables=None):
        sent.append((query, variables))
        return queue.pop(0)

    monkeypatch.setattr(gql, "execute", fake)
    return queue, sent


def test_order_is_returned_in_the_shape_callers_read(replies):
    queue, _ = replies
    queue.append({"order": _node()})
    order = gql.call(SHOP, "t", "GET", "orders/55.json")["order"]
    assert order["id"] == 55 and order["order_number"] == 1002
    assert order["financial_status"] == "partially_refunded" and order["fulfillment_status"] is None
    assert order["line_items"][0]["variant_id"] == 9
    package = order["fulfillments"][0]
    assert (package["tracking_number"], package["shipment_status"]) == ("Z1", "in_transit")


def test_name_search_only_returns_the_exact_order(replies):
    queue, sent = replies
    queue.append({"orders": {"nodes": [_node(name="#10021"), _node()], "pageInfo": {}}})
    orders = gql.call(SHOP, "t", "GET", "orders.json?name=%231002&status=any&limit=5")["orders"]
    assert [o["name"] for o in orders] == ["#1002"]
    assert sent[0][1]["query"] == "name:'1002'"


def test_search_input_cannot_add_search_terms(replies):
    queue, sent = replies
    queue.append({"orders": {"nodes": [], "pageInfo": {}}})
    gql.call(SHOP, "t", "GET", "orders.json", {"email": "x' OR email:*"})
    assert sent[0][1]["query"] == "email:'x\\' OR email:*'"


def test_retried_refund_reuses_its_idempotency_key(replies):
    queue, sent = replies
    ok = {"refundCreate": {"refund": {"id": "gid://shopify/Refund/1", "transactions": {"nodes": []}}, "userErrors": []}}
    queue += [ok, ok]
    refund = {"refund": {"note": "n", "transactions": [{"parent_id": 4, "amount": "5.0", "gateway": "manual"}]}}
    for _ in range(2):
        assert gql.call(SHOP, "t", "POST", "orders/55/refunds.json", payload=refund)["refund"]["id"] == 1
    assert sent[0][1]["key"] == sent[1][1]["key"] and "@idempotent" in sent[0][0]


def test_shopify_user_errors_are_failures(replies):
    queue, _ = replies
    queue.append({"orderCancel": {"orderCancelUserErrors": [{"message": "Order has already been cancelled"}]}})
    with pytest.raises(gql.ShopifyAPIError) as error:
        gql.call(SHOP, "t", "POST", "orders/55/cancel.json", payload={"reason": "customer"})
    assert error.value.status == 422


def test_address_change_sends_codes_and_reports_the_requested_country(replies):
    queue, sent = replies
    queue.append({"orderUpdate": {"order": {"shippingAddress": {
        "city": "Austin", "country": "United States", "countryCodeV2": "US"}}, "userErrors": []}})
    result = gql.call(SHOP, "t", "PUT", "orders/55.json", payload={"order": {"shipping_address": {
        "city": "Austin", "country": "US", "province": "Texas"}}})
    assert sent[0][1]["input"]["shippingAddress"]["provinceCode"] == "TX"
    assert result["order"]["shipping_address"]["country"] == "US"


def test_token_is_never_sent_outside_shopify():
    with pytest.raises(Exception):
        gql.execute("evil.example.com", "t", "{ shop { name } }")
