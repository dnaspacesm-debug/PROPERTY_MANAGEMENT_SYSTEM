import logging
from pathlib import Path
import shutil
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import JSONResponse
from pymongo.database import Database

from ..config.settings import BACKEND_DIR
from ..database.connection import DatabaseConnectionError, get_database
from ..schemas.upload_schema import (
    ExcelUploadResponse,
    ExtraExcelUploadResponse,
    UploadHistoryResponse,
)
from ..services.excel_parser_service import (
    get_upload_history,
    parse_and_import_excel,
    parse_and_merge_extra_excel,
    record_upload_history,
)
from ..services.exceptions import ServiceError

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/upload", tags=["Excel Upload"])

UPLOADS_DIR = BACKEND_DIR / "uploads"


def _save_temp_xlsx(file: UploadFile) -> Path:
    filename = file.filename or ""
    if not filename.lower().endswith(".xlsx"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Please upload an .xlsx Excel file.",
        )
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    temp_path = UPLOADS_DIR / f"upload_{uuid.uuid4().hex}.xlsx"
    with temp_path.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)
    return temp_path


@router.post("/excel", response_model=ExcelUploadResponse, status_code=status.HTTP_200_OK)
def upload_excel(
    file: UploadFile = File(...),
    billing_month: Optional[str] = Form(default=None),
    mode: str = Form(default="full"),
    db: Database = Depends(get_database),
) -> ExcelUploadResponse | JSONResponse:
    """
    Upload and import a full Excel workbook (.xlsx) containing Profile, EB, and Calculation sheets.
    """
    _ = mode
    temp_path: Optional[Path] = None
    try:
        temp_path = _save_temp_xlsx(file)
        result = parse_and_import_excel(
            db,
            temp_path,
            billing_month=billing_month,
            source_filename=file.filename,
        )
        result["total_uploads"] = record_upload_history(
            db,
            filename=file.filename or "workbook.xlsx",
            import_result=result,
        )
        return ExcelUploadResponse(**result)
    except (HTTPException, ServiceError, DatabaseConnectionError):
        raise
    except Exception as exc:
        logger.exception("Unexpected error during Excel upload processing.")
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": str(exc)},
        )
    finally:
        file.file.close()
        if temp_path is not None and temp_path.exists():
            temp_path.unlink(missing_ok=True)


@router.post(
    "/excel-extra",
    response_model=ExtraExcelUploadResponse,
    status_code=status.HTTP_200_OK,
)
def upload_extra_excel(
    file: UploadFile = File(...),
    billing_month: Optional[str] = Form(default=None),
    db: Database = Depends(get_database),
) -> ExtraExcelUploadResponse | JSONResponse:
    """
    Upload a supplementary Excel file (.xlsx) containing missing shop details
    and/or separate Monthly Sales rows matched non-destructively by Shop Name or Shop Number.
    """
    temp_path: Optional[Path] = None
    try:
        temp_path = _save_temp_xlsx(file)
        result = parse_and_merge_extra_excel(
            db,
            temp_path,
            billing_month=billing_month,
            source_filename=file.filename,
        )
        total_uploads = record_upload_history(
            db,
            filename=file.filename or "extra_data.xlsx",
            import_result={
                "billing_month": result["billing_month"],
                "shops_upserted": result["shops_updated"],
                "eb_records_upserted": 0,
                "bills_upserted": result["sales_bills_updated"],
            },
        )
        result["total_uploads"] = total_uploads
        return ExtraExcelUploadResponse(**result)
    except (HTTPException, ServiceError, DatabaseConnectionError):
        raise
    except Exception as exc:
        logger.exception("Unexpected error during extra Excel merge processing.")
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": str(exc)},
        )
    finally:
        file.file.close()
        if temp_path is not None and temp_path.exists():
            temp_path.unlink(missing_ok=True)


@router.get("/history", response_model=UploadHistoryResponse, status_code=status.HTTP_200_OK)
def get_upload_history_endpoint(
    db: Database = Depends(get_database),
) -> UploadHistoryResponse:
    """Return total Excel uploads count and persisted upload history sorted newest-first."""
    return UploadHistoryResponse(**get_upload_history(db))

