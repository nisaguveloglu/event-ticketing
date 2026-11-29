from sqlalchemy.orm import Session

from app.models.seat import Seat
from app.models.event_seat import EventSeat
from app.models.seat_segment import SeatSegment


def load_event_segments(db: Session, event_id: int, released_reservation_id: int | None = None):
    rows = (
        db.query(Seat, EventSeat, SeatSegment)
        .join(EventSeat, EventSeat.seat_id == Seat.id)
        .join(SeatSegment, Seat.segment_id == SeatSegment.id)
        .filter(EventSeat.event_id == event_id)
        .order_by(Seat.segment_id, Seat.number)
        .all()
    )

    segments = {}
    seat_ids = {}
    exempt_segment_ids = set()

    for seat, event_seat, segment in rows:
        status = event_seat.status.value
        if released_reservation_id is not None and event_seat.current_reservation_id == released_reservation_id:
            status = "AVAILABLE"
        segments.setdefault(segment.id, []).append(status)
        seat_ids.setdefault(segment.id, []).append(seat.id)

        if segment.orphan_exempt:
            exempt_segment_ids.add(segment.id)

    return segments, seat_ids, exempt_segment_ids
