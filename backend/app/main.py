from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.core.config import get_settings
from app.core.database import dispose_engine, get_engine
from app.core.exceptions import register_exception_handlers
from app.core.logging import RequestContextMiddleware, configure_logging
from app.core.redis import close_redis, get_redis
from app.core.security import verify_csrf_token
from app.modules.academics.router import router as academics_router
from app.modules.ai.router import router as ai_router
from app.modules.analytics.router import router as analytics_router
from app.modules.analytics.student_performance import student_perf_router
from app.modules.analytics.teacher_performance import teacher_perf_router
from app.modules.approvals.router import router as approvals_router
from app.modules.attendance.router import router as attendance_router
from app.modules.audit.router import router as audit_router
from app.modules.auth.router import router as auth_router
from app.modules.billing.router import platform_router as billing_platform_router
from app.modules.billing.router import router as billing_router
from app.modules.examinations.router import router as examinations_router
from app.modules.finance.router import router as finance_router
from app.modules.migrations.router import router as migrations_router
from app.modules.notifications.router import router as notifications_router
from app.modules.onboarding.router import router as onboarding_router
from app.modules.operations.router import router as operations_router
from app.modules.rbac.router import router as rbac_router
from app.modules.register.router import router as register_router
from app.modules.reports.router import router as reports_router
from app.modules.tenancy.router import platform_router, school_router
from app.modules.tenancy.support_access import platform_support_router, school_support_router
from app.modules.users.router import router as users_router


@asynccontextmanager
async def lifespan(_: FastAPI):
    from app.modules.academics.homework_whatsapp import homework_cutoff_poller_loop
    from app.modules.finance.excel_sync import excel_sync_poller_loop

    settings = get_settings()
    configure_logging(settings.log_level)
    stop_event = asyncio.Event()
    poller_task = asyncio.create_task(excel_sync_poller_loop(stop_event))
    hw_poller_task = asyncio.create_task(homework_cutoff_poller_loop(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        poller_task.cancel()
        hw_poller_task.cancel()
        with suppress(asyncio.CancelledError):
            await poller_task
        with suppress(asyncio.CancelledError):
            await hw_poller_task
        await close_redis()
        await dispose_engine()


def create_app() -> FastAPI:
    """Create and configure the FastAPI application instance."""
    settings = get_settings()
    app = FastAPI(
        title=f"{settings.app_name} API",
        version=settings.app_version,
        docs_url="/api/docs",
        redoc_url="/api/redoc",
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )

    app.add_middleware(RequestContextMiddleware)

    @app.middleware("http")
    async def security_headers_middleware(request, call_next):  # type: ignore[no-untyped-def]
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "geolocation=(), microphone=()")
        return response

    @app.middleware("http")
    async def csrf_protection_middleware(request: Request, call_next):  # type: ignore[no-untyped-def]
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            auth_header = request.headers.get("Authorization", "")
            has_bearer = auth_header.lower().startswith("bearer ")
            has_auth_cookie = bool(
                request.cookies.get("scholaos_access") or request.cookies.get("scholaos_refresh")
            )
            exempt_paths = {
                f"{settings.api_v1_prefix}/auth/login",
                f"{settings.api_v1_prefix}/auth/mfa/verify",
            }
            if has_auth_cookie and not has_bearer and request.url.path not in exempt_paths:
                csrf_cookie = request.cookies.get("scholaos_csrf")
                csrf_header = request.headers.get("X-CSRF-Token")
                if not verify_csrf_token(csrf_cookie, csrf_header):
                    return JSONResponse(
                        status_code=status.HTTP_403_FORBIDDEN,
                        content={
                            "type": "https://scholaos.dev/errors/csrf-failed",
                            "title": "CSRF Validation Failed",
                            "status": 403,
                            "detail": "Missing or invalid X-CSRF-Token header.",
                        },
                    )
        return await call_next(request)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_exception_handlers(app)

    @app.get(f"{settings.api_v1_prefix}/health/live", tags=["Health"])
    async def health_live() -> dict[str, str]:
        return {
            "status": "ok",
            "service": "scholaos-api",
            "version": settings.app_version,
        }

    @app.get(f"{settings.api_v1_prefix}/health/ready", tags=["Health"])
    async def health_ready() -> JSONResponse:
        db_ok = False
        redis_ok = False
        try:
            async with get_engine().connect() as conn:
                await conn.execute(text("SELECT 1"))
            db_ok = True
        except Exception:
            db_ok = False

        try:
            redis_ok = bool(await get_redis().ping())
        except Exception:
            redis_ok = False

        ready = db_ok and redis_ok
        return JSONResponse(
            status_code=(status.HTTP_200_OK if ready else status.HTTP_503_SERVICE_UNAVAILABLE),
            content={
                "status": "ready" if ready else "degraded",
                "checks": {
                    "postgres": "up" if db_ok else "down",
                    "redis": "up" if redis_ok else "down",
                },
            },
        )

    app.include_router(auth_router, prefix=settings.api_v1_prefix)
    app.include_router(platform_router, prefix=settings.api_v1_prefix)
    app.include_router(platform_support_router, prefix=settings.api_v1_prefix)
    app.include_router(school_router, prefix=settings.api_v1_prefix)
    app.include_router(school_support_router, prefix=settings.api_v1_prefix)
    app.include_router(users_router, prefix=settings.api_v1_prefix)
    app.include_router(rbac_router, prefix=settings.api_v1_prefix)
    app.include_router(audit_router, prefix=settings.api_v1_prefix)
    app.include_router(academics_router, prefix=settings.api_v1_prefix)
    app.include_router(attendance_router, prefix=settings.api_v1_prefix)
    app.include_router(examinations_router, prefix=settings.api_v1_prefix)
    app.include_router(analytics_router, prefix=settings.api_v1_prefix)
    app.include_router(student_perf_router, prefix=settings.api_v1_prefix)
    app.include_router(teacher_perf_router, prefix=settings.api_v1_prefix)
    app.include_router(reports_router, prefix=settings.api_v1_prefix)
    app.include_router(finance_router, prefix=settings.api_v1_prefix)
    app.include_router(migrations_router, prefix=settings.api_v1_prefix)
    app.include_router(operations_router, prefix=settings.api_v1_prefix)
    app.include_router(notifications_router, prefix=settings.api_v1_prefix)
    app.include_router(approvals_router, prefix=settings.api_v1_prefix)
    app.include_router(register_router, prefix=settings.api_v1_prefix)
    app.include_router(ai_router, prefix=settings.api_v1_prefix)
    app.include_router(billing_router, prefix=settings.api_v1_prefix)
    app.include_router(onboarding_router, prefix=settings.api_v1_prefix)
    app.include_router(billing_platform_router, prefix=settings.api_v1_prefix)
    return app


app = create_app()
