from fastapi import FastAPI
from app.api.seats import router as seats_router
from app.api.tickets import router as tickets_router
from app.api.guest_sessions import router as guest_sessions_router
from app.core.database import SessionLocal
import asyncio
import logging
from contextlib import asynccontextmanager
from app.services.reservation_cleanup_worker import run_cleanup_once
from app.api.reservations import router as reservations_router
from app.api.events import router as events_router
from app.api.orders import router as orders_router
from app.api.checkin import router as checkin_router
from app.services.email_service import process_pending_email_deliveries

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


def process_email_batch():
    with SessionLocal() as db:
        process_pending_email_deliveries(db, batch_size=1)


async def email_delivery_loop(stop_event: asyncio.Event):
    while not stop_event.is_set():
        try:
            await asyncio.to_thread(process_email_batch)
        except Exception:
            logger.exception("Email delivery worker failed")

        try:
            await asyncio.wait_for(stop_event.wait(), timeout=5)
        except TimeoutError:
            pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    stop_event = asyncio.Event()

    cleanup_task = asyncio.create_task(
        reservation_cleanup_loop(stop_event)
    )

    email_task = asyncio.create_task(email_delivery_loop(stop_event))
    logger.info("Reservation cleanup worker started")

    try:
        yield
    finally:
        stop_event.set()
        await asyncio.gather(cleanup_task, email_task)

        logger.info("Reservation cleanup worker stopped")

app = FastAPI(lifespan=lifespan)

app.include_router(seats_router)
app.include_router(tickets_router)
app.include_router(guest_sessions_router)
app.include_router(reservations_router)
app.include_router(events_router)
app.include_router(orders_router)
app.include_router(checkin_router)

@app.get("/")
def root():
    return {"message": "Cinema Ticketing Backend"}

