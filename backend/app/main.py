
from contextlib import asynccontextmanager
import logging
from typing import Any, AsyncIterator

from fastapi import FastAPI, Request, status
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from .config.settings import BACKEND_DIR, settings
from .database.connection import (
    DatabaseConnectionError,
    close_mongo_connection,
    connect_to_mongo,
    ping_mongo,
)
from .routes import api_v1_router
from .services.exceptions import (
    ConflictError,
    ExcelParsingError,
    ResourceNotFoundError,
    ValidationError,
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Initialize MongoDB connection on startup and close it cleanly on shutdown."""
    try:
        connect_to_mongo()
    except DatabaseConnectionError as exc:
        logger.error("Startup MongoDB check failed: %s", exc)
    try:
        yield
    finally:
        close_mongo_connection()


app = FastAPI(
    title="Property Management System API",
    description="Backend API for managing shops, agreements, rent and financial calculations.",
    version="1.0.0",
    lifespan=lifespan,
)
app.add_middleware(GZipMiddleware, minimum_size=500)


@app.exception_handler(ResourceNotFoundError)
def not_found_handler(_: Request, exc: ResourceNotFoundError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_404_NOT_FOUND,
        content={"detail": str(exc)},
    )


@app.exception_handler(ConflictError)
def conflict_handler(_: Request, exc: ConflictError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={"detail": str(exc)},
    )


@app.exception_handler(ValidationError)
@app.exception_handler(ExcelParsingError)
def bad_request_handler(_: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={"detail": str(exc)},
    )


@app.exception_handler(DatabaseConnectionError)
def database_error_handler(_: Request, exc: DatabaseConnectionError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": str(exc)},
    )


app.include_router(api_v1_router)

FRONTEND_DIR = BACKEND_DIR.parent / "frontend"
if FRONTEND_DIR.is_dir():
    app.mount(
        "/app",
        StaticFiles(directory=str(FRONTEND_DIR), html=True),
        name="frontend",
    )


@app.get("/")
def home() -> RedirectResponse:
    return RedirectResponse(url="/app/")


@app.get("/health")
def health_check() -> dict[str, str]:
    return {
        "status": "healthy",
        "application": "Property Management System",
    }


@app.get("/health/db", response_model=None)
def database_health_check() -> dict[str, Any] | JSONResponse:
    """Verify MongoDB connectivity via ping."""
    try:
        ping_mongo()
        return {
            "status": "healthy",
            "database": settings.DATABASE_NAME,
            "connected": True,
        }
    except DatabaseConnectionError as exc:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "status": "unhealthy",
                "database": settings.DATABASE_NAME,
                "connected": False,
                "detail": str(exc),
            },
        )
