import hashlib
import hmac
import os
import secrets
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional, Sequence, Tuple, Union

from fastapi import Depends, FastAPI, Header, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass

DB_PATH = Path(__file__).resolve().with_name("student_info.db")
DEFAULT_ALLOWED_ORIGINS = [
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
]
SESSION_TTL_HOURS = 24
SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1


def _get_database_url() -> str:
    raw_url = os.getenv("DATABASE_URL", "").strip()
    if raw_url.startswith("postgres://"):
        return "postgresql://" + raw_url[len("postgres://") :]
    return raw_url


def _is_postgres() -> bool:
    return bool(_get_database_url())


def _get_allowed_origins() -> list[str]:
    raw = os.getenv("ALLOWED_ORIGINS", "").strip()
    if not raw:
        return DEFAULT_ALLOWED_ORIGINS
    origins = [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]
    return origins or DEFAULT_ALLOWED_ORIGINS


def _adapt_query(query: str, is_pg: bool) -> str:
    """Convert SQLite '?' placeholders to PostgreSQL '%s' placeholders."""
    return query.replace("?", "%s") if is_pg else query


def _open_connection() -> Tuple[Any, bool]:
    db_url = _get_database_url()
    if db_url:
        import psycopg2
        from psycopg2.extras import RealDictCursor

        conn = psycopg2.connect(db_url, cursor_factory=RealDictCursor)
        return conn, True

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn, False


def _execute(conn: Any, is_pg: bool, query: str, params: Sequence[Any] = ()):
    sql = _adapt_query(query, is_pg)
    if is_pg:
        cur = conn.cursor()
        cur.execute(sql, tuple(params))
        return cur
    return conn.execute(sql, tuple(params))


def _fetchone(conn: Any, is_pg: bool, query: str, params: Sequence[Any] = ()) -> Optional[dict[str, Any]]:
    cur = _execute(conn, is_pg, query, params)
    row = cur.fetchone()
    if is_pg:
        cur.close()
    return dict(row) if row is not None else None


def _fetchall(conn: Any, is_pg: bool, query: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]:
    cur = _execute(conn, is_pg, query, params)
    rows = cur.fetchall()
    if is_pg:
        cur.close()
    return [dict(row) for row in rows]


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
    )
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, n_str, r_str, p_str, salt_hex, hash_hex = stored_hash.split("$", 5)
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n_str),
            r=int(r_str),
            p=int(p_str),
        )
        return hmac.compare_digest(derived, expected)
    except (ValueError, TypeError):
        return False


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _parse_iso_datetime(value: str) -> Optional[datetime]:
    try:
        parsed = datetime.fromisoformat(value)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed
    except (ValueError, TypeError):
        return None


def _extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    return token or None


def initialize_database() -> None:
    conn, is_pg = _open_connection()
    try:
        score_type = "DOUBLE PRECISION" if is_pg else "REAL"
        admin_id_type = "SERIAL PRIMARY KEY" if is_pg else "INTEGER PRIMARY KEY AUTOINCREMENT"

        # 1. students table (final scores only — no raw reps/timings)
        _execute(
            conn,
            is_pg,
            f"""
            CREATE TABLE IF NOT EXISTS students (
                chest_number TEXT,
                scholar_number TEXT PRIMARY KEY,
                name TEXT,
                branch TEXT,
                year TEXT,
                gender TEXT,
                ph_no TEXT,
                email TEXT,
                round1_final_score {score_type} NOT NULL DEFAULT 0,
                round2_final_score {score_type} NOT NULL DEFAULT 0,
                total_final_score {score_type} NOT NULL DEFAULT 0
            )
            """,
        )

        student_columns = {
            "chest_number": "TEXT",
            "scholar_number": "TEXT",
            "name": "TEXT",
            "branch": "TEXT",
            "year": "TEXT",
            "gender": "TEXT",
            "ph_no": "TEXT",
            "email": "TEXT",
            "round1_final_score": f"{score_type} NOT NULL DEFAULT 0",
            "round2_final_score": f"{score_type} NOT NULL DEFAULT 0",
            "total_final_score": f"{score_type} NOT NULL DEFAULT 0",
        }

        if is_pg:
            for column, data_type in student_columns.items():
                _execute(
                    conn,
                    is_pg,
                    f'ALTER TABLE students ADD COLUMN IF NOT EXISTS "{column}" {data_type}',
                )
        else:
            existing_columns = {
                row["name"].casefold()
                for row in _fetchall(conn, is_pg, "PRAGMA table_info(students)")
            }
            for column, data_type in student_columns.items():
                if column.casefold() not in existing_columns:
                    _execute(
                        conn,
                        is_pg,
                        f'ALTER TABLE students ADD COLUMN "{column}" {data_type}',
                    )

        _execute(
            conn,
            is_pg,
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_students_scholar_number
            ON students(scholar_number)
            """,
        )

        # 2. admins table
        _execute(
            conn,
            is_pg,
            f"""
            CREATE TABLE IF NOT EXISTS admins (
                id {admin_id_type},
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'admin',
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TEXT NOT NULL
            )
            """,
        )

        # 3. admin_sessions table (stores SHA-256 hash of opaque session token)
        _execute(
            conn,
            is_pg,
            """
            CREATE TABLE IF NOT EXISTS admin_sessions (
                token_hash TEXT PRIMARY KEY,
                admin_id INTEGER NOT NULL,
                expires_at TEXT NOT NULL,
                FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
            )
            """,
        )

        # Seed initial approved admin if admins table is empty and env vars are provided
        count_row = _fetchone(conn, is_pg, "SELECT COUNT(*) AS count FROM admins")
        admin_count = int(count_row["count"]) if count_row else 0
        initial_email = os.getenv("INITIAL_ADMIN_EMAIL", "").strip().lower()
        initial_password = os.getenv("INITIAL_ADMIN_PASSWORD", "")

        if admin_count == 0 and initial_email and initial_password:
            _execute(
                conn,
                is_pg,
                """
                INSERT INTO admins (email, password_hash, role, status, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    initial_email,
                    hash_password(initial_password),
                    "admin",
                    "approved",
                    _utc_now_iso(),
                ),
            )

        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    initialize_database()
    yield


app = FastAPI(title="MANIT Gym Selection API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_allowed_origins(),
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


class LoginRequest(BaseModel):
    email: str = Field(min_length=1)
    password: str = Field(min_length=1)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not cleaned:
            raise ValueError("Email is required.")
        return cleaned


class StudentPayload(BaseModel):
    chest_number: Optional[Union[str, int]] = None
    scholar_number: str = Field(min_length=1)
    name: str = Field(min_length=1)
    branch: str = Field(min_length=1)
    year: str = Field(min_length=1)
    gender: str = Field(min_length=1)
    # Intentionally flexible: no strict 10-digit regex due to DASA/international students.
    ph_no: str = Field(min_length=1)
    email: str = Field(min_length=1)

    @field_validator("scholar_number", "name", "branch", "year", "gender", "ph_no", "email")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned

    @field_validator("chest_number")
    @classmethod
    def normalize_chest_number(cls, value: Optional[Union[str, int]]) -> Optional[str]:
        if value is None:
            return None
        cleaned = str(value).strip()
        return cleaned or None


def require_admin(authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    token = _extract_bearer_token(authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token_hash = hash_session_token(token)
    conn, is_pg = _open_connection()
    try:
        row = _fetchone(
            conn,
            is_pg,
            """
            SELECT
                s.token_hash,
                s.expires_at,
                a.id,
                a.email,
                a.role,
                a.status
            FROM admin_sessions s
            JOIN admins a ON a.id = s.admin_id
            WHERE s.token_hash = ?
            """,
            (token_hash,),
        )
        if not row:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired session.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        expires_at = _parse_iso_datetime(row["expires_at"])
        if expires_at is None or expires_at <= datetime.now(timezone.utc):
            _execute(conn, is_pg, "DELETE FROM admin_sessions WHERE token_hash = ?", (token_hash,))
            conn.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Session expired. Please log in again.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        if row["status"] != "approved":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Admin account is {row['status']}.",
            )

        return {
            "id": row["id"],
            "email": row["email"],
            "role": row["role"],
            "status": row["status"],
        }
    finally:
        conn.close()


@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "database": "postgres" if _is_postgres() else "sqlite",
    }


@app.post("/api/auth/login")
def admin_login(credentials: LoginRequest):
    conn, is_pg = _open_connection()
    try:
        admin = _fetchone(
            conn,
            is_pg,
            """
            SELECT id, email, password_hash, role, status
            FROM admins
            WHERE LOWER(email) = ?
            """,
            (credentials.email,),
        )
        if not admin or not verify_password(credentials.password, admin["password_hash"]):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password.",
            )

        if admin["status"] != "approved":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Account is {admin['status']}. Contact an approved administrator.",
            )

        raw_token = secrets.token_urlsafe(32)
        token_hash = hash_session_token(raw_token)
        expires_at = (datetime.now(timezone.utc) + timedelta(hours=SESSION_TTL_HOURS)).isoformat()

        _execute(
            conn,
            is_pg,
            """
            INSERT INTO admin_sessions (token_hash, admin_id, expires_at)
            VALUES (?, ?, ?)
            """,
            (token_hash, admin["id"], expires_at),
        )
        conn.commit()

        return {
            "access_token": raw_token,
            "token_type": "bearer",
            "email": admin["email"],
            "role": admin["role"],
        }
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.get("/api/auth/me")
def admin_me(current_admin: dict[str, Any] = Depends(require_admin)):
    return current_admin


@app.post("/api/auth/logout")
def admin_logout(authorization: Optional[str] = Header(default=None)):
    token = _extract_bearer_token(authorization)
    if not token:
        return {"status": "ok"}

    token_hash = hash_session_token(token)
    conn, is_pg = _open_connection()
    try:
        _execute(conn, is_pg, "DELETE FROM admin_sessions WHERE token_hash = ?", (token_hash,))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return {"status": "ok"}


# Public self-registration endpoint.
# To restrict participant creation to admins only later, add:
#   current_admin: dict[str, Any] = Depends(require_admin)
# to the function signature below.
@app.post("/api/students")
def upsert_student(student: StudentPayload):
    conn, is_pg = _open_connection()
    try:
        _execute(
            conn,
            is_pg,
            """
            INSERT INTO students (
                chest_number, scholar_number, name, branch, year, gender, ph_no, email
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(scholar_number) DO UPDATE SET
                chest_number = COALESCE(excluded.chest_number, students.chest_number),
                name = excluded.name,
                branch = excluded.branch,
                year = excluded.year,
                gender = excluded.gender,
                ph_no = excluded.ph_no,
                email = excluded.email
            """,
            (
                student.chest_number,
                student.scholar_number,
                student.name,
                student.branch,
                student.year,
                student.gender,
                student.ph_no,
                student.email,
            ),
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return {"status": "ok", "scholar_number": student.scholar_number}


@app.get("/api/students")
def list_students(_current_admin: dict[str, Any] = Depends(require_admin)):
    conn, is_pg = _open_connection()
    try:
        return _fetchall(
            conn,
            is_pg,
            """
            SELECT
                chest_number,
                scholar_number,
                name,
                branch AS branch,
                year AS year,
                gender AS gender,
                ph_no,
                email,
                COALESCE(round1_final_score, 0) AS round1_final_score,
                COALESCE(round2_final_score, 0) AS round2_final_score,
                COALESCE(total_final_score, 0) AS total_final_score
            FROM students
            ORDER BY scholar_number
            """,
        )
    finally:
        conn.close()


@app.put("/api/students/{scholar_number}")
def update_student(
    scholar_number: str,
    student: StudentPayload,
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    conn, is_pg = _open_connection()
    try:
        if "chest_number" in student.model_fields_set:
            cur = _execute(
                conn,
                is_pg,
                """
                UPDATE students
                SET chest_number = ?, name = ?, branch = ?, year = ?, gender = ?, ph_no = ?, email = ?
                WHERE scholar_number = ?
                """,
                (
                    student.chest_number,
                    student.name,
                    student.branch,
                    student.year,
                    student.gender,
                    student.ph_no,
                    student.email,
                    scholar_number,
                ),
            )
        else:
            cur = _execute(
                conn,
                is_pg,
                """
                UPDATE students
                SET name = ?, branch = ?, year = ?, gender = ?, ph_no = ?, email = ?
                WHERE scholar_number = ?
                """,
                (
                    student.name,
                    student.branch,
                    student.year,
                    student.gender,
                    student.ph_no,
                    student.email,
                    scholar_number,
                ),
            )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Student not found.")
        conn.commit()
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return {"status": "ok", "scholar_number": scholar_number}


@app.delete("/api/students/{scholar_number}")
def delete_student(
    scholar_number: str,
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    conn, is_pg = _open_connection()
    try:
        cur = _execute(
            conn,
            is_pg,
            "DELETE FROM students WHERE scholar_number = ?",
            (scholar_number,),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Student not found.")
        conn.commit()
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return {"status": "ok", "scholar_number": scholar_number}
