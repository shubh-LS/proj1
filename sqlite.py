import sqlite3
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

DB_PATH = Path(__file__).resolve().with_name("student_info.db")


def initialize_database():
    conn = sqlite3.connect(DB_PATH)
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS students (
                scholar_number TEXT,
                name TEXT,
                Branch TEXT,
                Year TEXT,
                Gender TEXT,
                ph_no TEXT,
                email TEXT
            )
            """
        )

        existing_columns = {
            row[1].casefold()
            for row in conn.execute("PRAGMA table_info(students)")
        }
        required_columns = {
            "scholar_number": "TEXT",
            "name": "TEXT",
            "Branch": "TEXT",
            "Year": "TEXT",
            "Gender": "TEXT",
            "ph_no": "TEXT",
            "email": "TEXT",
        }
        for column, data_type in required_columns.items():
            if column.casefold() not in existing_columns:
                conn.execute(
                    f'ALTER TABLE students ADD COLUMN "{column}" {data_type}'
                )

        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_students_scholar_number
            ON students(scholar_number)
            """
        )
        conn.commit()
    finally:
        conn.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    initialize_database()
    yield


app = FastAPI(lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class StudentUpdate(BaseModel):
    scholar_number: str = Field(min_length=1)
    name: str = Field(min_length=1)
    branch: str = Field(min_length=1)
    year: str = Field(min_length=1)
    gender: str = Field(min_length=1)
    ph_no: str = Field(min_length=1)
    email: str = Field(min_length=1)


@app.post("/api/students")
def upsert_student(student: StudentUpdate):
    conn = sqlite3.connect(DB_PATH)
    try:
        conn.execute(
            """
            INSERT INTO students (
                scholar_number, name, Branch, Year, Gender, ph_no, email
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(scholar_number) DO UPDATE SET
                name = excluded.name,
                Branch = excluded.Branch,
                Year = excluded.Year,
                Gender = excluded.Gender,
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
        conn.commit()
    finally:
        conn.close()

    return {"status": "ok", "scholar_number": student.scholar_number}


@app.get("/api/students")
def list_students():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            """
            SELECT
                scholar_number,
                name,
                Branch AS branch,
                Year AS year,
                Gender AS gender,
                ph_no,
                email
            FROM students
            ORDER BY scholar_number
            """
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


@app.put("/api/students/{scholar_number}")
def update_student(scholar_number: str, student: StudentUpdate):
    conn = sqlite3.connect(DB_PATH)
    try:
        cursor = conn.execute(
            """
            UPDATE students
            SET name = ?, Branch = ?, Year = ?, Gender = ?, ph_no = ?, email = ?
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
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Student not found.")
        conn.commit()
    finally:
        conn.close()

    return {"status": "ok", "scholar_number": scholar_number}


@app.delete("/api/students/{scholar_number}")
def delete_student(scholar_number: str):
    conn = sqlite3.connect(DB_PATH)
    try:
        cursor = conn.execute(
            "DELETE FROM students WHERE scholar_number = ?",
            (scholar_number,),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Student not found.")
        conn.commit()
    finally:
        conn.close()

    return {"status": "ok", "scholar_number": scholar_number}
