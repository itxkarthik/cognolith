import logging

from fastapi import Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.schemas.error import ErrorCode, ErrorDetail, StandardErrorResponse

logger = logging.getLogger(__name__)


class AppError(Exception):
    """Base exception for the application."""

    def __init__(
        self,
        message: str,
        error_code: ErrorCode = ErrorCode.UNKNOWN_ERROR,
        status_code: int = status.HTTP_500_INTERNAL_SERVER_ERROR,
        details: list[ErrorDetail] | None = None,
    ):
        self.message = message
        self.error_code = error_code
        self.status_code = status_code
        self.details = details or []
        super().__init__(message)


class ValidationError(AppError):
    """Raised when request validation fails."""

    def __init__(
        self,
        message: str = "Request validation failed",
        details: list[ErrorDetail] | None = None,
    ):
        super().__init__(
            message=message,
            error_code=ErrorCode.VALIDATION_ERROR,
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            details=details,
        )


class ConflictError(AppError):
    """Raised when request conflicts with existing data."""

    def __init__(self, message: str = "Resource conflict"):
        super().__init__(
            message=message,
            error_code=ErrorCode.CONFLICT,
            status_code=status.HTTP_409_CONFLICT,
        )


class ExternalServiceError(AppError):
    """Raised when external service (LLM, embeddings, etc.) fails."""

    def __init__(self, message: str = "External service error"):
        super().__init__(
            message=message,
            error_code=ErrorCode.EXTERNAL_SERVICE_ERROR,
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )


class AIServiceUnavailableError(AppError):
    """Raised when the configured local AI runtime cannot serve a request."""

    def __init__(
        self,
        message: str = "AI is unavailable. Start the Ollama profile and try again.",
    ):
        super().__init__(
            message=message,
            error_code=ErrorCode.AI_SERVICE_UNAVAILABLE,
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )


async def global_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """
    Global exception handler for FastAPI.
    Converts all exceptions into standardized error responses.

    Args:
        request: The FastAPI request
        exc: The exception that was raised

    Returns:
        JSONResponse with standardized error format
    """
    # Get request ID from request state (set by RequestIDMiddleware)
    request_id = getattr(request.state, "request_id", None)

    # Handle AppError
    if isinstance(exc, AppError):
        error_response = StandardErrorResponse(
            status="error",
            error=exc.error_code.value,
            message=exc.message,
            request_id=request_id,
            details=exc.details if exc.details else None,
        )

        logger.warning(
            f"App exception: {exc.error_code.value} - {exc.message}",
            extra={"request_id": request_id},
        )

        return JSONResponse(
            status_code=exc.status_code,
            content=error_response.model_dump(exclude_none=True),
        )

    # Handle SQLAlchemy errors
    if isinstance(exc, SQLAlchemyError):
        error_response = StandardErrorResponse(
            status="error",
            error=ErrorCode.DATABASE_ERROR.value,
            message="Database operation failed",
            request_id=request_id,
            details=None,
        )

        logger.error(
            f"Database error: {str(exc)}",
            extra={"request_id": request_id},
            exc_info=True,
        )

        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content=error_response.model_dump(exclude_none=True),
        )

    # Handle all other exceptions as internal server errors
    error_response = StandardErrorResponse(
        status="error",
        error=ErrorCode.INTERNAL_SERVER_ERROR.value,
        message="An unexpected error occurred. Please try again later.",
        request_id=request_id,
        details=None,
    )

    logger.error(
        f"Unhandled exception: {type(exc).__name__} - {str(exc)}",
        extra={"request_id": request_id},
        exc_info=True,
    )

    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content=error_response.model_dump(exclude_none=True),
    )
