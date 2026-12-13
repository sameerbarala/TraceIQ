from __future__ import annotations

from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str, details: Any = None) -> None:
        self.status, self.code, self.message, self.details = status, code, message, details


def _body(code: str, message: str, details: Any = None) -> dict:
    return {"error": {"code": code, "message": message, "details": details}}


# Plain sentences for the form fields people type into; other fields fall back to naming the field.
FIELD_HELP = {"email": "Enter a full email address, such as name@example.com", "display_name": "Enter a name of 1 to 80 characters",
              "password": "Enter a password of up to 128 characters"}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error(_: Request, exc: AppError):
        return JSONResponse(_body(exc.code, exc.message, exc.details), status_code=exc.status)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException):
        code = {401: "unauthorized", 403: "forbidden", 404: "not_found", 405: "method_not_allowed",
                409: "conflict", 429: "rate_limited"}.get(exc.status_code, "http_error")
        return JSONResponse(_body(code, str(exc.detail)), status_code=exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        details = [{"loc": list(e.get("loc", [])), "msg": e.get("msg")} for e in exc.errors()]
        field = str(details[0]["loc"][-1]) if details and details[0]["loc"] else ""
        message = FIELD_HELP.get(field) or (f"Check the field \"{field.replace('_', ' ')}\": {details[0]['msg']}" if field else "Request validation failed")
        return JSONResponse(_body("validation_error", message, details), status_code=422)

    @app.exception_handler(Exception)
    async def unhandled(_: Request, exc: Exception):
        import logging
        logging.getLogger("traceiq").exception("unhandled error")
        return JSONResponse(_body("internal_error", "An internal error occurred"), status_code=500)
