
from datetime import datetime, timezone
from hashlib import sha256
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.api.dependencies import require_allowed_origin, require_guest_session
from app.core.database import get_db
from app.models.guest_session import GuestSession
from app.models.idempotency_record import IdempotencyRecord
from app.models.order import Order
from app.models.reservation import ReservationStatus
from app.schemas.email_delivery import (
    EmailDeliveryItemResponse,
    EmailDeliveryListResponse,
    EmailDeliveryRequest,
)
from app.services.email_service import (
    EmailDeliveryError,
    request_order_email_delivery,
    list_order_email_deliveries,
)
from app.services.pdf_service import generate_order_tickets_pdf
from app.services.reservation_service import (
    lock_event_for_reservation,
    lock_guest,
    lock_owned_reservation,
    lock_reservation_seats,
)
from app.services.ticket_service import create_tickets_for_order

router = APIRouter(tags=["orders"])


def order_result(order: Order) -> dict:
    return {
        "id": order.id,
        "reservation_id": order.reservation_id,
        "total_price_kurus": order.total_price_kurus,
        "currency": order.currency,
        "tickets": [
            {
                "id": ticket.id,
                "seat_id": ticket.seat_id,
                "ticket_code": ticket.ticket_code,
            }
            for ticket in sorted(order.tickets, key=lambda item: item.seat_id)
        ],
    }


@router.post(
    "/events/{event_id}/reservations/{reservation_id}/purchase",
    status_code=201,
    dependencies=[Depends(require_allowed_origin)],
)
def purchase(
    event_id: int,
    reservation_id: int,
    response: Response,
    idempotency_key: Annotated[
        str,
        Header(min_length=1, max_length=100, pattern=r"^\S+$"),
    ],
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    try:
        lock_guest(db, guest.id)

        owner_key = f"guest:{guest.id}"
        request_hash = sha256(
            f"{event_id}:{reservation_id}".encode()
        ).hexdigest()

        record = (
            db.query(IdempotencyRecord)
            .filter_by(owner_key=owner_key, key=idempotency_key)
            .one_or_none()
        )

        if record is not None:
            if record.request_hash != request_hash:
                raise HTTPException(
                    409,
                    "Idempotency key already used for another purchase",
                )

            response.status_code = 200
            return order_result(record.order)

        event = lock_event_for_reservation(db, event_id)

        reservation = lock_owned_reservation(
            db, event_id, reservation_id, guest.id
        )

        if (
            reservation.status != ReservationStatus.ACTIVE.value
            or reservation.expires_at <= datetime.now(timezone.utc)
        ):
            raise HTTPException(409, "Reservation is not active")

        seats = lock_reservation_seats(db, reservation)

        order = Order(
            reservation_id=reservation.id,
            guest_session_id=guest.id,
            total_price_kurus=sum(
                item.unit_price_kurus for item in reservation.items
            ),
        )

        db.add(order)
        db.flush()

        items = {
            item.event_seat_id: item
            for item in reservation.items
        }

        create_tickets_for_order(
            db,
            order,
            [items[seat.id] for seat in seats],
            session_id=f"g:{guest.id}",
        )

        for seat in seats:
            seat.current_reservation_id = None

        reservation.status = ReservationStatus.PURCHASED.value
        event.version += 1

        db.add(
            IdempotencyRecord(
                owner_key=owner_key,
                key=idempotency_key,
                request_hash=request_hash,
                order_id=order.id,
            )
        )

        result = order_result(order)

        db.commit()
        return result

    except ValueError as error:
        db.rollback()
        message = str(error)

        if message in {"Event not found", "Reservation not found"}:
            raise HTTPException(404, message) from error

        if message in {
            "Guest session expired",
            "Guest session not found",
        }:
            raise HTTPException(401, message) from error

        if message == "Event sales are closed":
            raise HTTPException(409, message) from error

        raise

    except Exception:
        db.rollback()
        raise


def owned_order(
    db: Session,
    order_id: int,
    guest_id: int,
    *,
    lock: bool = False,
) -> Order:
    query = db.query(Order).filter_by(
        id=order_id,
        guest_session_id=guest_id,
    )

    order = (
        query.with_for_update() if lock else query
    ).one_or_none()

    if order is None:
        raise HTTPException(404, "Order not found")

    return order


@router.get("/orders/{order_id}/tickets.pdf")
def download_order_tickets(
    order_id: int,
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    owned_order(db, order_id, guest.id)

    return Response(
        content=generate_order_tickets_pdf(db, order_id),
        media_type="application/pdf",
        headers={
            "Content-Disposition": (
                f'attachment; filename="order-{order_id}-tickets.pdf"'
            ),
            "Cache-Control": "private, no-store",
        },
    )


@router.post(
    "/orders/{order_id}/email-deliveries",
    status_code=202,
    response_model=EmailDeliveryItemResponse,
    dependencies=[Depends(require_allowed_origin)],
)
def send_order_tickets(
    order_id: int,
    request: EmailDeliveryRequest,
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    # Serialize the cooldown check and enqueue for this order.
    owned_order(db, order_id, guest.id, lock=True)

    try:
        delivery = request_order_email_delivery(
            db,
            order_id,
            request.email,
        )

    except EmailDeliveryError as error:
        db.rollback()
        return JSONResponse(
            status_code=error.status_code,
            content=error.to_envelope(),
        )

    return EmailDeliveryItemResponse(
        delivery_id=delivery.id,
        status=delivery.status,
        attempts=delivery.attempts,
    )


# NEW: Get email delivery statuses for an owned order.
@router.get(
    "/orders/{order_id}/email-deliveries",
    response_model=EmailDeliveryListResponse,
)
def get_order_email_deliveries(
    order_id: int,
    guest: GuestSession = Depends(require_guest_session),
    db: Session = Depends(get_db),
):
    # Only the order owner can view delivery statuses.
    owned_order(db, order_id, guest.id)

    deliveries = list_order_email_deliveries(
        db=db,
        order_id=order_id,
    )

    return EmailDeliveryListResponse(
        items=[
            EmailDeliveryItemResponse(
                delivery_id=delivery.id,
                status=delivery.status,
                attempts=delivery.attempts,
                sent_at=delivery.sent_at,
                last_error=(
                    "Email delivery failed"
                    if delivery.status == "FAILED"
                    else None
                ),
            )
            for delivery in deliveries
        ]
    )