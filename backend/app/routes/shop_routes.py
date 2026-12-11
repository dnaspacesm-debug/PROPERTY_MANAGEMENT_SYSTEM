from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query, status
from pymongo.database import Database

from ..database.connection import get_database
from ..schemas.shop_schema import (
    ShopBulkDeleteRequest,
    ShopCreate,
    ShopDeleteResponse,
    ShopResponse,
    ShopUpdate,
)
from ..services.shop_service import (
    create_shop,
    delete_shop,
    delete_shops_bulk,
    get_shop_by_id,
    list_shops,
    update_shop,
)

router = APIRouter(prefix="/shops", tags=["Shops"])


@router.post("", response_model=ShopResponse, status_code=status.HTTP_201_CREATED)
def create_shop_endpoint(
    payload: ShopCreate,
    db: Database = Depends(get_database),
) -> ShopResponse:
    """Create a new shop manually with auto-parsed stall numbers and 11-month expiry."""
    return ShopResponse(**create_shop(db, payload))


@router.get("", response_model=list[ShopResponse], status_code=status.HTTP_200_OK)
def list_shops_endpoint(
    status_filter: Optional[Literal["Active", "Vacated"]] = Query(default=None, alias="status"),
    db: Database = Depends(get_database),
) -> list[ShopResponse]:
    """List all shops, optionally filtered by agreement status ('Active' or 'Vacated')."""
    return [ShopResponse(**shop) for shop in list_shops(db, status=status_filter)]


@router.post("/bulk-delete", response_model=ShopDeleteResponse, status_code=status.HTTP_200_OK)
def bulk_delete_shops_endpoint(
    payload: ShopBulkDeleteRequest,
    db: Database = Depends(get_database),
) -> ShopDeleteResponse:
    """Bulk-delete selected shops and cascade-delete their EB readings, bills, and revisions."""
    return ShopDeleteResponse(**delete_shops_bulk(db, payload.shop_ids))


@router.get("/{shop_id}", response_model=ShopResponse, status_code=status.HTTP_200_OK)
def get_shop_endpoint(
    shop_id: str,
    db: Database = Depends(get_database),
) -> ShopResponse:
    """Fetch a single shop by ID."""
    return ShopResponse(**get_shop_by_id(db, shop_id))


@router.patch("/{shop_id}", response_model=ShopResponse, status_code=status.HTTP_200_OK)
def update_shop_endpoint(
    shop_id: str,
    payload: ShopUpdate,
    db: Database = Depends(get_database),
) -> ShopResponse:
    """Update shop details, agreement date, or billing defaults."""
    return ShopResponse(**update_shop(db, shop_id, payload))


@router.delete("/{shop_id}", response_model=ShopDeleteResponse, status_code=status.HTTP_200_OK)
def delete_shop_endpoint(
    shop_id: str,
    db: Database = Depends(get_database),
) -> ShopDeleteResponse:
    """Delete a shop by ID and cascade-delete all linked EB readings, bills, and revisions."""
    return ShopDeleteResponse(**delete_shop(db, shop_id))

