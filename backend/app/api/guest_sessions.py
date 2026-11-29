from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.services.guest_session_service import create_guest_session
from app.api.dependencies import require_guest_session
from app.models.guest_session import GuestSession
from app.api.dependencies import require_allowed_origin

router = APIRouter(
    prefix="/guest-sessions",
    tags=["guest-sessions"]
)


@router.post(
    "",
    status_code=201,
    dependencies=[Depends(require_allowed_origin)]
)
def create_guest_session_endpoint(
    response: Response,
    db: Session = Depends(get_db)
    ):
    token, session = create_guest_session(db)

    response.set_cookie(
        key="et_session",
        value=token,
        httponly=True,
        secure=settings.session_cookie_secure,
        samesite="lax",
        max_age=settings.guest_session_ttl_seconds,
        path="/"
    )

    return {
        "id": session.id,
        "message": "Guest session created"
    }

@router.get("/current")
def get_current_guest_session(
    session: GuestSession = Depends(require_guest_session)
):
    return {
        "id": session.id,
        "expires_at": session.expires_at.isoformat()
    }