from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from sqlalchemy import text

from app.api.seats import router as seats_router
from app.api.tickets import router as tickets_router
from app.api.guest_sessions import router as guest_sessions_router
from app.core.database import engine
from app.models import Event, Hall, Seat, SeatLock, Ticket
from app.websocket.manager import manager


app = FastAPI()

app.include_router(seats_router)
app.include_router(tickets_router)
app.include_router(guest_sessions_router)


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