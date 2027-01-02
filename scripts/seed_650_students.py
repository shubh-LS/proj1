#!/usr/bin/env python3
"""Seed deterministic synthetic MANIT Gym Selection participants."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any, Sequence

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import sqlite as database

SCHOLAR_PREFIX = "TEST-LOAD-"
EMAIL_PREFIX = "seed-650-"
EMAIL_DOMAIN = "@example.invalid"

FIRST_NAMES = [
    "Aarav", "Aditya", "Akash", "Amit", "Ananya", "Ankit", "Arjun", "Ayush",
    "Deepak", "Dev", "Isha", "Kavya", "Karan", "Khushi", "Meera", "Mohit",
    "Neha", "Nikhil", "Pooja", "Priya", "Rahul", "Riya", "Rohan", "Sanya",
    "Shreya", "Vikram",
]
LAST_NAMES = [
    "Agarwal", "Ahirwar", "Banerjee", "Choudhary", "Das", "Dubey", "Ghosh",
    "Gupta", "Jain", "Joshi", "Khan", "Kulkarni", "Mishra", "Nair", "Pandey",
    "Patel", "Reddy", "Sahu", "Sharma", "Singh", "Tiwari", "Verma", "Yadav",
    "Menon", "Bose",
]
BRANCHES = [
    "Computer Science and Engineering",
    "Mathematics and Data Science (Dual Degree)",
    "Electronics and Communication Engineering",
    "Mechanical Engineering",
    "Civil Engineering",
    "Electrical Engineering",
    "Chemical Engineering",
    "Materials and Metallurgical Engineering",
    "Engineering and Computational Mechanics (Dual Degree)",
    "Energy and Electrical Vehicle Engineering",
]
GENDERS = ["Male", "Female", "Male", "Female", "Male", "Female", "Other"]
STUDENT_COLUMNS = {
    "chest_number",
    "scholar_number",
    "name",
    "branch",
    "year",
    "gender",
    "ph_no",
    "email",
    "r1_rank",
    "pushups",
    "crunches",
    "round1_final_score",
    "round2_final_score",
    "total_final_score",
}

INSERT_SQL = """
    INSERT INTO students (
        scholar_number, name, branch, year, gender, ph_no, email,
        r1_rank, pushups, crunches, round1_final_score, round2_final_score,
        total_final_score
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scholar_number) DO UPDATE SET
        name = excluded.name,
        branch = excluded.branch,
        year = excluded.year,
        gender = excluded.gender,
        ph_no = excluded.ph_no,
        email = excluded.email,
        r1_rank = excluded.r1_rank,
        pushups = excluded.pushups,
        crunches = excluded.crunches,
        round1_final_score = excluded.round1_final_score,
        round2_final_score = excluded.round2_final_score,
        total_final_score = excluded.total_final_score
    WHERE students.email = excluded.email
"""


def _scholar_number(index: int) -> str:
    return f"{SCHOLAR_PREFIX}{index:06d}"


def _email(index: int) -> str:
    return f"{EMAIL_PREFIX}{index:06d}{EMAIL_DOMAIN}"


def _seed_patterns() -> tuple[str, str]:
    return f"{SCHOLAR_PREFIX}%", f"{EMAIL_PREFIX}%{EMAIL_DOMAIN}"


def _validate_student_schema(conn: Any, is_pg: bool) -> None:
    if is_pg:
        rows = database._fetchall(
            conn,
            is_pg,
            """
            SELECT column_name AS name
            FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = ?
            """,
            ("students",),
        )
    else:
        rows = database._fetchall(conn, is_pg, "PRAGMA table_info(students)")

    columns = {str(row["name"]).casefold() for row in rows}
    missing = sorted(STUDENT_COLUMNS - columns)
    if missing:
        raise RuntimeError(
            "The students table is missing required columns: " + ", ".join(missing)
        )


def _validate_seed_identities(conn: Any, is_pg: bool) -> None:
    scholar_pattern, _ = _seed_patterns()
    existing = database._fetchall(
        conn,
        is_pg,
        "SELECT scholar_number, email FROM students WHERE scholar_number LIKE ?",
        (scholar_pattern,),
    )
    for row in existing:
        scholar_number = str(row["scholar_number"])
        suffix = scholar_number[len(SCHOLAR_PREFIX) :]
        if not suffix.isdigit() or str(row["email"] or "") != _email(int(suffix)):
            raise RuntimeError(
                f"Refusing to overwrite untagged participant {scholar_number!r}."
            )


def _make_student(index: int, settings: dict[str, Any]) -> tuple[Any, ...]:
    rank = None if index % 7 == 0 else index
    if index % 5 == 0:
        pushups, crunches = 0, 0
    else:
        pushups = 0 if index % 13 == 0 else 12 + (index * 7) % 39
        crunches = 0 if index % 17 == 0 else 10 + (index * 11) % 51

    round1_score = database._round1_score(
        rank, settings["r1_tiers"], settings["r1_rest_points"]
    )
    round2_score = database._compute_round2_score(
        pushups, crunches, settings
    )
    total_score = round1_score + round2_score
    first_name = FIRST_NAMES[(index - 1) % len(FIRST_NAMES)]
    last_name = LAST_NAMES[((index - 1) // len(FIRST_NAMES)) % len(LAST_NAMES)]
    gender = GENDERS[(index - 1) % len(GENDERS)]
    branch = BRANCHES[(index * 7 - 1) % len(BRANCHES)]

    return (
        _scholar_number(index),
        f"{first_name} {last_name}",
        branch,
        str((index - 1) % 5 + 1),
        gender,
        f"+91 9{index:09d}",
        _email(index),
        rank,
        pushups,
        crunches,
        round1_score,
        round2_score,
        total_score,
    )


def _execute_many(
    conn: Any, is_pg: bool, query: str, rows: Sequence[Sequence[Any]]
) -> None:
    cur = conn.cursor()
    try:
        cur.executemany(database._adapt_query(query, is_pg), rows)
    finally:
        if is_pg:
            cur.close()


def _delete_seed_rows(conn: Any, is_pg: bool) -> int:
    scholar_pattern, email_pattern = _seed_patterns()
    cur = database._execute(
        conn,
        is_pg,
        """
        DELETE FROM students
        WHERE scholar_number LIKE ? AND email LIKE ?
        """,
        (scholar_pattern, email_pattern),
    )
    return cur.rowcount


def _count_students(conn: Any, is_pg: bool) -> int:
    row = database._fetchone(conn, is_pg, "SELECT COUNT(*) AS count FROM students")
    return int(row["count"]) if row else 0


def _count_seed_rows(conn: Any, is_pg: bool) -> int:
    scholar_pattern, email_pattern = _seed_patterns()
    row = database._fetchone(
        conn,
        is_pg,
        """
        SELECT COUNT(*) AS count FROM students
        WHERE scholar_number LIKE ? AND email LIKE ?
        """,
        (scholar_pattern, email_pattern),
    )
    return int(row["count"]) if row else 0


def seed_students(count: int = 650, reset_seed: bool = False, cleanup_seed: bool = False) -> None:
    conn, is_pg = database._open_connection()
    try:
        _validate_student_schema(conn, is_pg)
        before_total = _count_students(conn, is_pg)
        _validate_seed_identities(conn, is_pg)

        if cleanup_seed:
            removed = _delete_seed_rows(conn, is_pg)
            conn.commit()
            print(f"Removed {removed} tagged synthetic participant(s).")
            print(f"Student count: {before_total} -> {_count_students(conn, is_pg)}.")
            return

        settings_row = database._fetchone(
            conn, is_pg, "SELECT id FROM settings WHERE id = 1"
        )
        if not settings_row:
            raise RuntimeError(
                "settings row id=1 is missing; initialize the application database first."
            )
        settings = database._get_settings(conn, is_pg)

        if reset_seed:
            removed = _delete_seed_rows(conn, is_pg)
            print(f"Replacing {removed} tagged synthetic participant(s).")

        rows = [_make_student(index, settings) for index in range(1, count + 1)]
        _execute_many(conn, is_pg, INSERT_SQL, rows)
        database._assign_missing_chest_numbers(conn, is_pg, settings)
        seeded_count = _count_seed_rows(conn, is_pg)
        if seeded_count < count or (reset_seed and seeded_count != count):
            raise RuntimeError(
                f"Expected {count} seeded records but found {seeded_count}; "
                "the transaction will be rolled back."
            )
        conn.commit()
        after_total = _count_students(conn, is_pg)
        print(
            f"Seeded {count} deterministic participant(s); "
            f"{seeded_count} tagged seed row(s) are present."
        )
        print(f"Student count: {before_total} -> {after_total} (change {after_total - before_total:+d}).")
        print(
            'Chest numbers are assigned automatically from the configured range. '
            'To verify overflow, set the inclusive range capacity below the '
            'participant count and save Settings to reassign everyone, or use '
            'Round 1 > Assign Chest Numbers / POST '
            '/api/students/assign-chest-numbers; excess participants receive "000".'
        )
        print(
            "Cleanup only these synthetic rows with: "
            "python scripts/seed_650_students.py --cleanup-seed"
        )
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _positive_count(value: str) -> int:
    try:
        count = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("count must be a positive integer") from exc
    if count < 1:
        raise argparse.ArgumentTypeError("count must be a positive integer")
    return count


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=_positive_count, default=650)
    action = parser.add_mutually_exclusive_group()
    action.add_argument(
        "--reset-seed",
        action="store_true",
        help="delete tagged seed rows and recreate the requested count",
    )
    action.add_argument(
        "--cleanup-seed",
        action="store_true",
        help="delete only tagged seed rows and exit",
    )
    args = parser.parse_args()
    seed_students(args.count, reset_seed=args.reset_seed, cleanup_seed=args.cleanup_seed)


if __name__ == "__main__":
    main()
