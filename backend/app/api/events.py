import asyncio

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.database import SessionLocal, get_db
from app.models.event import Event
from app.models.event_seat import EventSeat
from app.models.seat import Seat
from app.models.ticket_category import TicketCategory

router = APIRouter(tags=["events"])


@router.get("/events")
def list_events(db: Session = Depends(get_db)):
    return [
        {"id": event.id, "name": event.name, "starts_at": event.starts_at,
         "sales_open": event.sales_open}
        for event in db.query(Event).order_by(Event.starts_at, Event.id)
    ]


def event_snapshot(db: Session, event_id: int, known_version: int | None = None):
    # Hold a shared event lock while reading the seats so the version matches their state.
    event = db.query(Event).filter_by(id=event_id).with_for_update(read=True).one_or_none()
    if event is None:
        raise HTTPException(404, "Event not found")
    if known_version == event.version:
        return None
    rows = (
        db.query(EventSeat, Seat, TicketCategory.name)
        .join(Seat, Seat.id == EventSeat.seat_id)
        .join(TicketCategory, TicketCategory.id == EventSeat.category_id)
        .filter(EventSeat.event_id == event_id)
        .order_by(Seat.row_order, Seat.number, Seat.id)
        .all()
    )
    return {
        "event_id": event.id, "version": event.version,
        "seats": [
            {"id": seat.id, "row": seat.row_label, "number": seat.number,
             "status": inventory.status.value, "price_kurus": inventory.price_kurus,
             "category_name": category_name, "segment_id": seat.segment_id,
             "x": seat.x, "y": seat.y}
            for inventory, seat, category_name in rows
        ],
    }


@router.get("/events/{event_id}/seats")
def get_event_seats(event_id: int, db: Session = Depends(get_db)):
    return event_snapshot(db, event_id)


def read_snapshot(event_id: int, version: int | None):
    with SessionLocal() as db:
        return event_snapshot(db, event_id, version)


@router.websocket("/ws/events/{event_id}")
async def event_socket(websocket: WebSocket, event_id: int):
    allowed = {origin.strip() for origin in settings.allowed_origins.split(",")}
    if websocket.headers.get("origin") not in allowed:
        await websocket.close(code=1008)
        return

    try:
        snapshot = await run_in_threadpool(read_snapshot, event_id, None)
    except HTTPException:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    try:
        await websocket.send_json(snapshot)
        version = snapshot["version"]
        while True:
            # Database versions also cover cleanup and writes handled by other workers.
            try:
                await asyncio.wait_for(websocket.receive_text(), timeout=1)
            except TimeoutError:
                pass
            snapshot = await run_in_threadpool(read_snapshot, event_id, version)
            if snapshot is not None:
                await websocket.send_json(snapshot)
                version = snapshot["version"]
    except (WebSocketDisconnect, OSError):
        return
    except HTTPException:
        await websocket.close(code=1008)
