from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from sqlalchemy import text
from app.api.seats import router as seats_router
from app.api.tickets import router as tickets_router
from app.api.guest_sessions import router as guest_sessions_router
from app.core.database import engine
from app.models import Event, Hall, Seat, SeatLock, Ticket
from app.websocket.manager import manager
import asyncio
import logging
from contextlib import asynccontextmanager
from app.services.reservation_cleanup_worker import run_cleanup_once
from app.api.reservations import router as reservations_router

logger = logging.getLogger("uvicorn.error")


async def reservation_cleanup_loop(
    stop_event: asyncio.Event
):
    while not stop_event.is_set():
        try:
            expired_ids = await asyncio.to_thread(
                run_cleanup_once
            )

            if expired_ids:
                logger.info(
                    "Expired reservations cleaned: %s",
                    expired_ids
                )

        except Exception:
            logger.exception(
                "Reservation cleanup failed"
            )

        try:
            await asyncio.wait_for(
                stop_event.wait(),
                timeout=5
            )
        except TimeoutError:
            pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    stop_event = asyncio.Event()

    cleanup_task = asyncio.create_task(
        reservation_cleanup_loop(stop_event)
    )

    logger.info("Reservation cleanup worker started")

    try:
        yield
    finally:
        stop_event.set()
        await cleanup_task

        logger.info("Reservation cleanup worker stopped")

app = FastAPI(lifespan=lifespan)

app.include_router(seats_router)
app.include_router(tickets_router)
app.include_router(guest_sessions_router)
app.include_router(reservations_router)

@app.get("/")
def root():
    return {"message": "Cinema Ticketing Backend"}


@app.get("/db-test")
def db_test():
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))

    return {"database": "connected"}


@app.websocket("/ws/seats")
async def seat_websocket(websocket: WebSocket):
    await manager.connect(websocket)

    try:
        while True:
            await websocket.receive_text()

    except WebSocketDisconnect:
        manager.disconnect(websocket)