from fastapi import APIRouter, HTTPException

router = APIRouter(
    prefix="/seats",
    tags=["seats"],
)


def legacy_endpoint_disabled():
    raise HTTPException(
        status_code=410,
        detail="Legacy seat operations are disabled. Use the event-scoped inventory and reservation APIs.",
    )


@router.post("/{seat_id}/lock")
def lock_seat_endpoint(seat_id: int):
    legacy_endpoint_disabled()


@router.delete("/{seat_id}/lock")
def release_seat_endpoint(seat_id: int):
    legacy_endpoint_disabled()


@router.post("/{seat_id}/purchase")
def purchase_seat_endpoint(seat_id: int):
    legacy_endpoint_disabled()

@router.get("/")
def get_seats():
    legacy_endpoint_disabled()
