import logging

from app.core.database import SessionLocal
from app.services.reservation_expiration_service import (
    expire_reservation,
    find_expired_reservations,
)


logger = logging.getLogger(__name__)


def run_cleanup_once() -> list[int]:

    # Önce süresi dolmuş rezervasyonları belirle.
    with SessionLocal() as db:
        reservation_ids = [
            reservation.id
            for reservation in find_expired_reservations(db)
        ]

    processed_ids = []

    # Her rezervasyonu ayrı transaction içinde işle.
    for reservation_id in reservation_ids:
        try:
            with SessionLocal() as db:
                with db.begin():
                    expired = expire_reservation(
                        db=db,
                        reservation_id=reservation_id,
                    )

            if expired:
                processed_ids.append(reservation_id)

        except Exception:
            logger.exception(
                "Reservation cleanup failed for reservation %s",
                reservation_id,
            )

    return processed_ids