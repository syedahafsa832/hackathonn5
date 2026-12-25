from fastapi import FastAPI
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response
from starlette.exceptions import HTTPException as StarletteHTTPException
import logging
import time
import uuid

from src.services.admin_alert_service import notify_critical_error

# Configure logger
logger = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO)

def _route_template(request: Request) -> str:
    """The matched route's template. Only known once the request has been routed."""
    route = request.scope.get("route")
    return getattr(route, "path", "(unmatched)") if route else "(unmatched)"


class LoggingMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        # Generate a unique request ID
        request_id = str(uuid.uuid4())

        # Log a static route template, never a concrete URL path containing IDs.
        route_template = _route_template(request)
        start_time = time.time()
        logger.info(f"[{request_id}] {request.method} {route_template}", extra={
            'request_id': request_id,
            'method': request.method,
            'route_template': route_template
        })

        # Process the request
        try:
            response = await call_next(request)
        except Exception as exc:
            route_template = _route_template(request)  # routing has happened by now
            # Only genuinely unexpected failures page anyone: an HTTPException
            # under 500 (400/401/403/404/422/etc) is normal, expected
            # application flow, not an incident. Anything else - or an
            # HTTPException carrying a 5xx - is.
            status_code = getattr(exc, "status_code", 500)
            if not (isinstance(exc, StarletteHTTPException) and status_code < 500):
                notify_critical_error(
                    error_type=type(exc).__name__,
                    error_message=f"Unhandled request failure ({type(exc).__name__}).",
                    route=route_template,
                    method=request.method,
                    status_code=status_code,
                    request_id=request_id,
                )
            raise

        # An HTTPException(5xx) raised in a route handler lands here too:
        # Starlette's ExceptionMiddleware (which sits between this
        # middleware and the router) already converts it into a Response
        # before we ever see it as an exception, so this - not the except
        # block above - is what actually catches those. The detail message
        # isn't available without unsafely re-reading the response stream,
        # so this alert carries route/method/status/timestamp but not the
        # original detail text; the except block above still gets the full
        # message/stack trace for a genuinely unhandled exception.
        route_template = _route_template(request)
        if response.status_code >= 500:
            notify_critical_error(
                error_type="HTTPError",
                error_message=f"Handler returned HTTP {response.status_code} without raising.",
                route=route_template,
                method=request.method,
                status_code=response.status_code,
                request_id=request_id,
            )

        # Calculate duration and extract only the scalar response status.
        duration = time.time() - start_time
        status_code = response.status_code

        # Log response without retaining the response object or payload.
        logger.info(f"[{request_id}] {status_code} - {duration:.2f}s", extra={
            'request_id': request_id,
            'status_code': status_code,
            'duration': duration
        })

        return response

def setup_logging_middleware(app: FastAPI):
    """
    Add logging middleware to the FastAPI application
    """
    app.add_middleware(LoggingMiddleware)
    return app
