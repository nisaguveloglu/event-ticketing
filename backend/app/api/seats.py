from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.seat import Seat
from app.schemas.seat import SeatResponse


router = APIRouter(
    prefix="/seats",
    tags=["seats"],
)


@router.get("/", response_model=list[SeatResponse])
def get_seats(db: Session = Depends(get_db)):
    return db.query(Seat).all()


def legacy_endpoint_disabled():
    raise HTTPException(
        status_code=410,
        detail="Legacy seat operations are disabled. Use event reservations.",
    )


@router.post("/{seat_id}/lock")
def lock_seat_endpoint(seat_id: int):
    legacy_endpoint_disabled()


@router.delete("/{seat_id}/lock")
def release_seat_endpoint(seat_id: int):
    legacy_endpoint_disabled()


@router.post("/{seat_id}/purchase")
def purchase_seat_endpoint(seat_id: int):
    legacy_endpoint_disabled()