"""
Shopify GraphQL Admin API transport.

Callers still speak the shapes they already parse ("orders/123.json" and the
fields that came back from REST); every call is carried out with GraphQL.
`call()` is the only way this backend reads or changes Shopify admin data.
"""
import hashlib
import json
import logging
import os
import time
from typing import Any, Dict, List, Optional
from urllib.parse import parse_qsl, urlsplit

import requests

from src.lib.shop_domain import normalize_shop_domain

logger = logging.getLogger(__name__)

API_VERSION = os.getenv("SHOPIFY_GRAPHQL_VERSION", "2026-10")


class ShopifyAPIError(Exception):
    """status follows HTTP meaning so callers can map it to their own errors."""

    def __init__(self, message: str, status: int = 400, scope: bool = False):
        super().__init__(message)
        self.status = status
        self.scope = scope


def execute(shop: str, token: str, query: str, variables: Optional[dict] = None) -> Dict[str, Any]:
    shop = normalize_shop_domain(shop)  # a token only ever goes to *.myshopify.com
    resp = requests.post(
        f"https://{shop}/admin/api/{API_VERSION}/graphql.json",
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        json={"query": query, "variables": variables or {}},
        timeout=30,
        allow_redirects=False,
    )
    if resp.status_code != 200:
        raise ShopifyAPIError(f"Shopify returned HTTP {resp.status_code}", resp.status_code, resp.status_code == 403)
    body = resp.json()
    errors = body.get("errors")
    if errors:
        codes = {(e.get("extensions") or {}).get("code") for e in errors if isinstance(e, dict)}
        if "THROTTLED" in codes:
            raise ShopifyAPIError("Rate limited by Shopify", 429)
        if "ACCESS_DENIED" in codes:
            raise ShopifyAPIError(_messages(errors), 403, scope=True)
        raise ShopifyAPIError(_messages(errors), 400)
    return body.get("data") or {}


def _messages(errors) -> str:
    return "; ".join(str(e.get("message", e)) if isinstance(e, dict) else str(e) for e in errors)[:500]


def _checked(payload: Optional[dict], key: str = "userErrors") -> dict:
    payload = payload or {}
    if payload.get(key):
        raise ShopifyAPIError(_messages(payload[key]), 422)
    return payload


def _gid(kind: str, value) -> str:
    value = str(value)
    return value if value.startswith("gid://") else f"gid://shopify/{kind}/{value}"


def _id(node: Optional[dict]) -> Optional[int]:
    gid = (node or {}).get("id")
    if not gid:
        return None
    tail = str(gid).rsplit("/", 1)[-1].split("?")[0]
    return int(tail) if tail.isdigit() else tail


def _money(node: Optional[dict]) -> Optional[str]:
    return ((node or {}).get("shopMoney") or {}).get("amount")


def _lower(value: Optional[str]) -> Optional[str]:
    return value.lower() if value else None


def _search_value(value: str) -> str:
    return "'" + str(value).replace("\\", "\\\\").replace("'", "\\'") + "'"


def _nodes(connection: Optional[dict]) -> List[dict]:
    return (connection or {}).get("nodes") or []


# ── Orders ───────────────────────────────────────────────────────────────

_ADDRESS = "firstName lastName name address1 address2 city province provinceCode country countryCodeV2 zip phone"

_ORDER = """
id name email phone note tags createdAt updatedAt cancelledAt cancelReason
displayFinancialStatus displayFulfillmentStatus currencyCode paymentGatewayNames
totalPriceSet { shopMoney { amount } }
shippingAddress { %(address)s }
billingAddress { %(address)s }
lineItems(first: 100) { nodes {
  id title name variantTitle sku quantity unfulfilledQuantity requiresShipping
  originalUnitPriceSet { shopMoney { amount } }
  product { id } variant { id }
} }
fulfillments(first: 20) {
  id status displayStatus createdAt updatedAt estimatedDeliveryAt deliveredAt
  trackingInfo { number url company }
  fulfillmentLineItems(first: 100) { nodes { quantity lineItem { id title variantTitle sku } } }
  events(first: 20, sortKey: HAPPENED_AT, reverse: true) { nodes { status happenedAt city message } }
}
refunds(first: 20) { id note createdAt transactions(first: 20) { nodes { id kind status amountSet { shopMoney { amount } } } } }
""" % {"address": _ADDRESS}

_SHIPMENT_STATUS = {
    "ATTEMPTED_DELIVERY": "attempted_delivery", "CONFIRMED": "confirmed", "DELAYED": "delayed",
    "DELIVERED": "delivered", "FAILURE": "failure", "IN_TRANSIT": "in_transit",
    "LABEL_PRINTED": "label_printed", "LABEL_PURCHASED": "label_purchased",
    "OUT_FOR_DELIVERY": "out_for_delivery", "PICKED_UP": "picked_up",
    "READY_FOR_PICKUP": "ready_for_pickup", "NOT_DELIVERED": "failure",
}
_FULFILLMENT_STATUS = {"FULFILLED": "fulfilled", "PARTIALLY_FULFILLED": "partial", "RESTOCKED": "restocked"}


def _address(node: Optional[dict]) -> Optional[dict]:
    if not node:
        return None
    return {
        "first_name": node.get("firstName"), "last_name": node.get("lastName"), "name": node.get("name"),
        "address1": node.get("address1"), "address2": node.get("address2"), "city": node.get("city"),
        "province": node.get("province"), "province_code": node.get("provinceCode"),
        "country": node.get("country"), "country_code": node.get("countryCodeV2"),
        "zip": node.get("zip"), "phone": node.get("phone"),
    }


def _refund(node: dict) -> dict:
    return {
        "id": _id(node), "note": node.get("note"), "created_at": node.get("createdAt"),
        "transactions": [_transaction(t) for t in _nodes(node.get("transactions"))],
    }


def _transaction(node: dict) -> dict:
    return {
        "id": _id(node), "kind": _lower(node.get("kind")), "status": _lower(node.get("status")),
        "gateway": node.get("gateway"), "amount": _money(node.get("amountSet")),
    }


def _fulfillment(node: dict) -> dict:
    tracking = node.get("trackingInfo") or []
    first = tracking[0] if tracking else {}
    return {
        "id": _id(node),
        "status": _lower(node.get("status")),
        "shipment_status": _SHIPMENT_STATUS.get(node.get("displayStatus")),
        "tracking_company": first.get("company"),
        "tracking_number": first.get("number"),
        "tracking_numbers": [t["number"] for t in tracking if t.get("number")],
        "tracking_url": first.get("url"),
        "tracking_urls": [t["url"] for t in tracking if t.get("url")],
        "created_at": node.get("createdAt"), "updated_at": node.get("updatedAt"),
        "estimated_delivery_at": node.get("estimatedDeliveryAt"), "delivered_at": node.get("deliveredAt"),
        "events": [
            {"status": _lower(e.get("status")), "happened_at": e.get("happenedAt"),
             "city": e.get("city"), "message": e.get("message")}
            for e in _nodes(node.get("events"))
        ],
        "line_items": [
            {"id": _id(li.get("lineItem")), "title": (li.get("lineItem") or {}).get("title"),
             "variant_title": (li.get("lineItem") or {}).get("variantTitle"),
             "sku": (li.get("lineItem") or {}).get("sku"), "quantity": li.get("quantity")}
            for li in _nodes(node.get("fulfillmentLineItems"))
        ],
    }


def _order(node: dict) -> dict:
    name = node.get("name") or ""
    digits = "".join(ch for ch in name if ch.isdigit())
    # The Customer object needs read_customers; the order's own contact data does not.
    customer = node.get("billingAddress") or node.get("shippingAddress") or {}
    gateways = node.get("paymentGatewayNames") or []
    line_items = []
    for li in _nodes(node.get("lineItems")):
        quantity, unfulfilled = li.get("quantity") or 0, li.get("unfulfilledQuantity")
        status = None
        if unfulfilled == 0 and quantity:
            status = "fulfilled"
        elif unfulfilled is not None and unfulfilled < quantity:
            status = "partial"
        line_items.append({
            "id": _id(li), "title": li.get("title"), "name": li.get("name"),
            "variant_title": li.get("variantTitle"), "sku": li.get("sku"), "quantity": quantity,
            "price": _money(li.get("originalUnitPriceSet")), "product_id": _id(li.get("product")),
            "variant_id": _id(li.get("variant")), "requires_shipping": li.get("requiresShipping"),
            "fulfillment_status": status,
        })
    return {
        "id": _id(node), "name": name, "order_number": int(digits) if digits else None,
        "email": node.get("email"), "contact_email": node.get("email"), "phone": node.get("phone"),
        "note": node.get("note"), "tags": ", ".join(node.get("tags") or []),
        "created_at": node.get("createdAt"), "updated_at": node.get("updatedAt"),
        "cancelled_at": node.get("cancelledAt"), "cancel_reason": _lower(node.get("cancelReason")),
        "financial_status": _lower(node.get("displayFinancialStatus")),
        "fulfillment_status": _FULFILLMENT_STATUS.get(node.get("displayFulfillmentStatus")),
        "currency": node.get("currencyCode"), "gateway": gateways[0] if gateways else None,
        "total_price": _money(node.get("totalPriceSet")),
        "customer": {
            "first_name": customer.get("firstName"), "last_name": customer.get("lastName"),
            "email": node.get("email"),
        },
        "shipping_address": _address(node.get("shippingAddress")),
        "billing_address": _address(node.get("billingAddress")),
        "line_items": line_items,
        "fulfillments": [_fulfillment(f) for f in node.get("fulfillments") or []],
        "refunds": [_refund(r) for r in node.get("refunds") or []],
    }


def _order_by_id(shop, token, order_id) -> dict:
    node = execute(shop, token, "query($id: ID!) { order(id: $id) { %s } }" % _ORDER,
                   {"id": _gid("Order", order_id)}).get("order")
    if not node:
        raise ShopifyAPIError("Order not found", 404)
    return _order(node)


def _list_orders(shop, token, params: dict) -> List[dict]:
    terms = []
    if params.get("name"):
        terms.append(f"name:{_search_value(str(params['name']).lstrip('#'))}")
    if params.get("email"):
        terms.append(f"email:{_search_value(params['email'])}")
    status = params.get("status")
    if status in ("open", "closed", "cancelled"):
        terms.append(f"status:{status}")
    limit = min(int(params.get("limit") or 50), 250)
    query = """query($first: Int!, $query: String, $after: String) {
      orders(first: $first, query: $query, after: $after, sortKey: CREATED_AT, reverse: true) {
        nodes { %s } pageInfo { hasNextPage endCursor } } }""" % _ORDER
    orders, after = [], None
    while len(orders) < limit:
        page = execute(shop, token, query,
                       {"first": min(limit - len(orders), 25), "query": " AND ".join(terms) or None, "after": after})
        connection = page.get("orders") or {}
        orders += [_order(n) for n in _nodes(connection)]
        info = connection.get("pageInfo") or {}
        if not info.get("hasNextPage"):
            break
        after = info.get("endCursor")
    # Shopify's search is fuzzy; an order number or email must match exactly.
    if params.get("name"):
        wanted = str(params["name"]).lstrip("#").lower()
        orders = [o for o in orders if o["name"].lstrip("#").lower() == wanted]
    if params.get("email"):
        wanted = params["email"].lower()
        orders = [o for o in orders if (o.get("email") or "").lower() == wanted]
    return orders


# ── Order changes ────────────────────────────────────────────────────────

def _create_refund(shop, token, order_id, payload: dict) -> dict:
    order_gid = _gid("Order", order_id)
    refund_input: Dict[str, Any] = {
        "orderId": order_gid, "note": payload.get("note"), "notify": bool(payload.get("notify")),
    }
    if (payload.get("shipping") or {}).get("full_refund"):
        refund_input["shipping"] = {"fullRefund": True}
    transactions = []
    for t in payload.get("transactions") or []:
        item = {"orderId": order_gid, "kind": "REFUND", "amount": str(t["amount"]), "gateway": t.get("gateway") or "manual"}
        if t.get("parent_id"):
            item["parentId"] = _gid("OrderTransaction", t["parent_id"])
        transactions.append(item)
    if transactions:
        refund_input["transactions"] = transactions
    # Same order, note and amounts → same key, so a retry cannot refund twice.
    key = hashlib.sha256(json.dumps(refund_input, sort_keys=True).encode()).hexdigest()[:48]
    data = execute(shop, token, """mutation($input: RefundInput!, $key: String!) {
      refundCreate(input: $input) @idempotent(key: $key) {
        refund { id note createdAt transactions(first: 20) { nodes { id kind status gateway amountSet { shopMoney { amount } } } } }
        userErrors { field message } } }""", {"input": refund_input, "key": key})
    result = _checked(data.get("refundCreate"))
    if not result.get("refund"):
        raise ShopifyAPIError("Shopify did not create the refund", 422)
    return {"refund": _refund(result["refund"])}


_CANCEL_REASONS = {"customer": "CUSTOMER", "fraud": "FRAUD", "inventory": "INVENTORY", "declined": "DECLINED"}


def _cancel(shop, token, order_id, payload: dict) -> dict:
    data = execute(shop, token, """mutation($id: ID!, $reason: OrderCancelReason!, $notify: Boolean, $restock: Boolean!) {
      orderCancel(orderId: $id, reason: $reason, notifyCustomer: $notify, restock: $restock) {
        job { id } orderCancelUserErrors { field message } } }""", {
        "id": _gid("Order", order_id),
        "reason": _CANCEL_REASONS.get(str(payload.get("reason")).lower(), "OTHER"),
        "notify": bool(payload.get("email")),
        "restock": bool(payload.get("restock")),
    })
    _checked(data.get("orderCancel"), "orderCancelUserErrors")
    order = _order_by_id(shop, token, order_id)
    for _ in range(10):  # cancellation runs as a background job
        if order.get("cancelled_at"):
            break
        time.sleep(1)
        order = _order_by_id(shop, token, order_id)
    return {"order": order}


def _reopen(shop, token, order_id) -> dict:
    data = execute(shop, token, """mutation($input: OrderOpenInput!) {
      orderOpen(input: $input) { order { id } userErrors { field message } } }""",
                   {"input": {"id": _gid("Order", order_id)}})
    _checked(data.get("orderOpen"))
    return {"order": _order_by_id(shop, token, order_id)}


_COUNTRY_CODES = {
    "united states": "US", "united states of america": "US", "usa": "US", "canada": "CA",
    "united kingdom": "GB", "uk": "GB", "australia": "AU", "new zealand": "NZ", "ireland": "IE",
    "germany": "DE", "france": "FR", "spain": "ES", "italy": "IT", "netherlands": "NL",
    "belgium": "BE", "sweden": "SE", "norway": "NO", "denmark": "DK", "finland": "FI",
    "switzerland": "CH", "austria": "AT", "portugal": "PT", "poland": "PL", "india": "IN",
    "pakistan": "PK", "united arab emirates": "AE", "uae": "AE", "saudi arabia": "SA",
    "singapore": "SG", "japan": "JP", "south africa": "ZA", "mexico": "MX", "brazil": "BR",
}


_PROVINCE_CODES = dict(item.rsplit(" ", 1) for item in (
    "alabama AL,alaska AK,arizona AZ,arkansas AR,"
    "california CA,colorado CO,connecticut CT,delaware DE,"
    "district of columbia DC,florida FL,georgia GA,hawaii HI,"
    "idaho ID,illinois IL,indiana IN,iowa IA,"
    "kansas KS,kentucky KY,louisiana LA,maine ME,"
    "maryland MD,massachusetts MA,michigan MI,minnesota MN,"
    "mississippi MS,missouri MO,montana MT,nebraska NE,"
    "nevada NV,new hampshire NH,new jersey NJ,new mexico NM,"
    "new york NY,north carolina NC,north dakota ND,ohio OH,"
    "oklahoma OK,oregon OR,pennsylvania PA,rhode island RI,"
    "south carolina SC,south dakota SD,tennessee TN,texas TX,"
    "utah UT,vermont VT,virginia VA,washington WA,"
    "west virginia WV,wisconsin WI,wyoming WY,alberta AB,"
    "british columbia BC,manitoba MB,new brunswick NB,newfoundland and labrador NL,"
    "nova scotia NS,ontario ON,prince edward island PE,quebec QC,"
    "saskatchewan SK,"
).strip(",").split(","))


def _update_address(shop, token, order_id, address: dict) -> dict:
    country = (address.get("country_code") or address.get("country") or "").strip()
    code = country.upper() if len(country) == 2 else _COUNTRY_CODES.get(country.lower())
    if country and not code:
        raise ShopifyAPIError("Unrecognised country; update this address in Shopify admin.", 422)
    mailing = {
        "firstName": address.get("first_name"), "lastName": address.get("last_name"),
        "address1": address.get("address1"), "address2": address.get("address2"),
        "city": address.get("city"), "zip": address.get("zip"), "phone": address.get("phone") or None,
        "countryCode": code,
    }
    province = (address.get("province_code") or address.get("province") or "").strip()
    province = _PROVINCE_CODES.get(province.lower(), province)
    if province:
        if len(province) > 3:
            raise ShopifyAPIError("Use the state or province code (for example NY) to update this address.", 422)
        mailing["provinceCode"] = province.upper()
    mailing = {k: v for k, v in mailing.items() if v is not None}
    data = execute(shop, token, """mutation($input: OrderInput!) {
      orderUpdate(input: $input) { order { id shippingAddress { %s } } userErrors { field message } } }""" % _ADDRESS,
                   {"input": {"id": _gid("Order", order_id), "shippingAddress": mailing}})
    result = _checked(data.get("orderUpdate"))
    returned = _address((result.get("order") or {}).get("shippingAddress")) or {}
    # Report the country the way it was asked for when Shopify stored that country.
    if code and returned.get("country_code") == code:
        returned["country"] = address.get("country") or returned.get("country")
    return {"order": {"id": order_id, "shipping_address": returned}}


# ── Draft orders (exchanges) ─────────────────────────────────────────────

_DRAFT = "id name status totalPriceSet { shopMoney { amount } } invoiceUrl order { id }"


def _draft(node: dict) -> dict:
    return {
        "id": _id(node), "name": node.get("name"), "status": _lower(node.get("status")),
        "total_price": _money(node.get("totalPriceSet")), "invoice_url": node.get("invoiceUrl"),
        "order_id": _id(node.get("order")),
    }


def _create_draft(shop, token, draft: dict) -> dict:
    draft_input: Dict[str, Any] = {
        "email": draft.get("email"), "note": draft.get("note"),
        "useCustomerDefaultAddress": bool(draft.get("use_customer_default_address")),
        "lineItems": [{"variantId": _gid("ProductVariant", li["variant_id"]), "quantity": int(li.get("quantity") or 1)}
                      for li in draft.get("line_items") or []],
    }
    discount = draft.get("applied_discount")
    if discount:
        draft_input["appliedDiscount"] = {
            "description": discount.get("description"),
            "value": float(discount.get("value") or 0),
            "valueType": "PERCENTAGE" if discount.get("value_type") == "percentage" else "FIXED_AMOUNT",
        }
    data = execute(shop, token, """mutation($input: DraftOrderInput!) {
      draftOrderCreate(input: $input) { draftOrder { %s } userErrors { field message } } }""" % _DRAFT,
                   {"input": draft_input})
    result = _checked(data.get("draftOrderCreate"))
    if not result.get("draftOrder"):
        raise ShopifyAPIError("Shopify did not create the draft order", 422)
    return {"draft_order": _draft(result["draftOrder"])}


def _complete_draft(shop, token, draft_id) -> dict:
    data = execute(shop, token, """mutation($id: ID!) {
      draftOrderComplete(id: $id) { draftOrder { %s } userErrors { field message } } }""" % _DRAFT,
                   {"id": _gid("DraftOrder", draft_id)})
    return {"draft_order": _draft(_checked(data.get("draftOrderComplete")).get("draftOrder") or {})}


def _send_invoice(shop, token, draft_id) -> dict:
    data = execute(shop, token, """mutation($id: ID!) {
      draftOrderInvoiceSend(id: $id) { draftOrder { id } userErrors { field message } } }""",
                   {"id": _gid("DraftOrder", draft_id)})
    _checked(data.get("draftOrderInvoiceSend"))
    return {"draft_order_invoice": {}}


# ── Catalog, content and shop ────────────────────────────────────────────

_PRODUCT = """
id title handle descriptionHtml productType vendor status tags createdAt updatedAt
options { name position values }
variants(first: 100) { nodes {
  id title price sku inventoryQuantity selectedOptions { value }
  inventoryItem { id tracked } } }
featuredMedia { preview { image { url altText } } }
media(first: 10) { nodes { preview { image { url altText } } } }
"""


def _image(node: Optional[dict]) -> Optional[dict]:
    image = ((node or {}).get("preview") or {}).get("image")
    return {"src": image.get("url"), "alt": image.get("altText")} if image else None


def _product(node: dict) -> dict:
    product_id = _id(node)
    variants = []
    for v in _nodes(node.get("variants")):
        options = [o.get("value") for o in v.get("selectedOptions") or []] + [None, None, None]
        item = v.get("inventoryItem") or {}
        variants.append({
            "id": _id(v), "product_id": product_id, "title": v.get("title"), "price": v.get("price"),
            "sku": v.get("sku"), "inventory_quantity": v.get("inventoryQuantity"),
            "inventory_item_id": _id(item), "inventory_management": "shopify" if item.get("tracked") else None,
            "option1": options[0], "option2": options[1], "option3": options[2],
        })
    images = [i for i in (_image(m) for m in _nodes(node.get("media"))) if i]
    return {
        "id": product_id, "title": node.get("title"), "handle": node.get("handle"),
        "body_html": node.get("descriptionHtml"), "product_type": node.get("productType"),
        "vendor": node.get("vendor"), "status": _lower(node.get("status")),
        "tags": ", ".join(node.get("tags") or []), "created_at": node.get("createdAt"),
        "updated_at": node.get("updatedAt"), "options": node.get("options") or [],
        "variants": variants, "images": images, "image": _image(node.get("featuredMedia")),
    }


def _list_products(shop, token, params: dict) -> List[dict]:
    terms = []
    if params.get("title"):
        terms.append(f"title:{_search_value(params['title'])}")
    if params.get("status"):
        terms.append(f"status:{params['status']}")
    limit = int(params.get("limit") or 50)
    query = """query($first: Int!, $query: String, $after: String) {
      products(first: $first, query: $query, after: $after) {
        nodes { %s } pageInfo { hasNextPage endCursor } } }""" % _PRODUCT
    products, after = [], None
    while len(products) < limit:
        page = execute(shop, token, query,
                       {"first": min(limit - len(products), 25), "query": " AND ".join(terms) or None, "after": after})
        connection = page.get("products") or {}
        products += [_product(n) for n in _nodes(connection)]
        info = connection.get("pageInfo") or {}
        if not info.get("hasNextPage"):
            break
        after = info.get("endCursor")
    return products


def _collections(shop, token, kind: str) -> List[dict]:
    data = execute(shop, token, """query($query: String) { collections(first: 100, query: $query) {
      nodes { id title handle descriptionHtml } } }""", {"query": f"collection_type:{kind}"})
    return [{"id": _id(c), "title": c.get("title"), "handle": c.get("handle"), "body_html": c.get("descriptionHtml")}
            for c in _nodes(data.get("collections"))]


def _collects(shop, token, product_id) -> List[dict]:
    data = execute(shop, token, "query($id: ID!) { product(id: $id) { collections(first: 100) { nodes { id } } } }",
                   {"id": _gid("Product", product_id)})
    return [{"collection_id": _id(c), "product_id": int(product_id)}
            for c in _nodes((data.get("product") or {}).get("collections"))]


def _shop(shop, token) -> dict:
    s = execute(shop, token, """{ shop { name email contactEmail myshopifyDomain currencyCode
      primaryDomain { host } plan { publicDisplayName } shopAddress { country } } }""").get("shop") or {}
    return {
        "name": s.get("name"), "email": s.get("email"), "customer_email": s.get("contactEmail"),
        "myshopify_domain": s.get("myshopifyDomain"), "currency": s.get("currencyCode"),
        "domain": (s.get("primaryDomain") or {}).get("host"),
        "plan_name": (s.get("plan") or {}).get("publicDisplayName"),
        "country_name": (s.get("shopAddress") or {}).get("country"),
    }


def _policies(shop, token) -> List[dict]:
    data = execute(shop, token, "{ shop { shopPolicies { type title body url } } }")
    return [{"title": p.get("title"), "body": p.get("body"), "url": p.get("url"),
             "handle": (p.get("type") or "").lower().replace("_", "-")}
            for p in (data.get("shop") or {}).get("shopPolicies") or []]


def _pages(shop, token, limit: int) -> List[dict]:
    data = execute(shop, token, """query($first: Int!) { pages(first: $first) {
      nodes { id title handle body publishedAt } } }""", {"first": min(limit, 100)})
    return [{"id": _id(p), "title": p.get("title"), "handle": p.get("handle"),
             "body_html": p.get("body"), "published_at": p.get("publishedAt")}
            for p in _nodes(data.get("pages"))]


def _inventory_levels(shop, token, item_ids: str) -> List[dict]:
    ids = [_gid("InventoryItem", i) for i in str(item_ids).split(",") if i]
    data = execute(shop, token, """query($ids: [ID!]!) { nodes(ids: $ids) { ... on InventoryItem {
      id inventoryLevels(first: 20) { nodes { quantities(names: ["available"]) { quantity } } } } } }""", {"ids": ids})
    levels = []
    for item in data.get("nodes") or []:
        for level in _nodes((item or {}).get("inventoryLevels")):
            quantities = level.get("quantities") or []
            levels.append({"inventory_item_id": _id(item),
                           "available": quantities[0].get("quantity") if quantities else None})
    return levels


def access_scopes(shop: str, token: str) -> List[str]:
    data = execute(shop, token, "{ currentAppInstallation { accessScopes { handle } } }")
    return sorted(s["handle"] for s in (data.get("currentAppInstallation") or {}).get("accessScopes") or [])


# ── Router ───────────────────────────────────────────────────────────────

def call(shop: str, token: str, method: str, endpoint: str,
         params: Optional[dict] = None, payload: Optional[dict] = None) -> Dict[str, Any]:
    """Run one Admin operation. `endpoint` names it the way callers already do."""
    parts = urlsplit(endpoint)
    params = {**dict(parse_qsl(parts.query)), **(params or {})}
    path = parts.path.strip("/")
    if path.endswith(".json"):
        path = path[:-5]
    seg = path.split("/")
    payload = payload or {}
    resource, key = seg[0], (method.upper(), len(seg))

    if resource == "orders":
        if key == ("GET", 1):
            return {"orders": _list_orders(shop, token, params)}
        if path == "orders/count":
            return {"count": (execute(shop, token, "{ ordersCount { count } }").get("ordersCount") or {}).get("count")}
        if key == ("GET", 2):
            return {"order": _order_by_id(shop, token, seg[1])}
        if key == ("PUT", 2):
            return _update_address(shop, token, seg[1], (payload.get("order") or {}).get("shipping_address") or {})
        if key == ("GET", 3) and seg[2] == "refunds":
            return {"refunds": _order_by_id(shop, token, seg[1])["refunds"]}
        if key == ("GET", 3) and seg[2] == "transactions":
            data = execute(shop, token, """query($id: ID!) { order(id: $id) { transactions(first: 100) {
              id kind status gateway amountSet { shopMoney { amount } } } } }""", {"id": _gid("Order", seg[1])})
            return {"transactions": [_transaction(t) for t in (data.get("order") or {}).get("transactions") or []]}
        if key == ("POST", 3) and seg[2] == "refunds":
            return _create_refund(shop, token, seg[1], payload.get("refund") or {})
        if key == ("POST", 3) and seg[2] == "cancel":
            return _cancel(shop, token, seg[1], payload)
        if key == ("POST", 3) and seg[2] == "reopen":
            return _reopen(shop, token, seg[1])
    elif resource == "draft_orders":
        if key == ("POST", 1):
            return _create_draft(shop, token, payload.get("draft_order") or {})
        if key == ("POST", 3) and seg[2] == "complete":
            return _complete_draft(shop, token, seg[1])
        if key == ("POST", 3) and seg[2] == "send_invoice":
            return _send_invoice(shop, token, seg[1])
    elif method.upper() == "GET":
        if path == "shop":
            return {"shop": _shop(shop, token)}
        if path == "products":
            return {"products": _list_products(shop, token, params)}
        if path == "products/count":
            return {"count": (execute(shop, token, "{ productsCount { count } }").get("productsCount") or {}).get("count")}
        if resource == "products" and len(seg) == 2:
            node = execute(shop, token, "query($id: ID!) { product(id: $id) { %s } }" % _PRODUCT,
                           {"id": _gid("Product", seg[1])}).get("product")
            if not node:
                raise ShopifyAPIError("Product not found", 404)
            return {"product": _product(node)}
        if path == "collects":
            return {"collects": _collects(shop, token, params["product_id"])}
        if path in ("custom_collections", "smart_collections"):
            return {path: _collections(shop, token, path.split("_")[0])}
        if path == "policies":
            return {"policies": _policies(shop, token)}
        if path == "pages":
            return {"pages": _pages(shop, token, int(params.get("limit") or 50))}
        if path == "inventory_levels":
            return {"inventory_levels": _inventory_levels(shop, token, params.get("inventory_item_ids", ""))}
    raise ShopifyAPIError(f"Unsupported Shopify operation: {method} {path}", 400)
