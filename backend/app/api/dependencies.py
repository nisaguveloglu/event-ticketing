from fastapi import Cookie, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.guest_session import GuestSession
from app.services.guest_session_service import get_valid_guest_session
from fastapi import Cookie, Depends, HTTPException, Request
from app.core.config import settings

def require_guest_session(
    et_session: str | None = Cookie(default=None),
    db: Session = Depends(get_db),
) -> GuestSession:

    session = get_valid_guest_session(db, et_session)

    if session is None:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired guest session"
        )

    return session


def require_allowed_origin(request: Request):
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:

        origin = request.headers.get("origin")

        allowed = [
            item.strip()
            for item in settings.allowed_origins.split(",")
        ]

        if origin not in allowed:
            raise HTTPException(
                status_code=403,
                detail="Origin not allowed"
            )