from datetime import datetime, timezone
from sqlalchemy.orm import Session
from app.models.reservation import Reservation, ReservationStatus
from app.models.event import Event
from app.models.event_seat import EventSeat
from app.models.seat import SeatStatus
from app.models.reservation_item import ReservationItem

def is_reservation_expired(
    expires_at: datetime,
    now: datetime | None = None
) -> bool:

    if now is None:
        now = datetime.now(timezone.utc)

    return expires_at <= now

def find_expired_reservations(
    db: Session,
    now: datetime | None = None
) -> list[Reservation]:

    if now is None:
        now = datetime.now(timezone.utc)

    reservations = (
        db.query(Reservation)
        .filter(
            Reservation.status == ReservationStatus.ACTIVE.value,
            Reservation.expires_at <= now
        )
        .order_by(Reservation.expires_at)
        .all()
    )

    return reservations

def expire_reservation(
    db: Session,
    reservation_id: int,
    now: datetime | None = None
) -> bool:

    event_id = (
        db.query(Reservation.event_id)
        .filter(Reservation.id == reservation_id)
        .scalar()
    )

    if event_id is None:
        raise ValueError("Reservation not found")

    event = (
        db.query(Event)
        .filter(Event.id == event_id)
        .with_for_update()
        .one()
    )

    reservation = (
        db.query(Reservation)
        .filter(Reservation.id == reservation_id)
        .with_for_update()
        .one()
    )

    if now is None:
        now = datetime.now(timezone.utc)

    if reservation.status != ReservationStatus.ACTIVE.value:
        return False

    if not is_reservation_expired(reservation.expires_at, now):
        return False

    seats = (
        db.query(EventSeat)
        .filter(
            EventSeat.event_id == event_id,
            EventSeat.current_reservation_id == reservation_id
        )
        .order_by(EventSeat.seat_id)
        .with_for_update()
        .all()
    )

    expected_ids = {
    event_seat_id
    for (event_seat_id,) in (
        db.query(ReservationItem.event_seat_id)
        .filter(ReservationItem.reservation_id == reservation_id)
        .all()
    )
}

    actual_ids = {seat.id for seat in seats}

    if not expected_ids or expected_ids != actual_ids:
        raise ValueError("Reservation seat mismatch")

    for seat in seats:
        if seat.status != SeatStatus.LOCKED:
            raise ValueError("Unexpected seat status")

    reservation.status = ReservationStatus.EXPIRED.value

    for seat in seats:
        seat.status = SeatStatus.AVAILABLE
        seat.current_reservation_id = None

    event.version += 1

    db.flush()

    return True

def expire_guest_active_reservation(
    db: Session,
    guest_session_id: int
) -> bool:

    active_reservation_id = (
        db.query(Reservation.id)
        .filter(
            Reservation.guest_session_id == guest_session_id,
            Reservation.status == ReservationStatus.ACTIVE.value
        )
        .scalar()
    )

    if active_reservation_id is None:
        return False

    return expire_reservation(
        db=db,
        reservation_id=active_reservation_id
    )

def expire_event_reservations(
    db: Session,
    event_id: int,
    now: datetime | None = None
) -> list[int]:

    if now is None:
        now = datetime.now(timezone.utc)

    # Önce etkinliği kilitle
    event = (
        db.query(Event)
        .filter(Event.id == event_id)
        .with_for_update()
        .one_or_none()
    )

    if event is None:
        raise ValueError("Event not found")

    # Süresi dolmuş aktif rezervasyonları bul
    expired_reservation_ids = [
        reservation_id
        for (reservation_id,) in (
            db.query(Reservation.id)
            .filter(
                Reservation.event_id == event_id,
                Reservation.status == ReservationStatus.ACTIVE.value,
                Reservation.expires_at <= now
            )
            .order_by(Reservation.id)
            .all()
        )
    ]

    processed_ids = []

    for reservation_id in expired_reservation_ids:
        if expire_reservation(db, reservation_id, now=now):
            processed_ids.append(reservation_id)

    return processed_ids

def expire_all_expired_reservations(
    db: Session,
    now: datetime | None = None
) -> list[int]:

    if now is None:
        now = datetime.now(timezone.utc)

    event_rows = (
        db.query(Reservation.event_id)
        .filter(
            Reservation.status == ReservationStatus.ACTIVE.value,
            Reservation.expires_at <= now
        )
        .distinct()
        .order_by(Reservation.event_id)
        .all()
    )

    processed_ids = []

    for (event_id,) in event_rows:
        expired_ids = expire_event_reservations(
            db=db,
            event_id=event_id,
            now=now
        )

        processed_ids.extend(expired_ids)

    return processed_ids