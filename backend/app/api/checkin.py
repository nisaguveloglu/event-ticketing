from secrets import compare_digest

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.schemas.checkin import CheckInRequest, CheckInResponse
from app.services.checkin_service import CheckInConflictError, verify_and_check_in_ticket

router = APIRouter(tags=["check-in"])
bearer = HTTPBearer(auto_error=False)


def require_checkin_staff(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    configured = settings.checkin_staff_token
    token = configured.get_secret_value() if configured else ""
    if not token:
        raise HTTPException(503, "Staff check-in is unavailable")
    if credentials is None or not compare_digest(credentials.credentials.encode(), token.encode()):
        raise HTTPException(401, "Invalid staff credential", headers={"WWW-Authenticate": "Bearer"})


@router.post("/check-ins", response_model=CheckInResponse, dependencies=[Depends(require_checkin_staff)])
def check_in(request: CheckInRequest, db: Session = Depends(get_db)):
    try:
        return verify_and_check_in_ticket(db, request.event_id, request.ticket_code)
    except CheckInConflictError as error:
        return JSONResponse(status_code=error.status_code, content=error.to_envelope())
