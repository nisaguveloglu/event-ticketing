from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest

from app.core.database import engine
from app.models.event_seat import EventSeat
from app.models.idempotency_record import IdempotencyRecord
from app.models.order import Order
from app.models.reservation import Reservation
from app.models.ticket import Ticket
from app.services.reservation_cleanup_worker import run_cleanup_once
from app.services.seed_service import run_s1_demo_seed
from app.services import ticket_service

ORIGIN = {"Origin": "http://localhost:5173"}
EVENT = "/events/1"
RESERVATIONS = f"{EVENT}/reservations"


@pytest.fixture
def guest(client):
    run_s1_demo_seed(engine)
    assert client.post("/guest-sessions", headers=ORIGIN).status_code == 201
    # TestClient uses HTTP, so send the production-style Secure cookie explicitly.
    return {**ORIGIN, "Cookie": f"et_session={client.cookies['et_session']}"}


def reserve(client, guest, seat_ids=(2, 3)):
    response = client.post(RESERVATIONS, headers=guest, json={"seat_ids": seat_ids})
    assert response.status_code == 201, response.text
    return response.json()


def test_patch_validates_owner_orphans_and_preserves_expiry(client, guest):
    reservation = reserve(client, guest)
    path = f"{RESERVATIONS}/{reservation['id']}"
    patch = {"seat_ids": [3, 4]}
    assert client.patch(path, headers={"Cookie": guest["Cookie"]}, json=patch).status_code == 403
    assert client.post("/guest-sessions", headers=ORIGIN).status_code == 201
    stranger = {**ORIGIN, "Cookie": f"et_session={client.cookies['et_session']}"}
    assert client.patch(path, headers=stranger, json=patch).status_code == 404
    assert client.patch(path, headers=guest, json={"seat_ids": [2, 4]}).status_code == 409
    assert client.get(path, headers=guest).json() == reservation

    patch = {"seat_ids": [4, 5]}
    response = client.patch(path, headers=guest, json=patch)
    assert response.status_code == 200, response.text
    assert response.json()["expires_at"] == reservation["expires_at"]
    assert client.get(f"{RESERVATIONS}/current", headers=guest).json()["seat_ids"] == patch["seat_ids"]
    assert client.delete(path, headers=guest).json()["status"] == "RELEASED"


def test_concurrent_purchase_replays_single_order(client, guest, db_session):
    reservation = reserve(client, guest)
    path = f"{RESERVATIONS}/{reservation['id']}/purchase"
    headers = {**guest, "Idempotency-Key": "same-purchase"}
    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(lambda _: client.post(path, headers=headers), range(2))
    assert sorted([first.status_code, second.status_code]) == [200, 201]
    assert first.json() == second.json()
    assert len(first.json()["tickets"]) == 2
    assert db_session.query(Order).count() == 1
    assert db_session.query(IdempotencyRecord).count() == 1
    for seat in db_session.query(EventSeat).filter(EventSeat.event_id == 1, EventSeat.seat_id.in_([2, 3])):
        assert seat.status.value == "SOLD"
        assert seat.current_reservation_id is None
    assert client.post(f"{RESERVATIONS}/999/purchase", headers=headers).status_code == 409
    other_key = {**headers, "Idempotency-Key": "another-purchase"}
    assert client.post(path, headers=other_key).status_code == 409


def test_second_ticket_failure_rolls_back_purchase(client, guest, db_session, monkeypatch):
    reservation = reserve(client, guest)
    original = ticket_service.create_ticket_for_order_item

    def fail_second(db, order, event_seat, **kwargs):
        if event_seat.seat_id == 3:
            raise RuntimeError("simulated second ticket failure")
        return original(db, order, event_seat, **kwargs)

    monkeypatch.setattr(ticket_service, "create_ticket_for_order_item", fail_second)
    with pytest.raises(RuntimeError, match="simulated second ticket failure"):
        client.post(f"{RESERVATIONS}/{reservation['id']}/purchase",
                    headers={**guest, "Idempotency-Key": "failed-purchase"})
    assert db_session.query(Order).count() == 0
    assert db_session.query(IdempotencyRecord).count() == 0
    assert db_session.query(Ticket).filter_by(order_id=None).count() == db_session.query(Ticket).count()
    assert db_session.get(Reservation, reservation["id"]).status == "ACTIVE"
    assert db_session.query(EventSeat).filter_by(current_reservation_id=reservation["id"]).count() == 2


def test_socket_observes_committed_reservation_and_cleanup(client, guest, db_session):
    with client.websocket_connect("/ws/events/1", headers=ORIGIN) as socket:
        initial = socket.receive_json()
        reservation = reserve(client, guest)
        updated = socket.receive_json()
        assert updated["event_id"] == 1
        assert updated["version"] > initial["version"]
        assert {seat["id"] for seat in updated["seats"] if seat["status"] == "LOCKED"} == {2, 3}

        db_session.get(Reservation, reservation["id"]).expires_at = (
            datetime.now(timezone.utc) - timedelta(seconds=1)
        )
        db_session.commit()
        assert client.post(
            f"{RESERVATIONS}/{reservation['id']}/purchase",
            headers={**guest, "Idempotency-Key": "expired"},
        ).status_code == 409
        run_cleanup_once()
        expired = socket.receive_json()
        assert expired["version"] > updated["version"]
        states = {seat["id"]: seat["status"] for seat in expired["seats"]}
        assert states[2] == states[3] == "AVAILABLE"


def test_concurrent_patch_and_competing_create_cannot_share_seat(client, guest):
    reservation = reserve(client, guest)
    assert client.post("/guest-sessions", headers=ORIGIN).status_code == 201
    stranger = {**ORIGIN, "Cookie": f"et_session={client.cookies['et_session']}"}
    with ThreadPoolExecutor(max_workers=2) as pool:
        patch = pool.submit(
            client.patch, f"{RESERVATIONS}/{reservation['id']}",
            headers=guest, json={"seat_ids": [2, 3, 4, 5]},
        )
        create = pool.submit(client.post, RESERVATIONS, headers=stranger, json={"seat_ids": [4, 5]})
        results = [patch.result(timeout=10), create.result(timeout=10)]
    assert sorted(response.status_code for response in results) in ([200, 409], [201, 409])
    other_event = client.get("/events/2/seats").json()
    assert {seat["status"] for seat in other_event["seats"] if seat["id"] in [2, 3, 4, 5]} == {"AVAILABLE"}


def test_order_pdf_and_email_are_owner_only_and_email_reaches_worker(client, guest, db_session, monkeypatch):
    from app.main import process_email_batch
    from app.models.email_delivery import EmailDelivery
    from app.services import email_service
    from app.services.pdf_service import extract_and_decode_qrs_from_pdf_bytes

    held = reserve(client, guest)
    bought = client.post(
        f"{RESERVATIONS}/{held['id']}/purchase",
        headers={**guest, "Idempotency-Key": "delivery"},
    ).json()
    order_url = f"/orders/{bought['id']}"
    pdf_url = f"{order_url}/tickets.pdf"
    email_url = f"{order_url}/email-deliveries"
    recipient = {"email": "buyer@example.test"}
    # Önce TestClient'ın sakladığı oturum çerezini temizle.
    client.cookies.clear()
    assert client.get(pdf_url).status_code == 401
    assert client.post("/guest-sessions", headers=ORIGIN).status_code == 201
    stranger = {**ORIGIN, "Cookie": f"et_session={client.cookies['et_session']}"}
    assert client.get(pdf_url, headers=stranger).status_code == 404
    assert client.post(email_url, headers=stranger, json=recipient).status_code == 404
    assert client.post(email_url, headers={"Cookie": guest["Cookie"]}, json=recipient).status_code == 403
    assert client.post(email_url, headers=guest, json={"email": "bad"}).status_code == 422

    download = client.get(pdf_url, headers=guest)
    assert download.status_code == 200
    assert download.headers["content-type"] == "application/pdf"
    assert download.headers["cache-control"] == "private, no-store"
    codes = {ticket["ticket_code"] for ticket in bought["tickets"]}
    assert set(extract_and_decode_qrs_from_pdf_bytes(download.content)) == codes

    sent = []
    def send(address, subject, body, pdf, order_id):
        sent.append((address, pdf, order_id))

    monkeypatch.setattr(email_service, "_default_smtp_sender", send)
    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(lambda _: client.post(email_url, headers=guest, json=recipient), range(2)))
    assert sorted(result.status_code for result in outcomes) == [202, 429]
    process_email_batch()
    delivery = db_session.query(EmailDelivery).one()
    assert delivery.status == "SENT"
    assert delivery.attempts == 1
    assert len(sent) == 1
    assert sent[0][0] == recipient["email"]
    assert set(extract_and_decode_qrs_from_pdf_bytes(sent[0][1])) == codes


def test_staff_checkin_rejects_guests_wrong_event_and_duplicate(client, guest, monkeypatch):
    from pydantic import SecretStr

    from app.core.config import settings

    held = reserve(client, guest)
    order = client.post(
        f"{RESERVATIONS}/{held['id']}/purchase",
        headers={**guest, "Idempotency-Key": "checkin"},
    ).json()
    body = {"event_id": 1, "ticket_code": order["tickets"][0]["ticket_code"]}
    monkeypatch.setattr(settings, "checkin_staff_token", None)
    assert client.post("/check-ins", headers=guest, json=body).status_code == 503
    monkeypatch.setattr(settings, "checkin_staff_token", SecretStr("test-staff-credential"))
    assert client.post("/check-ins", headers=guest, json=body).status_code == 401
    staff = {"Authorization": "Bearer test-staff-credential"}
    wrong_event = client.post("/check-ins", headers=staff, json={**body, "event_id": 2})
    assert wrong_event.status_code == 409
    assert wrong_event.json()["error"]["code"] == "WRONG_EVENT"

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(lambda _: client.post("/check-ins", headers=staff, json=body), range(2)))
    assert sorted(result.status_code for result in outcomes) == [200, 409]
    accepted = next(result.json() for result in outcomes if result.status_code == 200)
    rejected = next(result.json() for result in outcomes if result.status_code == 409)
    assert accepted["result"] == "ACCEPTED"
    assert rejected["error"]["code"] == "TICKET_ALREADY_USED"


def test_event_inventory_uses_event_price_and_seeded_aisle(client, guest):
    snapshot = client.get(f"{EVENT}/seats").json()
    seats = {seat["id"]: seat for seat in snapshot["seats"]}
    assert seats[5]["x"] == 5 and seats[6]["x"] == 7
    assert seats[5]["segment_id"] != seats[6]["segment_id"]
    assert seats[5]["category_name"]
    assert client.get("/seats/").status_code == 410
    held = reserve(client, guest)
    assert held["total_price_kurus"] == sum(seats[seat]["price_kurus"] for seat in held["seat_ids"])


def test_expired_hold_cannot_be_sold_during_cleanup_and_rebooking(client, guest, db_session):
    held = reserve(client, guest)
    db_session.get(Reservation, held["id"]).expires_at = (
        datetime.now(timezone.utc) - timedelta(seconds=1)
    )
    db_session.commit()
    assert client.post("/guest-sessions", headers=ORIGIN).status_code == 201
    next_guest = {**ORIGIN, "Cookie": f"et_session={client.cookies['et_session']}"}

    with ThreadPoolExecutor(max_workers=3) as pool:
        cleanup = pool.submit(run_cleanup_once)
        purchase = pool.submit(
            client.post, f"{RESERVATIONS}/{held['id']}/purchase",
            headers={**guest, "Idempotency-Key": "expired-race"},
        )
        rebook = pool.submit(reserve, client, next_guest)
        cleanup.result(timeout=10)
        assert purchase.result(timeout=10).status_code == 409
        replacement = rebook.result(timeout=10)

    db_session.expire_all()
    assert db_session.get(Reservation, held["id"]).status == "EXPIRED"
    assert db_session.query(Order).count() == 0
    inventory = db_session.query(EventSeat).filter_by(current_reservation_id=replacement["id"]).all()
    assert {seat.seat_id for seat in inventory} == {2, 3}
    assert all(seat.status.value == "LOCKED" for seat in inventory)

def test_email_delivery_status_endpoint(client, guest, db_session):
    from app.models.email_delivery import EmailDelivery

    held = reserve(client, guest)

    purchase = client.post(
        f"{RESERVATIONS}/{held['id']}/purchase",
        headers={**guest, "Idempotency-Key": "email-status-test"},
    )

    assert purchase.status_code == 201
    order_id = purchase.json()["id"]
    url = f"/orders/{order_id}/email-deliveries"

    # İlk başta gönderim kaydı yok.
    response = client.get(url, headers=guest)
    assert response.status_code == 200
    assert response.json() == {"items": []}

    # Başka kullanıcı siparişin durumlarını göremez.
    assert client.post("/guest-sessions", headers=ORIGIN).status_code == 201
    stranger = {
        **ORIGIN,
        "Cookie": f"et_session={client.cookies['et_session']}",
    }
    assert client.get(url, headers=stranger).status_code == 404

    # Üç farklı gönderim durumunu test veritabanına ekle.
    future = datetime.now(timezone.utc) + timedelta(hours=1)

    for status, attempts in [
        ("PENDING", 0),
        ("SENT", 1),
        ("FAILED", 3),
    ]:
        db_session.add(
            EmailDelivery(
                order_id=order_id,
                recipient="test@example.com",
                status=status,
                attempts=attempts,
                next_attempt_at=future if status == "PENDING" else None,
                last_error="SMTP password=secret" if status == "FAILED" else None,
            )
        )

    db_session.commit()

    response = client.get(url, headers=guest)

    assert response.status_code == 200
    items = response.json()["items"]

    assert [item["status"] for item in items] == [
        "PENDING", "SENT", "FAILED"
    ]

    assert [item["attempts"] for item in items] == [0, 1, 3]
    assert items[2]["last_error"] == "Email delivery failed"

    print("Email delivery status endpoint tests passed")