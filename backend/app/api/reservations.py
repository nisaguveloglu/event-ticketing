from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import (
    require_allowed_origin,
    require_guest_session,
)
from app.core.database import get_db
from app.models.guest_session import GuestSession
from app.schemas.reservation import ReservationCreateRequest
from app.services.reservation_service import (
    create_reservation,
    release_owned_reservation,
    update_reservation,
)
from app.models.reservation import Reservation, ReservationStatus
from app.models.reservation_item import ReservationItem


router = APIRouter(tags=["reservations"])


@router.post(
    "/events/{event_id}/reservations",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_allowed_origin)],
)
def create_reservation_endpoint(
    event_id: int,
    request: ReservationCreateRequest,
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    try:
        reservation = create_reservation(
            db=db,
            event_id=event_id,
            guest_session_id=guest.id,
            seat_ids=request.seat_ids,
        )

        result = {
            "id": reservation.id,
            "event_id": reservation.event_id,
            "seat_ids": request.seat_ids,
            "status": reservation.status,
            "expires_at": reservation.expires_at.isoformat(),
            "total_price_kurus": reservation_total(reservation),
        }

        db.commit()
        return result

    except ValueError as error:
        db.rollback()

        message = str(error)

        if message in (
            "Event not found",
            "Some seats were not found",
        ):
            code = 404

        elif message in (
            "Guest session not found",
            "Guest session expired",
        ):
            code = 401

        elif message in (
            "Select between 1 and 6 seats",
            "Duplicate seat IDs",
        ):
            code = 422

        elif message in (
            "Event sales are closed",
            "Some seats are not available",
            "Guest already has an active reservation",
        ) or message.startswith("Orphan seat violation:"):
            code = 409

        else:
            raise

        raise HTTPException(
            status_code=code,
            detail=message,
        ) from error

    except Exception:
        db.rollback()
        raise

@router.get("/events/{event_id}/reservations/current")
def get_current_reservation(
    event_id: int,
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    reservation = db.query(Reservation).options(
        joinedload(Reservation.items).joinedload(ReservationItem.event_seat)
    ).filter(
        Reservation.event_id == event_id,
        Reservation.guest_session_id == guest.id,
        Reservation.status == ReservationStatus.ACTIVE.value,
        Reservation.expires_at > datetime.now(timezone.utc),
    ).one_or_none()
    if reservation is None:
        return None
    return reservation_result(reservation)


@router.get("/events/{event_id}/reservations/{reservation_id}")
def get_reservation_endpoint(
    event_id: int,
    reservation_id: int,
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    reservation = (
        db.query(Reservation)
        .options(joinedload(Reservation.items).joinedload(ReservationItem.event_seat))
        .filter(
            Reservation.id == reservation_id,
            Reservation.event_id == event_id,
            Reservation.guest_session_id == guest.id,
        )
        .one_or_none()
    )

    if reservation is None:
        raise HTTPException(
            status_code=404,
            detail="Reservation not found",
        )

    return reservation_result(reservation)


def reservation_total(reservation: Reservation) -> int:
    return sum(item.unit_price_kurus for item in reservation.items)


def reservation_result(reservation: Reservation):
    return {
        "id": reservation.id,
        "event_id": reservation.event_id,
        "seat_ids": sorted(item.event_seat.seat_id for item in reservation.items),
        "status": reservation.status,
        "expires_at": reservation.expires_at.isoformat(),
        "total_price_kurus": reservation_total(reservation),
    }

@router.delete(
    "/events/{event_id}/reservations/{reservation_id}",
    dependencies=[Depends(require_allowed_origin)],
)
def delete_reservation_endpoint(
    event_id: int,
    reservation_id: int,
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    try:
        reservation = release_owned_reservation(
            db=db,
            event_id=event_id,
            reservation_id=reservation_id,
            guest_session_id=guest.id,
        )

        result = {
            "id": reservation.id,
            "event_id": reservation.event_id,
            "status": reservation.status,
        }

        db.commit()

        return result

    except ValueError as error:
        db.rollback()

        message = str(error)

        if message == "Reservation not found":
            code = 404

        elif message == "Reservation cannot be cancelled":
            code = 409

        else:
            raise

        raise HTTPException(
            status_code=code,
            detail=message,
        ) from error

    except Exception:
        db.rollback()
        raise

@router.patch(
    "/events/{event_id}/reservations/{reservation_id}",
    dependencies=[Depends(require_allowed_origin)],
)
def patch_reservation_endpoint(
    event_id: int,
    reservation_id: int,
    request: ReservationCreateRequest,
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    try:
        reservation = update_reservation(db, event_id, reservation_id, guest.id, request.seat_ids)
        result = {
            "id": reservation.id,
            "event_id": reservation.event_id,
            "seat_ids": request.seat_ids,
            "status": reservation.status,
            "expires_at": reservation.expires_at.isoformat(),
            "total_price_kurus": reservation_total(reservation),
        }
        db.commit()
        return result
    except ValueError as error:
        db.rollback()
        message = str(error)
        if message in {"Event not found", "Reservation not found", "Some seats were not found", "Seat not found in event"}:
            raise HTTPException(404, message) from error
        if message in {"Event sales are closed", "Reservation is not active", "Some seats are not available"} or message.startswith("Orphan seat violation:"):
            raise HTTPException(409, message) from error
        raise
