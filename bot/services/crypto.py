"""Application-layer field encryption using Fernet symmetric encryption."""

import json
import logging
from datetime import date
from typing import Any

from cryptography.fernet import Fernet, InvalidToken

logger = logging.getLogger(__name__)

_fernet_instance: Fernet | None = None


def get_fernet(key: str | None = None) -> Fernet:
    """Get or initialize the Fernet cipher instance."""
    global _fernet_instance
    if _fernet_instance is not None and key is None:
        return _fernet_instance

    if not key:
        from bot.config import settings

        key = settings.encryption_key

    if not key:
        # Development / test ephemeral key
        logger.warning("No ENCRYPTION_KEY set; generating ephemeral in-memory key.")
        key = Fernet.generate_key().decode()

    key_bytes = key.strip().encode() if isinstance(key, str) else key

    _fernet_instance = Fernet(key_bytes)
    return _fernet_instance


def set_fernet_key(key: str) -> None:
    """Explicitly set the encryption key (useful for tests)."""
    global _fernet_instance
    _fernet_instance = Fernet(key.strip().encode())


def encrypt_str(plain_text: str | None) -> str | None:
    """Encrypt a plain text string into a URL-safe base64 token."""
    if plain_text is None:
        return None
    fernet = get_fernet()
    token = fernet.encrypt(plain_text.encode("utf-8"))
    return token.decode("utf-8")


def decrypt_str(cipher_text: str | None) -> str | None:
    """Decrypt a ciphertext token back into plain text."""
    if cipher_text is None:
        return None
    fernet = get_fernet()
    try:
        data = fernet.decrypt(cipher_text.encode("utf-8"))
        return data.decode("utf-8")
    except InvalidToken as exc:
        logger.error("Failed to decrypt field with current encryption key.")
        raise ValueError("Invalid encryption key or corrupted ciphertext") from exc


def encrypt_date(d: date | None) -> str | None:
    """Encrypt a calendar date (ISO 8601 string) into ciphertext."""
    if d is None:
        return None
    return encrypt_str(d.isoformat())


def decrypt_date(cipher_text: str | None) -> date | None:
    """Decrypt ciphertext into a calendar date."""
    if cipher_text is None:
        return None
    plain = decrypt_str(cipher_text)
    if not plain:
        return None
    return date.fromisoformat(plain)


def encrypt_json(obj: Any) -> str | None:
    """Encrypt JSON-serializable data."""
    if obj is None:
        return None
    return encrypt_str(json.dumps(obj, separators=(",", ":")))


def decrypt_json(cipher_text: str | None) -> Any:
    """Decrypt ciphertext into JSON-deserialized data."""
    if cipher_text is None:
        return None
    plain = decrypt_str(cipher_text)
    if not plain:
        return None
    return json.loads(plain)
