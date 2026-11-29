from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import generate_session_token, hash_session_token
from app.models.guest_session import GuestSession


def create_guest_session(db: Session):
    token = generate_session_token()

    token_hash = hash_session_token(token)

    expires_at = datetime.now(timezone.utc) + timedelta(
        seconds=settings.guest_session_ttl_seconds
    )

    session = GuestSession(
        token_hash=token_hash,
        expires_at=expires_at
    )

    db.add(session)
    db.commit()
    db.refresh(session)

    return token, session

def get_valid_guest_session(db: Session, token: str):
    if not token:
        return None

    token_hash = hash_session_token(token)

    session = (
        db.query(GuestSession)
        .filter(GuestSession.token_hash == token_hash)
        .first()
    )

    if session is None:
        return None

    if session.expires_at <= datetime.now(timezone.utc):
        return None

    return session