import hashlib
import secrets


def generate_session_token():
    token = secrets.token_urlsafe(32)
    return token


def hash_session_token(token):
    token_bytes = token.encode("utf-8")
    token_hash = hashlib.sha256(token_bytes).hexdigest()
    return token_hash