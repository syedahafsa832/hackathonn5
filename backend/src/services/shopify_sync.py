import os
import requests
import logging
import asyncio
from typing import List, Dict, Any, Optional
from datetime import datetime, timezone
from openai import OpenAI
from src.lib.supabase_client import supabase_select, supabase_insert, supabase_update, supabase_set_setting, supabase_get_setting
from src.config import SHOPIFY_API_VERSION

logger = logging.getLogger(__name__)

class ShopifySyncService:
    """Service to ingest and normalize Shopify data into Supabase with V3 schema."""

    def __init__(self):
        self.shop_name = os.getenv("SHOPIFY_SHOP_NAME")
        self.access_token = os.getenv("SHOPIFY_ACCESS_TOKEN")
        self.api_version = SHOPIFY_API_VERSION
        self.base_url = f"https://{self.shop_name}.myshopify.com/admin/api/{self.api_version}"
        self.headers = {
            "X-Shopify-Access-Token": self.access_token,
            "Content-Type": "application/json"
        }
        
        # AI Client for embeddings (Mistral or OpenAI)
        self.ai_client = OpenAI(
            api_key=os.getenv("MISTRAL_API_KEY"),
            base_url=os.getenv("MISTRAL_API_BASE_URL", "https://api.mistral.ai/v1")
        )
        self.embedding_model = os.getenv("EMBEDDING_MODEL", "mistral-embed")

    async def sync_all_products(self, store_id: str = "00000000-0000-0000-0000-000000000000"):
        """Pull all products from Shopify and sync to Supabase with embeddings."""
        if not self.shop_name or not self.access_token:
            logger.error("Shopify credentials missing. Sync aborted.")
            return

        logger.info("[ShopifySync] Starting product sync.")
        url = f"{self.base_url}/products.json"
        params = {"limit": 50}
        
        while url:
            resp = requests.get(url, headers=self.headers, params=params)
            response_status = resp.status_code
            if response_status != 200:
                logger.error(f"Failed to fetch Shopify products; status_code={response_status}; response body omitted.")
                break
            
            data = resp.json()
            products = data.get("products", [])
            for p in products:
                await self.sync_single_product(p, store_id)
                # Respect rate limits (Shopify is 2 requests per second for standard)
                await asyncio.sleep(0.5)
            
            # Handle pagination via Link header
            link_header = resp.headers.get("Link")
            if link_header and 'rel="next"' in link_header:
                parts = link_header.split(",")
                for part in parts:
                    if 'rel="next"' in part:
                        url = part.split(";")[0].strip("< >")
                        params = {} 
                        break
            else:
                url = None
        
        logger.info("Shopify product sync completed.")

    async def sync_all_orders(self, store_id: str = "00000000-0000-0000-0000-000000000000"):
        """Pull recent orders from Shopify and sync their tracking info."""
        if not self.shop_name or not self.access_token:
            logger.error("Shopify credentials missing. Order sync aborted.")
            return

        logger.info("[ShopifySync] Starting order sync.")
        url = f"{self.base_url}/orders.json"
        params = {"limit": 50, "status": "any"}
        
        while url:
            resp = requests.get(url, headers=self.headers, params=params)
            response_status = resp.status_code
            if response_status != 200:
                logger.error(f"Failed to fetch Shopify orders; status_code={response_status}; response body omitted.")
                break
            
            data = resp.json()
            orders = data.get("orders", [])
            for o in orders:
                await self.sync_single_order(o, store_id)
                await asyncio.sleep(0.1)
            
            # Pagination
            link_header = resp.headers.get("Link")
            if link_header and 'rel="next"' in link_header:
                parts = link_header.split(",")
                for part in parts:
                    if 'rel="next"' in part:
                        url = part.split(";")[0].strip("< >")
                        params = {} 
                        break
            else:
                url = None
        
        logger.info("Shopify order sync completed.")

    async def sync_single_order(self, shopify_order: Dict[str, Any], store_id: str):
        """Normalize and upsert a single order and its tracking."""
        try:
            # Extract tracking from the first fulfillment that has one
            tracking_number = None
            fulfillments = shopify_order.get("fulfillments", [])
            if fulfillments:
                for f in fulfillments:
                    if f.get("tracking_number"):
                        tracking_number = f["tracking_number"]
                        break

            # Extract customer info
            customer_email = None
            customer_name = None
            customer = shopify_order.get("customer", {})
            if customer:
                customer_email = customer.get("email", "").lower()
                customer_name = customer.get("first_name", "") or ""
                if customer.get("last_name"):
                    customer_name = f"{customer_name} {customer['last_name']}".strip()

            # If no customer email, try to get from billing_address
            if not customer_email:
                billing = shopify_order.get("billing_address", {})
                customer_email = billing.get("email", "").lower()

            o_payload = {
                "store_id": store_id,
                "shopify_order_id": shopify_order["id"],
                "order_number": str(shopify_order["order_number"]),
                "status": shopify_order.get("fulfillment_status", "unfulfilled"),
                "total_amount": float(shopify_order["total_price"]),
                "tracking_number": tracking_number,
                "customer_email": customer_email,
                "customer_name": customer_name,
                "last_updated": datetime.now(timezone.utc).isoformat()
            }

            # Shopify's numeric order IDs are per-shop, not globally unique —
            # two different tenants' independent stores can have colliding
            # IDs (especially in dev/test stores with low IDs). Scoping by
            # store_id too prevents one tenant's sync from silently
            # overwriting another tenant's order row on a collision.
            existing = supabase_select("orders", {
                "shopify_order_id": f"eq.{o_payload['shopify_order_id']}",
                "store_id": f"eq.{store_id}",
            })
            if existing:
                supabase_update("orders", {"id": f"eq.{existing[0]['id']}"}, o_payload)
                order_id = existing[0]["id"]
            else:
                result = supabase_insert("orders", o_payload)
                order_id = result.get("id")

            # Sync line items to order_items table
            line_items = shopify_order.get("line_items", [])
            for item in line_items:
                item_payload = {
                    "order_id": order_id,
                    "shopify_line_item_id": item.get("id"),
                    "title": item.get("title", "Unknown Item"),
                    "quantity": item.get("quantity", 1),
                    "price": float(item.get("price", 0)),
                    "sku": item.get("sku", "")
                }
                # Scope by order_id too — same cross-tenant collision risk
                # as the order lookup above (shopify_line_item_id is also
                # per-shop, not globally unique). order_id here is always
                # the already-store_id-scoped order resolved just above.
                existing_item = supabase_select("order_items", {
                    "shopify_line_item_id": f"eq.{item.get('id')}",
                    "order_id": f"eq.{order_id}",
                })
                if existing_item:
                    supabase_update("order_items", {"id": f"eq.{existing_item[0]['id']}"}, item_payload)
                else:
                    supabase_insert("order_items", item_payload)

        except Exception as e:
            logger.error(f"Error syncing Shopify order; error_type={type(e).__name__}; order identifier omitted.")

    async def sync_single_product(self, shopify_product: Dict[str, Any], store_id: str):
        """Normalize, embed, and upsert a single product and its variants."""
        try:
            # 1. Normalize tags (Metadata extraction)
            tags = shopify_product.get("tags", "")
            tag_dict = {}
            if tags:
                for t in tags.split(","):
                    if ":" in t:
                        k, v = t.split(":", 1)
                        tag_dict[k.strip().lower()] = v.strip()
            
            p_payload = {
                "store_id": store_id,
                "shopify_id": shopify_product["id"],
                "title": shopify_product["title"],
                "description": shopify_product.get("body_html", ""),
                "fabric": tag_dict.get("fabric"),
                "fit_type": tag_dict.get("fit"),
                "stretch_level": int(tag_dict.get("stretch", 0)),
                "model_height": tag_dict.get("model_height"),
                "last_synced": datetime.now(timezone.utc).isoformat()
            }
            
            # 2. Generate Embedding for RAG
            text_to_embed = f"Title: {p_payload['title']}\nDescription: {p_payload['description']}\nFabric: {p_payload['fabric']}\nFit: {p_payload['fit_type']}"
            embedding = await self._get_embedding(text_to_embed)
            if embedding:
                p_payload["embedding"] = embedding
            
            # 3. Upsert Product — scoped by store_id too, for the same
            # cross-tenant Shopify-ID-collision reason as orders above.
            existing = supabase_select("products", {
                "shopify_id": f"eq.{p_payload['shopify_id']}",
                "store_id": f"eq.{store_id}",
            })
            if existing:
                p_id = existing[0]["id"]
                supabase_update("products", {"id": f"eq.{p_id}"}, p_payload)
            else:
                res = supabase_insert("products", p_payload)
                p_id = res["id"]
            
            # 4. Sync Variants
            for v in shopify_product.get("variants", []):
                v_payload = {
                    "product_id": p_id,
                    "shopify_variant_id": v["id"],
                    "sku": v["sku"],
                    "size": v["option1"],
                    "price": float(v["price"])
                }
                # Scope by product_id too — same collision reasoning as
                # order_items above; product_id here is the already
                # store_id-scoped product resolved just above.
                v_existing = supabase_select("variants", {
                    "shopify_variant_id": f"eq.{v_payload['shopify_variant_id']}",
                    "product_id": f"eq.{p_id}",
                })
                if v_existing:
                    supabase_update("variants", {"id": f"eq.{v_existing[0]['id']}"}, v_payload)
                else:
                    supabase_insert("variants", v_payload)

        except Exception as e:
            logger.error(f"Error syncing Shopify product; error_type={type(e).__name__}; product identifier omitted.")

    async def _get_embedding(self, text: str) -> Optional[List[float]]:
        """Call LLM API to get vector embedding."""
        try:
            # Safety: don't embed empty strings
            if not text.strip():
                return None
                
            response = self.ai_client.embeddings.create(
                input=[text],
                model=self.embedding_model
            )
            return response.data[0].embedding
        except Exception as e:
            logger.error(f"Embedding request failed; error_type={type(e).__name__}; product content omitted.")
            return None

shopify_sync_service = ShopifySyncService()
