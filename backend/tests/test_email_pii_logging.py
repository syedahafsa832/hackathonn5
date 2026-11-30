"""Regression guard: customer/Workspace email data must not be written to logs."""
import ast
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
PROTECTED_MODULES = (
    "src/workers/message_processor.py",
    "src/workers/brand_message_processor.py",
    "src/channels/email_poller.py",
    "src/services/email_filter_service.py",
    "src/services/email_guardian_service.py",
    "src/services/brand_gmail_service.py",
    "src/services/intent_detector.py",
    "src/services/email_forwarding_service.py",
    "src/api/routes/email.py",
    "src/agent/customer_success_agent.py",
    "src/api/routes/agentic.py",
    "src/services/rag_engine.py",
    "src/services/brand_knowledge_service.py",
    "src/services/ai_provider_manager.py",
    "src/services/tracking_service.py",
    "src/services/return_actions_integration.py",
    "src/workers/provider_retry_worker.py",
    "src/services/provider_retry_service.py",
    "src/services/system_email_service.py",
    "src/lib/supabase_client.py",
    "src/api/middleware/logging.py",
    "src/services/admin_alert_service.py",
    "src/services/shopify_service.py",
    "src/services/tools.py",
    "src/services/shopify_sync.py",
    "src/agent/tools.py",
)

UNSAFE_NAMES = {
    "customer_email", "sender", "subject", "content", "reply_body",
    "gmail_msg_id", "gmail_message_id", "message_ids",
    "thread_id", "email", "structured", "data", "envelope_to",
    "e", "exc", "error", "fetch_err", "ts_err", "early_err",
    "tenant_error", "status_err", "loop_err", "update_err",
    "brand_err", "thread_err", "email_field", "gmail_email", "send_email",
    "query", "raw_content", "order_block", "action_context", "order_id",
    "_tn", "_prior_order_id", "tracking_number", "sender_email",
    "order_owner_email", "ticket_id", "action_id",
    "params", "match", "resp", "response", "host", "port", "client_host", "client_port", "ip_address",
    "log_context", "early_ticket_id", "detected_order_id", "tenant_id",
    "store_id", "customer", "to_email", "subject", "row", "update_err",
    "order_identifier", "shopify_order_id", "shopify_product_id", "idempotency_key",
    "tn", "order_number", "shop_domain", "shop", "url", "fallback_url", "endpoint",
    "sku", "sample", "candidate", "all_orders", "all_candidates", "shopify_order",
    "shopify_product", "fb_resp", "fb_err", "tracking_company", "p", "o", "email",
}


class UnsafeLogVisitor(ast.NodeVisitor):
    SAFE_EXCEPTION_NAMES = (
        "e", "exc", "error", "fetch_err", "ts_err", "early_err",
        "tenant_error", "status_err", "loop_err", "update_err",
        "brand_err", "thread_err", "_style_err", "_se", "_pve",
        "_te", "_tce", "_wce", "_pae", "_oe", "_rag_err",
        "progress_err", "_ae",
    )

    def __init__(self, relative):
        self.relative = relative
        self.violations = []

    def _check_expression(self, expression, line):
        # Boolean/length-only diagnostics reveal no underlying value.
        if (
            isinstance(expression, ast.Call)
            and isinstance(expression.func, ast.Name)
            and expression.func.id in {"bool", "len"}
        ):
            return

        names = {n.id for n in ast.walk(expression) if isinstance(n, ast.Name)}
        rendered = ast.unparse(expression)
        # Exception classes are safe diagnostic metadata; exception text is not.
        for exception_name in self.SAFE_EXCEPTION_NAMES:
            if f"type({exception_name}).__name__" in rendered:
                names.discard(exception_name)
        unsafe = sorted(names.intersection(UNSAFE_NAMES))
        if unsafe:
            self.violations.append(
                f"{self.relative}:{line} logs variables {unsafe}"
            )
        if "gmail_email" in rendered or "gmail_message_id" in rendered:
            self.violations.append(f"{self.relative}:{line} logs Gmail identifiers")

    def visit_Call(self, node):
        func = node.func
        if (
            isinstance(func, ast.Attribute)
            and isinstance(func.value, ast.Name)
            and func.value.id == "logger"
            and func.attr in {"debug", "info", "warning", "error", "exception"}
        ):
            for arg in node.args:
                if isinstance(arg, ast.JoinedStr):
                    for part in arg.values:
                        if isinstance(part, ast.FormattedValue):
                            self._check_expression(part.value, node.lineno)
                else:
                    # Also inspect %-style and structured logger arguments:
                    # logger.info("customer=%s", customer_email).
                    self._check_expression(arg, node.lineno)
            for keyword in node.keywords:
                if keyword.arg == "extra":
                    self._check_expression(keyword.value, node.lineno)
        self.generic_visit(node)


def test_email_processing_logs_do_not_interpolate_customer_content_or_identifiers():
    violations = []
    for relative in PROTECTED_MODULES:
        source = (BACKEND / relative).read_text(encoding="utf-8")
        visitor = UnsafeLogVisitor(relative)
        visitor.visit(ast.parse(source))
        violations.extend(visitor.violations)
    assert not violations, "\\n".join(violations)



def test_email_pipeline_does_not_log_raw_exceptions():
    violations = []
    for relative in PROTECTED_MODULES:
        source = (BACKEND / relative).read_text(encoding="utf-8")
        tree = ast.parse(source)
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
                continue
            if not isinstance(node.func.value, ast.Name) or node.func.value.id != "logger":
                continue
            if node.func.attr == "exception":
                violations.append(f"{relative}:{node.lineno} uses logger.exception in email processing")
            if any(
                keyword.arg == "exc_info"
                and isinstance(keyword.value, ast.Constant)
                and keyword.value.value is True
                for keyword in node.keywords
            ):
                violations.append(f"{relative}:{node.lineno} logs a traceback in email processing")
    assert not violations, "\\n".join(violations)


def test_cloudflare_inbound_worker_logs_never_include_email_envelopes_or_error_text():
    import re

    worker = (BACKEND.parent / "cloudflare/email-inbound/src/index.ts").read_text(encoding="utf-8")
    log_calls = re.findall(r"console\.error\([\s\S]*?\);", worker)
    assert log_calls, "Expected operational error logging to remain present"
    forbidden = ("message.from", "message.to", "error.message", "String(error)", "detail")
    for call in log_calls:
        assert not any(value in call for value in forbidden), call
    assert "response.text()" not in worker


def test_critical_error_alerts_use_route_templates_and_no_identity_or_traceback():
    middleware = (BACKEND / "src/api/middleware/logging.py").read_text(encoding="utf-8")
    assert "request.url.path" not in middleware
    assert 'route_template = getattr(route, "path"' in middleware
    assert "error_message=str(exc)" not in middleware
    assert "traceback.format_exc()" not in middleware
    assert "tenant_id=getattr" not in middleware
    assert "user_email=getattr" not in middleware
