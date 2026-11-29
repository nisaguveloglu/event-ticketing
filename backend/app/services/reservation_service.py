from app.models.event_seat import EventSeat
from app.models.seat import SeatStatus
from app.services.orphan_seat_service import find_orphan_violations
from sqlalchemy.orm import Session
from app.models.event import Event
from datetime import datetime, timedelta, timezone
from app.models.reservation import Reservation, ReservationStatus
from app.models.reservation_item import ReservationItem
from app.models.guest_session import GuestSession
from app.services.reservation_expiration_service import (
    expire_guest_active_reservation,
    expire_event_reservations,
    expire_reservation,
)

def lock_event_for_reservation(db: Session, event_id: int) -> Event:
    event = (
        db.query(Event)
        .filter(Event.id == event_id)
        .with_for_update()
        .first()
    )

    if event is None:
        raise ValueError("Event not found")

    if not event.sales_open:
        raise ValueError("Event sales are closed")

    return event

def lock_selected_event_seats(
    db: Session,
    event_id: int,
    seat_ids: list[int]
) -> list[EventSeat]:

    event_seats = (
        db.query(EventSeat)
        .filter(
            EventSeat.event_id == event_id,
            EventSeat.seat_id.in_(seat_ids)
        )
        .order_by(EventSeat.seat_id)
        .with_for_update()
        .all()
    )

    if len(event_seats) != len(seat_ids):
        raise ValueError("Some seats were not found")

    for event_seat in event_seats:
        if event_seat.status != SeatStatus.AVAILABLE:
            raise ValueError("Some seats are not available")

    return event_seats

def validate_no_orphan_seats(
    db: Session,
    event_id: int,
    seat_ids: list[int]
) -> None:

    violations = find_orphan_violations(
        db,
        event_id,
        seat_ids
    )

    if violations:
        raise ValueError(
            f"Orphan seat violation: {violations}"
        )

def create_reservation(
    db: Session,
    event_id: int,
    guest_session_id: int,
    seat_ids: list[int]
) -> Reservation:

    if not 1 <= len(seat_ids) <= 6:
        raise ValueError("Select between 1 and 6 seats")

    if len(seat_ids) != len(set(seat_ids)):
        raise ValueError("Duplicate seat IDs")

    # Misafir oturumunu kilitle.
    guest = (
        db.query(GuestSession)
        .filter(GuestSession.id == guest_session_id)
        .with_for_update()
        .one_or_none()
    )

    if guest is None:
        raise ValueError("Guest session not found")

    if guest.expires_at <= datetime.now(timezone.utc):
        raise ValueError("Guest session expired")

    # Kullanıcının mevcut aktif rezervasyonunun etkinliğini bul.
    active_event_id = (
        db.query(Reservation.event_id)
        .filter(
            Reservation.guest_session_id == guest_session_id,
            Reservation.status == ReservationStatus.ACTIVE.value
        )
        .scalar()
    )

    # Kilitlenecek etkinlikleri belirle.
    event_ids_to_lock = {event_id}

    if active_event_id is not None:
        event_ids_to_lock.add(active_event_id)

    # Etkinlikleri her zaman ID sırasıyla kilitle.
    for id_to_lock in sorted(event_ids_to_lock):
        if id_to_lock == event_id:
            event = lock_event_for_reservation(db, id_to_lock)
        else:
            (
                db.query(Event)
                .filter(Event.id == id_to_lock)
                .with_for_update()
                .one()
            )

    # Kilitler alındıktan sonra eski rezervasyonu temizle.
    expire_guest_active_reservation(
        db=db,
        guest_session_id=guest_session_id
    )

    #bu etkinlikteki süresi dolmuş rezervasyonları temizle.
    expire_event_reservations(
        db=db,
        event_id=event_id
    )

    existing = (
        db.query(Reservation)
        .filter(
            Reservation.guest_session_id == guest_session_id,
            Reservation.status == ReservationStatus.ACTIVE.value
        )
        .first()
    )

    if existing:
        raise ValueError("Guest already has an active reservation")

    event_seats = lock_selected_event_seats(
        db, event_id, seat_ids
    )

    validate_no_orphan_seats(db, event_id, seat_ids)

    now = datetime.now(timezone.utc)

    reservation = Reservation(
        event_id=event_id,
        guest_session_id=guest_session_id,
        status=ReservationStatus.ACTIVE.value,
        created_at=now,
        expires_at=now + timedelta(seconds=300)
    )

    db.add(reservation)
    db.flush()

    for event_seat in event_seats:
        item = ReservationItem(
            reservation_id=reservation.id,
            event_seat_id=event_seat.id,
            unit_price_kurus=event_seat.price_kurus
        )

        db.add(item)

        event_seat.status = SeatStatus.LOCKED
        event_seat.current_reservation_id = reservation.id

    event.version += 1

    db.flush()

    return reservation

def release_owned_reservation(
    db: Session,
    event_id: int,
    reservation_id: int,
    guest_session_id: int,
) -> Reservation:

    # Önce etkinliği kilitle.
    event = (
        db.query(Event)
        .filter(Event.id == event_id)
        .with_for_update()
        .one_or_none()
    )

    if event is None:
        raise ValueError("Reservation not found")

    # Rezervasyonun gerçekten bu misafire ait olduğunu doğrula.
    reservation = (
        db.query(Reservation)
        .filter(
            Reservation.id == reservation_id,
            Reservation.event_id == event_id,
            Reservation.guest_session_id == guest_session_id,
        )
        .with_for_update()
        .one_or_none()
    )

    if reservation is None:
        raise ValueError("Reservation not found")

    # Önceden sonlanmış rezervasyonları değiştirme.
    if reservation.status in (
        ReservationStatus.RELEASED.value,
        ReservationStatus.EXPIRED.value,
    ):
        return reservation

    if reservation.status != ReservationStatus.ACTIVE.value:
        raise ValueError("Reservation cannot be cancelled")

    # Süresi zaten dolmuşsa iptal yerine expire et.
    if reservation.expires_at <= datetime.now(timezone.utc):
        expire_reservation(db, reservation.id)
        return reservation

    # Yalnızca bu rezervasyona bağlı koltukları kilitle.
    seats = (
        db.query(EventSeat)
        .filter(
            EventSeat.event_id == event_id,
            EventSeat.current_reservation_id == reservation.id,
        )
        .order_by(EventSeat.seat_id)
        .with_for_update()
        .all()
    )

    expected_ids = {
    event_seat_id
    for (event_seat_id,) in (
        db.query(ReservationItem.event_seat_id)
        .filter(
            ReservationItem.reservation_id == reservation.id
        )
        .all()
    )
    }

    actual_ids = {seat.id for seat in seats}

    if not expected_ids or expected_ids != actual_ids:
        raise ValueError("Reservation seat mismatch")

    if any(seat.status != SeatStatus.LOCKED for seat in seats):
        raise ValueError("Unexpected seat status")

    # Rezervasyonu serbest bırak.
    reservation.status = ReservationStatus.RELEASED.value

    for seat in seats:
        seat.status = SeatStatus.AVAILABLE
        seat.current_reservation_id = None

    event.version += 1

    db.flush()

    return reservation