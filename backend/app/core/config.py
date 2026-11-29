from pydantic import SecretStr
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str
    checkin_staff_token: SecretStr | None = None
    smtp_host: str = "127.0.0.1"
    smtp_port: int = 1025
    smtp_from: str = "noreply@event-ticketing.local"
    smtp_username: str = ""
    smtp_password: SecretStr | None = None
    guest_session_ttl_seconds: int = 86400
    session_cookie_secure: bool = True
    allowed_origins: str = (
    "http://localhost:5173,"
    "http://127.0.0.1:5173,"
    "http://localhost:8001,"
    "http://127.0.0.1:8001"
    )
    class Config:
        env_file = ".env"


settings = Settings()
