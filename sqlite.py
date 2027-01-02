import csv
import hashlib
import hmac
import io
import json
import math
import os
import secrets
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal, Optional, Sequence, Tuple

from fastapi import Depends, FastAPI, Header, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator, model_validator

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

        # 1. students table (performance inputs and derived final scores)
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
                r1_rank INTEGER,
                pushups INTEGER NOT NULL DEFAULT 0,
                crunches INTEGER NOT NULL DEFAULT 0,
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
            "r1_rank": "INTEGER",
            "pushups": "INTEGER NOT NULL DEFAULT 0",
            "crunches": "INTEGER NOT NULL DEFAULT 0",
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
            _execute(
                conn,
                is_pg,
                "ALTER TABLE students ALTER COLUMN chest_number TYPE TEXT USING chest_number::TEXT",
            )
        else:
            student_info = _fetchall(conn, is_pg, "PRAGMA table_info(students)")
            existing_columns = {row["name"].casefold() for row in student_info}
            for column, data_type in student_columns.items():
                if column.casefold() not in existing_columns:
                    _execute(
                        conn,
                        is_pg,
                        f'ALTER TABLE students ADD COLUMN "{column}" {data_type}',
                    )
            chest_type = next(
                (str(row["type"]).upper() for row in student_info if row["name"].casefold() == "chest_number"),
                "",
            )
            if chest_type != "TEXT":
                _execute(
                    conn,
                    is_pg,
                    f"""CREATE TABLE students__chest_migration (
                        chest_number TEXT,
                        scholar_number TEXT PRIMARY KEY,
                        name TEXT,
                        branch TEXT,
                        year TEXT,
                        gender TEXT,
                        ph_no TEXT,
                        email TEXT,
                        r1_rank INTEGER,
                        pushups INTEGER NOT NULL DEFAULT 0,
                        crunches INTEGER NOT NULL DEFAULT 0,
                        round1_final_score REAL NOT NULL DEFAULT 0,
                        round2_final_score REAL NOT NULL DEFAULT 0,
                        total_final_score REAL NOT NULL DEFAULT 0
                    )""",
                )
                _execute(
                    conn,
                    is_pg,
                    """INSERT INTO students__chest_migration (
                        chest_number, scholar_number, name, branch, year, gender, ph_no,
                        email, r1_rank, pushups, crunches, round1_final_score,
                        round2_final_score, total_final_score
                    )
                    SELECT CAST(chest_number AS TEXT), scholar_number, name, branch, year,
                        gender, ph_no, email, r1_rank, pushups, crunches,
                        round1_final_score, round2_final_score, total_final_score
                    FROM students""",
                )
                _execute(conn, is_pg, "DROP TABLE students")
                _execute(conn, is_pg, "ALTER TABLE students__chest_migration RENAME TO students")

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

        # 4. settings table (single configuration row with id = 1)
        _execute(
            conn,
            is_pg,
            f"""
            CREATE TABLE IF NOT EXISTS settings (
                id INTEGER PRIMARY KEY,
                max_selection_quota INTEGER NOT NULL DEFAULT 50,
                r1_tiers_json TEXT NOT NULL DEFAULT '[]',
                r1_rest_points {score_type} NOT NULL DEFAULT 0,
                pushup_points {score_type} NOT NULL DEFAULT 1,
                crunch_points {score_type} NOT NULL DEFAULT 1,
                chest_start_number INTEGER NOT NULL DEFAULT 1,
                chest_end_number INTEGER NOT NULL DEFAULT 100,
                registration_open INTEGER NOT NULL DEFAULT 1,
                results_finalized INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            )
            """,
        )

        settings_columns = {
            "max_selection_quota": "INTEGER NOT NULL DEFAULT 50",
            "r1_tiers_json": "TEXT NOT NULL DEFAULT '[]'",
            "r1_rest_points": f"{score_type} NOT NULL DEFAULT 0",
            "pushup_points": f"{score_type} NOT NULL DEFAULT 1",
            "crunch_points": f"{score_type} NOT NULL DEFAULT 1",
            "chest_start_number": "INTEGER NOT NULL DEFAULT 1",
            "chest_end_number": "INTEGER NOT NULL DEFAULT 100",
            "registration_open": "INTEGER NOT NULL DEFAULT 1",
            "results_finalized": "INTEGER NOT NULL DEFAULT 0",
            "updated_at": "TEXT NOT NULL DEFAULT ''",
        }
        if is_pg:
            for column, data_type in settings_columns.items():
                _execute(
                    conn,
                    is_pg,
                    f'ALTER TABLE settings ADD COLUMN IF NOT EXISTS "{column}" {data_type}',
                )
        else:
            existing_settings_columns = {
                row["name"].casefold()
                for row in _fetchall(conn, is_pg, "PRAGMA table_info(settings)")
            }
            for column, data_type in settings_columns.items():
                if column.casefold() not in existing_settings_columns:
                    _execute(
                        conn,
                        is_pg,
                        f'ALTER TABLE settings ADD COLUMN "{column}" {data_type}',
                    )

        _execute(
            conn,
            is_pg,
            """
            INSERT INTO settings (
                id, max_selection_quota, r1_tiers_json, r1_rest_points,
                pushup_points, crunch_points, chest_start_number, chest_end_number,
                registration_open, results_finalized, updated_at
            )
            VALUES (1, 50, '[]', 0, 1, 1, 1, 100, 1, 0, ?)
            ON CONFLICT(id) DO NOTHING
            """,
            (_utc_now_iso(),),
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

        _assign_missing_chest_numbers(conn, is_pg, _get_settings(conn, is_pg))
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


class StudentUpdatePayload(StudentPayload):
    chest_number: Optional[str] = None

    @field_validator("chest_number")
    @classmethod
    def normalize_chest_number(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned or not cleaned.isascii() or not cleaned.isdigit():
            raise ValueError("Chest number must contain digits only.")
        if cleaned == "000":
            return cleaned
        number = int(cleaned)
        if number < 1:
            raise ValueError('Chest number must be positive or "000".')
        return str(number)


class Round1ScorePayload(BaseModel):
    r1_rank: Optional[int] = Field(default=None, ge=1)


class Round2ScorePayload(BaseModel):
    pushups: int = Field(ge=0)
    crunches: int = Field(ge=0)


class Round1TierPayload(BaseModel):
    from_rank: int = Field(ge=1)
    to_rank: int = Field(ge=1)
    points: float = Field(ge=0)

    @field_validator("points")
    @classmethod
    def ensure_finite_points(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("Tier points must be finite.")
        return float(value)


class SettingsPayload(BaseModel):
    r1_tiers: list[Round1TierPayload] = Field(default_factory=list)
    r1_rest_points: float = Field(default=0, ge=0)
    pushup_points: float = Field(default=1, ge=0)
    crunch_points: float = Field(default=1, ge=0)
    max_selection_quota: int = Field(default=50, ge=1)
    chest_start_number: int = Field(default=1, ge=1)
    chest_end_number: int = Field(default=100, ge=1)
    registration_open: bool = True

    @field_validator("r1_rest_points", "pushup_points", "crunch_points")
    @classmethod
    def ensure_finite_points(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("Points must be finite.")
        return float(value)

    @field_validator("r1_tiers")
    @classmethod
    def validate_tiers(cls, tiers: list[Round1TierPayload]) -> list[Round1TierPayload]:
        ordered = sorted(tiers, key=lambda tier: tier.from_rank)
        previous_to = 0
        for tier in ordered:
            if tier.to_rank < tier.from_rank:
                raise ValueError("Tier end rank must be at least its start rank.")
            if tier.from_rank <= previous_to:
                raise ValueError("Round 1 rank tiers cannot overlap.")
            previous_to = tier.to_rank
        return ordered

    @model_validator(mode="after")
    def validate_chest_range(self) -> "SettingsPayload":
        if self.chest_end_number < self.chest_start_number:
            raise ValueError("Chest end number must be at least the start number.")
        return self


class FinalizePayload(BaseModel):
    finalized: bool


class StartNewRoundPayload(BaseModel):
    confirm: Literal["RESET"]


class CreateAdminPayload(BaseModel):
    email: str = Field(min_length=1)
    password: str = Field(min_length=6)
    role: str = Field(default="admin", min_length=1)
    status: Literal["approved", "pending", "disabled"] = "approved"

    @field_validator("email")
    @classmethod
    def normalize_admin_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not cleaned or "@" not in cleaned:
            raise ValueError("A valid email address is required.")
        return cleaned

    @field_validator("role")
    @classmethod
    def strip_role(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not cleaned:
            raise ValueError("Role cannot be blank.")
        return cleaned


class AdminStatusPayload(BaseModel):
    status: Literal["approved", "disabled"]


def _round1_score(rank: Any, tiers: list[dict[str, Any]], rest_points: Any) -> float:
    if rank is None:
        return 0.0
    numeric_rank = int(rank)
    for tier in tiers:
        if int(tier["from_rank"]) <= numeric_rank <= int(tier["to_rank"]):
            return float(tier["points"])
    return float(rest_points or 0)


def _compute_round2_score(pushups: Any, crunches: Any, settings: dict[str, Any]) -> float:
    return (
        int(pushups or 0) * float(settings["pushup_points"])
        + int(crunches or 0) * float(settings["crunch_points"])
    )


def _get_settings(conn: Any, is_pg: bool) -> dict[str, Any]:
    row = _fetchone(
        conn,
        is_pg,
        """
        SELECT
            id,
            max_selection_quota,
            r1_tiers_json,
            r1_rest_points,
            pushup_points,
            crunch_points,
            chest_start_number,
            chest_end_number,
            registration_open,
            results_finalized,
            updated_at
        FROM settings
        WHERE id = 1
        """,
    )
    if not row:
        now = _utc_now_iso()
        _execute(
            conn,
            is_pg,
            """
            INSERT INTO settings (
                id, max_selection_quota, r1_tiers_json, r1_rest_points,
                pushup_points, crunch_points, chest_start_number, chest_end_number,
                registration_open, results_finalized, updated_at
            )
            VALUES (1, 50, '[]', 0, 1, 1, 1, 100, 1, 0, ?)
            """,
            (now,),
        )
        return {
            "id": 1,
            "max_selection_quota": 50,
            "r1_tiers": [],
            "r1_tiers_json": "[]",
            "r1_rest_points": 0.0,
            "pushup_points": 1.0,
            "crunch_points": 1.0,
            "chest_start_number": 1,
            "chest_end_number": 100,
            "registration_open": True,
            "results_finalized": False,
            "updated_at": now,
        }
    try:
        tiers = json.loads(row["r1_tiers_json"] or "[]")
    except (TypeError, json.JSONDecodeError) as exc:
        raise ValueError("Stored Round 1 tier configuration is invalid.") from exc
    if not isinstance(tiers, list):
        raise ValueError("Stored Round 1 tier configuration must be a list.")
    return {
        "id": int(row["id"]),
        "max_selection_quota": int(row["max_selection_quota"]),
        "r1_tiers": tiers,
        "r1_tiers_json": row["r1_tiers_json"] or "[]",
        "r1_rest_points": float(row["r1_rest_points"] or 0),
        "pushup_points": float(row["pushup_points"] or 0),
        "crunch_points": float(row["crunch_points"] or 0),
        "chest_start_number": int(row["chest_start_number"]),
        "chest_end_number": int(row["chest_end_number"]),
        "registration_open": bool(row["registration_open"]),
        "results_finalized": bool(row["results_finalized"]),
        "updated_at": row["updated_at"],
    }


def _recalculate_all_totals(
    conn: Any, is_pg: bool, settings: dict[str, Any]
) -> int:
    rows = _fetchall(
        conn,
        is_pg,
        """
        SELECT
            scholar_number,
            r1_rank,
            COALESCE(pushups, 0) AS pushups,
            COALESCE(crunches, 0) AS crunches
        FROM students
        """,
    )
    for row in rows:
        r1_score = _round1_score(row["r1_rank"], settings["r1_tiers"], settings["r1_rest_points"])
        r2_score = _compute_round2_score(row["pushups"], row["crunches"], settings)
        total = r1_score + r2_score
        _execute(
            conn,
            is_pg,
            """UPDATE students
            SET round1_final_score = ?, round2_final_score = ?, total_final_score = ?
            WHERE scholar_number = ?""",
            (r1_score, r2_score, total, row["scholar_number"]),
        )
    return len(rows)


def _fetch_student(conn: Any, is_pg: bool, scholar_number: str) -> Optional[dict[str, Any]]:
    row = _fetchone(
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
            r1_rank,
            COALESCE(pushups, 0) AS pushups,
            COALESCE(crunches, 0) AS crunches,
            COALESCE(round1_final_score, 0) AS round1_final_score,
            COALESCE(round2_final_score, 0) AS round2_final_score,
            COALESCE(total_final_score, 0) AS total_final_score
        FROM students
        WHERE scholar_number = ?
        """,
        (scholar_number,),
    )
    if not row:
        return None
    row["round1_final_score"] = float(row["round1_final_score"] or 0)
    row["round2_final_score"] = float(row["round2_final_score"] or 0)
    row["total_final_score"] = float(row["total_final_score"] or 0)
    return row


def _fetch_all_students(conn: Any, is_pg: bool) -> list[dict[str, Any]]:
    rows = _fetchall(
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
            r1_rank,
            COALESCE(pushups, 0) AS pushups,
            COALESCE(crunches, 0) AS crunches,
            COALESCE(round1_final_score, 0) AS round1_final_score,
            COALESCE(round2_final_score, 0) AS round2_final_score,
            COALESCE(total_final_score, 0) AS total_final_score
        FROM students
        ORDER BY scholar_number
        """,
    )
    for row in rows:
        row["round1_final_score"] = float(row["round1_final_score"] or 0)
        row["round2_final_score"] = float(row["round2_final_score"] or 0)
        row["total_final_score"] = float(row["total_final_score"] or 0)
    return rows


def _assign_missing_chest_numbers(
    conn: Any, is_pg: bool, settings: dict[str, Any]
) -> dict[str, int]:
    students = _fetch_all_students(conn, is_pg)
    used_numbers: set[int] = set()
    unassigned: list[dict[str, Any]] = []
    for student in students:
        raw_chest = str(student["chest_number"] or "").strip()
        if raw_chest:
            if raw_chest.isdigit():
                used_numbers.add(int(raw_chest))
        else:
            unassigned.append(student)

    start_num = int(settings["chest_start_number"])
    end_num = int(settings["chest_end_number"])
    next_num = start_num
    overflow_count = 0
    for student in unassigned:
        while next_num in used_numbers and next_num <= end_num:
            next_num += 1
        chest_number = str(next_num) if next_num <= end_num else "000"
        _execute(
            conn,
            is_pg,
            "UPDATE students SET chest_number = ? WHERE scholar_number = ?",
            (chest_number, student["scholar_number"]),
        )
        if chest_number == "000":
            overflow_count += 1
        else:
            used_numbers.add(next_num)
            next_num += 1

    return {
        "assigned_count": len(unassigned),
        "overflow_count": overflow_count,
        "next_chest_number": next_num,
        "chest_end_number": end_num,
    }


def _reassign_chest_numbers(
    conn: Any, is_pg: bool, settings: dict[str, Any]
) -> dict[str, int]:
    students = _fetch_all_students(conn, is_pg)
    start_num = int(settings["chest_start_number"])
    end_num = int(settings["chest_end_number"])
    overflow_count = 0

    for index, student in enumerate(students):
        number = start_num + index
        chest_number = str(number) if number <= end_num else "000"
        if str(student["chest_number"] or "") != chest_number:
            _execute(
                conn,
                is_pg,
                "UPDATE students SET chest_number = ? WHERE scholar_number = ?",
                (chest_number, student["scholar_number"]),
            )
        if chest_number == "000":
            overflow_count += 1

    return {
        "assigned_count": len(students),
        "overflow_count": overflow_count,
        "next_chest_number": min(start_num + len(students), end_num + 1),
        "chest_end_number": end_num,
    }


def _build_ranked_results(
    conn: Any, is_pg: bool
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    settings = _get_settings(conn, is_pg)
    quota = int(settings["max_selection_quota"])
    students = _fetch_all_students(conn, is_pg)
    students.sort(
        key=lambda s: (
            -float(s["total_final_score"]),
            -float(s["round2_final_score"]),
            -float(s["round1_final_score"]),
            str(s["scholar_number"]),
        )
    )
    results: list[dict[str, Any]] = []
    for index, student in enumerate(students, start=1):
        is_selected = index <= quota and float(student["total_final_score"]) > 0
        results.append(
            {
                **student,
                "rank": index,
                "status": "Selected" if is_selected else "Not Selected",
            }
        )
    return settings, results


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
def upsert_student(
    student: StudentPayload,
    authorization: Optional[str] = Header(default=None),
):
    conn, is_pg = _open_connection()
    try:
        current_settings = _get_settings(conn, is_pg)
        if not current_settings["registration_open"]:
            # Allow authenticated approved admins to add participants even when public registration is closed.
            token = _extract_bearer_token(authorization)
            is_valid_admin = False
            if token:
                token_hash = hash_session_token(token)
                admin_row = _fetchone(
                    conn,
                    is_pg,
                    """
                    SELECT s.expires_at, a.status
                    FROM admin_sessions s
                    JOIN admins a ON a.id = s.admin_id
                    WHERE s.token_hash = ?
                    """,
                    (token_hash,),
                )
                if admin_row and admin_row["status"] == "approved":
                    expires_at = _parse_iso_datetime(admin_row["expires_at"])
                    if expires_at is not None and expires_at > datetime.now(timezone.utc):
                        is_valid_admin = True
            if not is_valid_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Registration is currently closed.",
                )

        _execute(
            conn,
            is_pg,
            """
            INSERT INTO students (
                scholar_number, name, branch, year, gender, ph_no, email
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(scholar_number) DO UPDATE SET
                name = excluded.name,
                branch = excluded.branch,
                year = excluded.year,
                gender = excluded.gender,
                ph_no = excluded.ph_no,
                email = excluded.email
            """,
            (
                student.scholar_number,
                student.name,
                student.branch,
                student.year,
                student.gender,
                student.ph_no,
                student.email,
            ),
        )
        _assign_missing_chest_numbers(conn, is_pg, current_settings)
        student_row = _fetchone(
            conn,
            is_pg,
            "SELECT chest_number FROM students WHERE scholar_number = ?",
            (student.scholar_number,),
        )
        conn.commit()
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return {
        "status": "ok",
        "scholar_number": student.scholar_number,
        "chest_number": student_row["chest_number"] if student_row else None,
    }


@app.get("/api/students")
def list_students(_current_admin: dict[str, Any] = Depends(require_admin)):
    conn, is_pg = _open_connection()
    try:
        return _fetch_all_students(conn, is_pg)
    finally:
        conn.close()


@app.post("/api/students/assign-chest-numbers")
def assign_chest_numbers(_current_admin: dict[str, Any] = Depends(require_admin)):
    conn, is_pg = _open_connection()
    try:
        current_settings = _get_settings(conn, is_pg)
        assignment = _assign_missing_chest_numbers(conn, is_pg, current_settings)
        conn.commit()
        return {"status": "ok", **assignment}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.put("/api/students/{scholar_number}/round1")
def update_round1_score(
    scholar_number: str,
    payload: Round1ScorePayload,
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    conn, is_pg = _open_connection()
    try:
        existing = _fetch_student(conn, is_pg, scholar_number)
        if not existing:
            raise HTTPException(status_code=404, detail="Student not found.")

        current_settings = _get_settings(conn, is_pg)
        if current_settings["results_finalized"]:
            raise HTTPException(status_code=403, detail="Results are finalized. Unlock results to edit scores.")
        new_r1 = _round1_score(payload.r1_rank, current_settings["r1_tiers"], current_settings["r1_rest_points"])
        new_total = new_r1 + float(existing["round2_final_score"] or 0)
        _execute(
            conn,
            is_pg,
            """
            UPDATE students
            SET r1_rank = ?, round1_final_score = ?, total_final_score = ?
            WHERE scholar_number = ?
            """,
            (payload.r1_rank, new_r1, new_total, scholar_number),
        )
        conn.commit()
        return _fetch_student(conn, is_pg, scholar_number)
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.put("/api/students/{scholar_number}/round2")
def update_round2_score(
    scholar_number: str,
    payload: Round2ScorePayload,
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    conn, is_pg = _open_connection()
    try:
        existing = _fetch_student(conn, is_pg, scholar_number)
        if not existing:
            raise HTTPException(status_code=404, detail="Student not found.")

        current_settings = _get_settings(conn, is_pg)
        if current_settings["results_finalized"]:
            raise HTTPException(status_code=403, detail="Results are finalized. Unlock results to edit scores.")
        new_r2 = _compute_round2_score(payload.pushups, payload.crunches, current_settings)
        new_total = float(existing["round1_final_score"] or 0) + new_r2
        _execute(
            conn,
            is_pg,
            """
            UPDATE students
            SET pushups = ?, crunches = ?, round2_final_score = ?, total_final_score = ?
            WHERE scholar_number = ?
            """,
            (payload.pushups, payload.crunches, new_r2, new_total, scholar_number),
        )
        conn.commit()
        return _fetch_student(conn, is_pg, scholar_number)
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.put("/api/students/{scholar_number}")
def update_student(
    scholar_number: str,
    student: StudentUpdatePayload,
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    conn, is_pg = _open_connection()
    try:
        existing_student = _fetchone(
            conn,
            is_pg,
            "SELECT chest_number FROM students WHERE scholar_number = ?",
            (scholar_number,),
        )
        if not existing_student:
            raise HTTPException(status_code=404, detail="Student not found.")

        chest_number = existing_student["chest_number"]
        if "chest_number" in student.model_fields_set:
            if student.chest_number is None:
                raise HTTPException(status_code=422, detail="Chest number cannot be empty.")
            chest_number = student.chest_number
            if chest_number != str(existing_student["chest_number"] or ""):
                duplicate = _fetchone(
                    conn,
                    is_pg,
                    """
                    SELECT scholar_number
                    FROM students
                    WHERE chest_number = ? AND scholar_number <> ?
                    LIMIT 1
                    """,
                    (chest_number, scholar_number),
                )
                if duplicate:
                    raise HTTPException(
                        status_code=409,
                        detail=f'Chest number "{chest_number}" is already assigned.',
                    )

        _execute(
            conn,
            is_pg,
            """
            UPDATE students
            SET chest_number = ?, name = ?, branch = ?, year = ?, gender = ?, ph_no = ?, email = ?
            WHERE scholar_number = ?
            """,
            (
                chest_number,
                student.name,
                student.branch,
                student.year,
                student.gender,
                student.ph_no,
                student.email,
                scholar_number,
            ),
        )
        conn.commit()
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    return {
        "status": "ok",
        "scholar_number": scholar_number,
        "chest_number": chest_number,
    }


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


@app.get("/api/results")
def get_results(_current_admin: dict[str, Any] = Depends(require_admin)):
    conn, is_pg = _open_connection()
    try:
        current_settings, results = _build_ranked_results(conn, is_pg)
        selected_count = sum(1 for row in results if row["status"] == "Selected")
        return {
            "settings": current_settings,
            "summary": {
                "total": len(results),
                "selected": selected_count,
                "not_selected": len(results) - selected_count,
                "quota": current_settings["max_selection_quota"],
            },
            "results": results,
        }
    finally:
        conn.close()


@app.get("/api/results/export")
def export_results_csv(
    scope: str = Query(default="results"),
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    conn, is_pg = _open_connection()
    try:
        buffer = io.StringIO()
        writer = csv.writer(buffer)

        if scope == "registrations":
            students = _fetch_all_students(conn, is_pg)
            writer.writerow(
                [
                    "Chest No.",
                    "Scholar No.",
                    "Name",
                    "Branch",
                    "Year",
                    "Gender",
                    "Phone",
                    "Email",
                ]
            )
            for s in students:
                writer.writerow(
                    [
                        s["chest_number"] or "",
                        s["scholar_number"],
                        s["name"],
                        s["branch"],
                        s["year"],
                        s["gender"],
                        s["ph_no"],
                        s["email"],
                    ]
                )
            filename = "manit_gym_registrations.csv"
        elif scope == "results":
            _settings, results = _build_ranked_results(conn, is_pg)
            writer.writerow(
                [
                    "Rank",
                    "Chest No.",
                    "Scholar No.",
                    "Name",
                    "Branch",
                    "Year",
                    "R1 Rank",
                    "Gender",
                    "Phone",
                    "Email",
                    "Pushups",
                    "Crunches",
                    "Round 1 Score",
                    "Round 2 Score",
                    "Total Score",
                    "Status",
                ]
            )
            for r in results:
                writer.writerow(
                    [
                        r["rank"],
                        r["chest_number"] or "",
                        r["scholar_number"],
                        r["name"],
                        r["branch"],
                        r["year"],
                        r["r1_rank"] if r["r1_rank"] is not None else "",
                        r["gender"],
                        r["ph_no"],
                        r["email"],
                        r["pushups"],
                        r["crunches"],
                        f"{r['round1_final_score']:.2f}",
                        f"{r['round2_final_score']:.2f}",
                        f"{r['total_final_score']:.2f}",
                        r["status"],
                    ]
                )
            filename = "manit_gym_final_results.csv"
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid export scope. Use 'results' or 'registrations'.",
            )

        csv_content = buffer.getvalue()
        return StreamingResponse(
            iter([csv_content]),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    finally:
        conn.close()


@app.get("/api/settings")
def read_settings(_current_admin: dict[str, Any] = Depends(require_admin)):
    conn, is_pg = _open_connection()
    try:
        current_settings = _get_settings(conn, is_pg)
        conn.commit()
        return current_settings
    finally:
        conn.close()


@app.put("/api/settings")
def update_settings(
    payload: SettingsPayload,
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    conn, is_pg = _open_connection()
    try:
        now = _utc_now_iso()
        reg_open_int = 1 if payload.registration_open else 0
        previous_settings = _get_settings(conn, is_pg)
        chest_range_changed = (
            previous_settings["chest_start_number"] != payload.chest_start_number
            or previous_settings["chest_end_number"] != payload.chest_end_number
        )
        _execute(
            conn,
            is_pg,
            """
            UPDATE settings
            SET r1_tiers_json = ?,
                r1_rest_points = ?,
                pushup_points = ?,
                crunch_points = ?,
                max_selection_quota = ?,
                chest_start_number = ?,
                chest_end_number = ?,
                registration_open = ?,
                updated_at = ?
            WHERE id = 1
            """,
            (
                json.dumps([tier.model_dump() for tier in payload.r1_tiers]),
                payload.r1_rest_points,
                payload.pushup_points,
                payload.crunch_points,
                payload.max_selection_quota,
                payload.chest_start_number,
                payload.chest_end_number,
                reg_open_int,
                now,
            ),
        )
        updated = _get_settings(conn, is_pg)
        chest_assignment = (
            _reassign_chest_numbers(conn, is_pg, updated)
            if chest_range_changed
            else {"assigned_count": 0, "overflow_count": 0}
        )
        recalculated_count = _recalculate_all_totals(conn, is_pg, updated)
        conn.commit()

        updated = _get_settings(conn, is_pg)
        return {
            **updated,
            "recalculated_students": recalculated_count,
            "chest_reassigned_count": chest_assignment["assigned_count"],
            "chest_overflow_count": chest_assignment["overflow_count"],
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.post("/api/settings/toggle-finalize")
def toggle_finalize(
    payload: FinalizePayload,
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    conn, is_pg = _open_connection()
    try:
        _get_settings(conn, is_pg)
        _execute(
            conn,
            is_pg,
            "UPDATE settings SET results_finalized = ?, updated_at = ? WHERE id = 1",
            (1 if payload.finalized else 0, _utc_now_iso()),
        )
        conn.commit()
        return {"status": "ok", "results_finalized": payload.finalized}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.post("/api/settings/start-new-round")
def start_new_round(
    payload: StartNewRoundPayload,
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    if payload.confirm != "RESET":
        raise HTTPException(status_code=400, detail="Confirmation text must match 'RESET' exactly.")
    conn, is_pg = _open_connection()
    try:
        cur = _execute(conn, is_pg, "DELETE FROM students")
        _execute(
            conn,
            is_pg,
            """UPDATE settings
            SET results_finalized = 0, registration_open = 1, updated_at = ?
            WHERE id = 1""",
            (_utc_now_iso(),),
        )
        conn.commit()
        return {
            "status": "ok",
            "affected_rows": cur.rowcount,
            "results_finalized": False,
            "registration_open": True,
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.get("/api/admins")
def list_admins(_current_admin: dict[str, Any] = Depends(require_admin)):
    conn, is_pg = _open_connection()
    try:
        return _fetchall(
            conn,
            is_pg,
            """
            SELECT id, email, role, status, created_at
            FROM admins
            ORDER BY id ASC
            """,
        )
    finally:
        conn.close()


@app.post("/api/admins", status_code=status.HTTP_201_CREATED)
def create_admin(
    payload: CreateAdminPayload,
    _current_admin: dict[str, Any] = Depends(require_admin),
):
    conn, is_pg = _open_connection()
    try:
        existing = _fetchone(
            conn,
            is_pg,
            "SELECT id FROM admins WHERE LOWER(email) = ?",
            (payload.email,),
        )
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An admin account with that email already exists.",
            )

        now = _utc_now_iso()
        _execute(
            conn,
            is_pg,
            """
            INSERT INTO admins (email, password_hash, role, status, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                payload.email,
                hash_password(payload.password),
                payload.role,
                payload.status,
                now,
            ),
        )
        conn.commit()
        created = _fetchone(
            conn,
            is_pg,
            """
            SELECT id, email, role, status, created_at
            FROM admins
            WHERE LOWER(email) = ?
            """,
            (payload.email,),
        )
        return created
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.put("/api/admins/{admin_id}/status")
def update_admin_status(
    admin_id: int,
    payload: AdminStatusPayload,
    current_admin: dict[str, Any] = Depends(require_admin),
):
    if int(admin_id) == int(current_admin["id"]) and payload.status != "approved":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot disable your own currently logged-in admin account.",
        )

    conn, is_pg = _open_connection()
    try:
        cur = _execute(
            conn,
            is_pg,
            "UPDATE admins SET status = ? WHERE id = ?",
            (payload.status, admin_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Admin account not found.")

        if payload.status != "approved":
            _execute(
                conn,
                is_pg,
                "DELETE FROM admin_sessions WHERE admin_id = ?",
                (admin_id,),
            )

        conn.commit()
        updated = _fetchone(
            conn,
            is_pg,
            """
            SELECT id, email, role, status, created_at
            FROM admins
            WHERE id = ?
            """,
            (admin_id,),
        )
        return updated
    except HTTPException:
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
