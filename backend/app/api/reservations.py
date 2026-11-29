from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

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
)
from app.models.reservation import Reservation
from app.models.reservation_item import ReservationItem
from app.models.event_seat import EventSeat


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

@router.get("/events/{event_id}/reservations/{reservation_id}")
def get_reservation_endpoint(
    event_id: int,
    reservation_id: int,
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    reservation = (
        db.query(Reservation)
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

    seat_rows = (
        db.query(EventSeat.seat_id)
        .join(
            ReservationItem,
            ReservationItem.event_seat_id == EventSeat.id,
        )
        .filter(
            ReservationItem.reservation_id == reservation.id
        )
        .order_by(EventSeat.seat_id)
        .all()
    )

    return {
        "id": reservation.id,
        "event_id": reservation.event_id,
        "seat_ids": [seat_id for (seat_id,) in seat_rows],
        "status": reservation.status,
        "expires_at": reservation.expires_at.isoformat(),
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