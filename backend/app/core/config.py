from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str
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
