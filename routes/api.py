"""RESTful JSON API endpoints for Expense Tracker."""

import csv
import io
import math
import re
from datetime import date, datetime, timedelta
from flask import Blueprint, Response, current_app, jsonify, request

from db import get_db

api_bp = Blueprint("api", __name__, url_prefix="/api")

MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


class ValidationError(ValueError):
    """Raised when request payload or query parameters fail validation."""


def _current_month() -> str:
    return date.today().strftime("%Y-%m")


def _parse_month(value: str | None, default_to_current: bool = True) -> str | None:
    if value is None or value == "":
        return _current_month() if default_to_current else None
    if not isinstance(value, str) or not MONTH_RE.match(value.strip()):
        raise ValidationError("Month must be in YYYY-MM format.")
    return value.strip()


def _parse_date(value: str | None, field_name: str = "date") -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValidationError(f"{field_name.capitalize()} is required.")
    cleaned = value.strip()
    try:
        datetime.strptime(cleaned, "%Y-%m-%d")
    except ValueError as exc:
        raise ValidationError(
            f"{field_name.capitalize()} must be a valid YYYY-MM-DD date."
        ) from exc
    return cleaned


def _parse_amount(value, allow_zero: bool = False) -> float:
    if value is None or isinstance(value, bool):
        raise ValidationError("Amount is required.")
    try:
        num = float(value)
    except (TypeError, ValueError) as exc:
        raise ValidationError("Amount must be a valid number.") from exc

    if not math.isfinite(num):
        raise ValidationError("Amount must be a finite number.")
    if allow_zero:
        if num < 0:
            raise ValidationError("Amount cannot be negative.")
    else:
        if num <= 0:
            raise ValidationError("Amount must be greater than zero.")
    if num > 1_000_000_000:
        raise ValidationError("Amount exceeds the maximum allowed limit.")

    return round(num, 2)


def _validate_transaction_payload(data: dict) -> dict:
    if not isinstance(data, dict):
        raise ValidationError("Request body must be a JSON object.")

    tx_type = data.get("type")
    if not isinstance(tx_type, str) or tx_type.strip().lower() not in (
        "income",
        "expense",
    ):
        raise ValidationError("Transaction type must be 'income' or 'expense'.")
    tx_type = tx_type.strip().lower()

    amount = _parse_amount(data.get("amount"), allow_zero=False)

    category = data.get("category")
    if not isinstance(category, str) or not category.strip():
        raise ValidationError("Category is required.")
    category = category.strip()

    allowed_categories = (
        current_app.config["EXPENSE_CATEGORIES"]
        if tx_type == "expense"
        else current_app.config["INCOME_CATEGORIES"]
    )
    if category not in allowed_categories:
        raise ValidationError(
            f"Invalid category '{category}' for {tx_type}. "
            f"Allowed: {', '.join(allowed_categories)}."
        )

    description = data.get("description")
    if not isinstance(description, str) or not description.strip():
        raise ValidationError("Description is required.")
    description = " ".join(description.strip().split())
    if len(description) > 200:
        raise ValidationError("Description must be 200 characters or fewer.")

    tx_date = _parse_date(data.get("date"), "date")

    return {
        "type": tx_type,
        "amount": amount,
        "category": category,
        "description": description,
        "date": tx_date,
    }


def _row_to_tx(row) -> dict:
    return {
        "id": row["id"],
        "type": row["type"],
        "amount": round(float(row["amount"]), 2),
        "category": row["category"],
        "description": row["description"],
        "date": row["date"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _build_tx_filters(args) -> tuple[str, list]:
    clauses = []
    params = []

    tx_type = (args.get("type") or "").strip().lower()
    if tx_type and tx_type != "all":
        if tx_type not in ("income", "expense"):
            raise ValidationError("Filter type must be 'all', 'income', or 'expense'.")
        clauses.append("type = ?")
        params.append(tx_type)

    category = (args.get("category") or "").strip()
    if category and category.lower() != "all":
        clauses.append("category = ?")
        params.append(category)

    search = (args.get("search") or "").strip()
    if search:
        like_term = f"%{search}%"
        clauses.append("(description LIKE ? OR category LIKE ?)")
        params.extend([like_term, like_term])

    month = _parse_month(args.get("month"), default_to_current=False)
    if month:
        clauses.append("substr(date, 1, 7) = ?")
        params.append(month)

    start_date = (args.get("start_date") or "").strip()
    if start_date:
        clauses.append("date >= ?")
        params.append(_parse_date(start_date, "start_date"))

    end_date = (args.get("end_date") or "").strip()
    if end_date:
        clauses.append("date <= ?")
        params.append(_parse_date(end_date, "end_date"))

    if start_date and end_date and start_date > end_date:
        raise ValidationError("Start date cannot be after end date.")

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    return where_sql, params


def _compute_budget_status(db, month: str) -> dict:
    budget_row = db.execute(
        "SELECT amount, updated_at FROM budgets WHERE month = ?", (month,)
    ).fetchone()

    spent_row = db.execute(
        """
        SELECT COALESCE(SUM(amount), 0) AS spent
        FROM transactions
        WHERE type = 'expense' AND substr(date, 1, 7) = ?
        """,
        (month,),
    ).fetchone()
    spent = round(float(spent_row["spent"]), 2)

    if budget_row is None:
        return {
            "month": month,
            "has_budget": False,
            "budget_amount": None,
            "spent": spent,
            "remaining": None,
            "exceeded_by": 0.0,
            "percent_used": 0.0,
            "status": "unset",
            "updated_at": None,
        }

    budget_amount = round(float(budget_row["amount"]), 2)
    remaining = round(budget_amount - spent, 2)
    exceeded_by = round(max(0.0, spent - budget_amount), 2)

    if budget_amount == 0:
        percent_used = 100.0 if spent > 0 else 0.0
        status = "exceeded" if spent > 0 else "ok"
    else:
        percent_used = round((spent / budget_amount) * 100, 1)
        if spent > budget_amount:
            status = "exceeded"
        elif percent_used >= 80:
            status = "warning"
        else:
            status = "ok"

    return {
        "month": month,
        "has_budget": True,
        "budget_amount": budget_amount,
        "spent": spent,
        "remaining": remaining,
        "exceeded_by": exceeded_by,
        "percent_used": percent_used,
        "status": status,
        "updated_at": budget_row["updated_at"],
    }


@api_bp.errorhandler(ValidationError)
def handle_validation_error(err: ValidationError):
    return jsonify({"error": str(err)}), 400


@api_bp.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok"})


@api_bp.route("/meta", methods=["GET"])
def meta():
    return jsonify(
        {
            "currency_symbol": current_app.config["CURRENCY_SYMBOL"],
            "expense_categories": current_app.config["EXPENSE_CATEGORIES"],
            "income_categories": current_app.config["INCOME_CATEGORIES"],
            "current_month": _current_month(),
        }
    )


@api_bp.route("/transactions", methods=["GET"])
def list_transactions():
    db = get_db()
    where_sql, params = _build_tx_filters(request.args)

    sort_map = {
        "date_desc": "date DESC, id DESC",
        "date_asc": "date ASC, id ASC",
        "amount_desc": "amount DESC, id DESC",
        "amount_asc": "amount ASC, id ASC",
    }
    sort_key = (request.args.get("sort") or "date_desc").strip()
    order_by = sort_map.get(sort_key, sort_map["date_desc"])

    limit_arg = request.args.get("limit")
    limit_sql = ""
    query_params = list(params)
    if limit_arg is not None and limit_arg != "":
        try:
            limit_val = int(limit_arg)
            if limit_val <= 0 or limit_val > 1000:
                raise ValueError
        except ValueError as exc:
            raise ValidationError("Limit must be an integer between 1 and 1000.") from exc
        limit_sql = "LIMIT ?"
        query_params.append(limit_val)

    rows = db.execute(
        f"""
        SELECT id, type, amount, category, description, date, created_at, updated_at
        FROM transactions
        {where_sql}
        ORDER BY {order_by}
        {limit_sql}
        """,
        query_params,
    ).fetchall()

    totals_row = db.execute(
        f"""
        SELECT
            COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS total_income,
            COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS total_expense,
            COUNT(*) AS total_count
        FROM transactions
        {where_sql}
        """,
        params,
    ).fetchone()

    total_income = round(float(totals_row["total_income"]), 2)
    total_expense = round(float(totals_row["total_expense"]), 2)

    return jsonify(
        {
            "transactions": [_row_to_tx(r) for r in rows],
            "count": int(totals_row["total_count"]),
            "totals": {
                "income": total_income,
                "expense": total_expense,
                "net": round(total_income - total_expense, 2),
            },
        }
    )


@api_bp.route("/transactions", methods=["POST"])
def create_transaction():
    payload = request.get_json(silent=True)
    if payload is None:
        raise ValidationError("Invalid or missing JSON payload.")

    cleaned = _validate_transaction_payload(payload)
    db = get_db()
    cursor = db.execute(
        """
        INSERT INTO transactions (type, amount, category, description, date)
        VALUES (?, ?, ?, ?, ?)
        """,
        (
            cleaned["type"],
            cleaned["amount"],
            cleaned["category"],
            cleaned["description"],
            cleaned["date"],
        ),
    )
    db.commit()

    row = db.execute(
        "SELECT id, type, amount, category, description, date, created_at, updated_at FROM transactions WHERE id = ?",
        (cursor.lastrowid,),
    ).fetchone()

    return jsonify({"transaction": _row_to_tx(row)}), 201


@api_bp.route("/transactions/<int:tx_id>", methods=["GET"])
def get_transaction(tx_id: int):
    db = get_db()
    row = db.execute(
        "SELECT id, type, amount, category, description, date, created_at, updated_at FROM transactions WHERE id = ?",
        (tx_id,),
    ).fetchone()
    if row is None:
        return jsonify({"error": "Transaction not found."}), 404
    return jsonify({"transaction": _row_to_tx(row)})


@api_bp.route("/transactions/<int:tx_id>", methods=["PUT"])
def update_transaction(tx_id: int):
    payload = request.get_json(silent=True)
    if payload is None:
        raise ValidationError("Invalid or missing JSON payload.")

    db = get_db()
    existing = db.execute("SELECT id FROM transactions WHERE id = ?", (tx_id,)).fetchone()
    if existing is None:
        return jsonify({"error": "Transaction not found."}), 404

    cleaned = _validate_transaction_payload(payload)
    db.execute(
        """
        UPDATE transactions
        SET type = ?, amount = ?, category = ?, description = ?, date = ?, updated_at = datetime('now')
        WHERE id = ?
        """,
        (
            cleaned["type"],
            cleaned["amount"],
            cleaned["category"],
            cleaned["description"],
            cleaned["date"],
            tx_id,
        ),
    )
    db.commit()

    row = db.execute(
        "SELECT id, type, amount, category, description, date, created_at, updated_at FROM transactions WHERE id = ?",
        (tx_id,),
    ).fetchone()
    return jsonify({"transaction": _row_to_tx(row)})


@api_bp.route("/transactions/<int:tx_id>", methods=["DELETE"])
def delete_transaction(tx_id: int):
    db = get_db()
    cursor = db.execute("DELETE FROM transactions WHERE id = ?", (tx_id,))
    db.commit()
    if cursor.rowcount == 0:
        return jsonify({"error": "Transaction not found."}), 404
    return jsonify({"deleted": True, "id": tx_id})


@api_bp.route("/transactions/export", methods=["GET"])
def export_transactions_csv():
    db = get_db()
    where_sql, params = _build_tx_filters(request.args)
    rows = db.execute(
        f"""
        SELECT id, date, type, category, description, amount
        FROM transactions
        {where_sql}
        ORDER BY date DESC, id DESC
        """,
        params,
    ).fetchall()

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["ID", "Date", "Type", "Category", "Description", "Amount"])
    for r in rows:
        writer.writerow(
            [
                r["id"],
                r["date"],
                r["type"],
                r["category"],
                r["description"],
                f"{float(r['amount']):.2f}",
            ]
        )

    csv_content = buffer.getvalue()
    return Response(
        csv_content,
        mimetype="text/csv",
        headers={
            "Content-Disposition": "attachment; filename=expense_tracker_transactions.csv"
        },
    )


@api_bp.route("/dashboard", methods=["GET"])
def dashboard():
    db = get_db()
    month = _parse_month(request.args.get("month"), default_to_current=True)

    overall_row = db.execute(
        """
        SELECT
            COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS total_income,
            COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS total_expenses,
            COUNT(*) AS total_transactions
        FROM transactions
        """
    ).fetchone()

    total_income = round(float(overall_row["total_income"]), 2)
    total_expenses = round(float(overall_row["total_expenses"]), 2)
    remaining_balance = round(total_income - total_expenses, 2)

    monthly_row = db.execute(
        """
        SELECT
            COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS monthly_income,
            COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS monthly_expenses,
            COUNT(*) AS monthly_count
        FROM transactions
        WHERE substr(date, 1, 7) = ?
        """,
        (month,),
    ).fetchone()

    monthly_income = round(float(monthly_row["monthly_income"]), 2)
    monthly_expenses = round(float(monthly_row["monthly_expenses"]), 2)

    top_cat_row = db.execute(
        """
        SELECT category, COALESCE(SUM(amount), 0) AS total
        FROM transactions
        WHERE type = 'expense' AND substr(date, 1, 7) = ?
        GROUP BY category
        ORDER BY total DESC
        LIMIT 1
        """,
        (month,),
    ).fetchone()

    recent_rows = db.execute(
        """
        SELECT id, type, amount, category, description, date, created_at, updated_at
        FROM transactions
        ORDER BY date DESC, id DESC
        LIMIT 6
        """
    ).fetchall()

    budget_status = _compute_budget_status(db, month)

    return jsonify(
        {
            "month": month,
            "summary": {
                "total_income": total_income,
                "total_expenses": total_expenses,
                "remaining_balance": remaining_balance,
                "total_transactions": int(overall_row["total_transactions"]),
            },
            "monthly_summary": {
                "month": month,
                "income": monthly_income,
                "expenses": monthly_expenses,
                "net": round(monthly_income - monthly_expenses, 2),
                "transaction_count": int(monthly_row["monthly_count"]),
                "top_category": top_cat_row["category"] if top_cat_row else None,
                "top_category_amount": (
                    round(float(top_cat_row["total"]), 2) if top_cat_row else 0.0
                ),
            },
            "budget": budget_status,
            "recent_transactions": [_row_to_tx(r) for r in recent_rows],
        }
    )


@api_bp.route("/budget", methods=["GET"])
def get_budget():
    db = get_db()
    month = _parse_month(request.args.get("month"), default_to_current=True)
    budget_status = _compute_budget_status(db, month)

    cat_rows = db.execute(
        """
        SELECT category, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
        FROM transactions
        WHERE type = 'expense' AND substr(date, 1, 7) = ?
        GROUP BY category
        ORDER BY total DESC
        """,
        (month,),
    ).fetchall()

    budget_status["category_spending"] = [
        {
            "category": r["category"],
            "total": round(float(r["total"]), 2),
            "count": int(r["count"]),
        }
        for r in cat_rows
    ]
    return jsonify(budget_status)


@api_bp.route("/budget", methods=["PUT", "POST"])
def upsert_budget():
    payload = request.get_json(silent=True)
    if payload is None or not isinstance(payload, dict):
        raise ValidationError("Invalid or missing JSON payload.")

    month = _parse_month(payload.get("month"), default_to_current=True)
    amount = _parse_amount(payload.get("amount"), allow_zero=True)

    db = get_db()
    db.execute(
        """
        INSERT INTO budgets (month, amount, updated_at)
        VALUES (?, ?, datetime('now'))
        ON CONFLICT(month) DO UPDATE SET
            amount = excluded.amount,
            updated_at = datetime('now')
        """,
        (month, amount),
    )
    db.commit()

    return jsonify(_compute_budget_status(db, month))


@api_bp.route("/budget", methods=["DELETE"])
def delete_budget():
    month = _parse_month(request.args.get("month"), default_to_current=True)
    db = get_db()
    db.execute("DELETE FROM budgets WHERE month = ?", (month,))
    db.commit()
    return jsonify(_compute_budget_status(db, month))


def _month_sequence(anchor_month: str, count: int) -> list[str]:
    year, month_num = map(int, anchor_month.split("-"))
    months = []
    for _ in range(count):
        months.append(f"{year:04d}-{month_num:02d}")
        month_num -= 1
        if month_num == 0:
            month_num = 12
            year -= 1
    months.reverse()
    return months


def _format_month_label(ym: str) -> str:
    return datetime.strptime(ym + "-01", "%Y-%m-%d").strftime("%b %Y")


def _top_expense_category(rows) -> str | None:
    totals: dict[str, float] = {}
    for r in rows:
        if r["type"] == "expense":
            totals[r["category"]] = totals.get(r["category"], 0.0) + float(r["amount"])
    if not totals:
        return None
    return max(totals.items(), key=lambda item: item[1])[0]


@api_bp.route("/reports", methods=["GET"])
def reports():
    db = get_db()
    period = (request.args.get("period") or "monthly").strip().lower()
    if period not in ("daily", "weekly", "monthly"):
        raise ValidationError("Period must be 'daily', 'weekly', or 'monthly'.")

    scope = (request.args.get("scope") or "month").strip().lower()
    if scope not in ("month", "all"):
        raise ValidationError("Scope must be 'month' or 'all'.")

    month = _parse_month(request.args.get("month"), default_to_current=True)

    # 1. Expense by category (Pie Chart)
    if scope == "month":
        cat_rows = db.execute(
            """
            SELECT category, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
            FROM transactions
            WHERE type = 'expense' AND substr(date, 1, 7) = ?
            GROUP BY category
            ORDER BY total DESC
            """,
            (month,),
        ).fetchall()
    else:
        cat_rows = db.execute(
            """
            SELECT category, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
            FROM transactions
            WHERE type = 'expense'
            GROUP BY category
            ORDER BY total DESC
            """
        ).fetchall()

    total_cat_expense = sum(float(r["total"]) for r in cat_rows)
    expense_by_category = [
        {
            "category": r["category"],
            "total": round(float(r["total"]), 2),
            "count": int(r["count"]),
            "percentage": (
                round((float(r["total"]) / total_cat_expense) * 100, 1)
                if total_cat_expense > 0
                else 0.0
            ),
        }
        for r in cat_rows
    ]

    # 2. Monthly income vs expenses (Bar Chart: 6 months ending at selected month)
    months_list = _month_sequence(month, 6)
    placeholders = ",".join("?" for _ in months_list)
    bar_rows = db.execute(
        f"""
        SELECT
            substr(date, 1, 7) AS ym,
            COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS income,
            COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS expense
        FROM transactions
        WHERE substr(date, 1, 7) IN ({placeholders})
        GROUP BY ym
        """,
        months_list,
    ).fetchall()
    bar_map = {r["ym"]: r for r in bar_rows}
    monthly_comparison = []
    for ym in months_list:
        row = bar_map.get(ym)
        inc = round(float(row["income"]), 2) if row else 0.0
        exp = round(float(row["expense"]), 2) if row else 0.0
        monthly_comparison.append(
            {
                "month": ym,
                "label": _format_month_label(ym),
                "income": inc,
                "expense": exp,
                "net": round(inc - exp, 2),
            }
        )

    # 3. Period breakdown (Daily / Weekly / Monthly expense reports)
    if period == "daily":
        if scope == "month":
            tx_rows = db.execute(
                """
                SELECT date, type, amount, category
                FROM transactions
                WHERE substr(date, 1, 7) = ?
                ORDER BY date DESC, id DESC
                """,
                (month,),
            ).fetchall()
        else:
            cutoff = (date.today() - timedelta(days=29)).strftime("%Y-%m-%d")
            tx_rows = db.execute(
                """
                SELECT date, type, amount, category
                FROM transactions
                WHERE date >= ?
                ORDER BY date DESC, id DESC
                """,
                (cutoff,),
            ).fetchall()

        buckets: dict[str, list] = {}
        for r in tx_rows:
            buckets.setdefault(r["date"], []).append(r)

        period_items = []
        for day_str in sorted(buckets.keys(), reverse=True):
            rows_in_bucket = buckets[day_str]
            inc = round(
                sum(float(r["amount"]) for r in rows_in_bucket if r["type"] == "income"),
                2,
            )
            exp = round(
                sum(
                    float(r["amount"]) for r in rows_in_bucket if r["type"] == "expense"
                ),
                2,
            )
            day_label = datetime.strptime(day_str, "%Y-%m-%d").strftime("%d %b %Y (%a)")
            period_items.append(
                {
                    "period_key": day_str,
                    "label": day_label,
                    "income": inc,
                    "expense": exp,
                    "net": round(inc - exp, 2),
                    "count": len(rows_in_bucket),
                    "top_category": _top_expense_category(rows_in_bucket),
                }
            )

    elif period == "weekly":
        if scope == "month":
            tx_rows = db.execute(
                """
                SELECT date, type, amount, category
                FROM transactions
                WHERE substr(date, 1, 7) = ?
                ORDER BY date DESC
                """,
                (month,),
            ).fetchall()
        else:
            cutoff = (date.today() - timedelta(days=83)).strftime("%Y-%m-%d")
            tx_rows = db.execute(
                """
                SELECT date, type, amount, category
                FROM transactions
                WHERE date >= ?
                ORDER BY date DESC
                """,
                (cutoff,),
            ).fetchall()

        week_buckets: dict[str, dict] = {}
        for r in tx_rows:
            dt = datetime.strptime(r["date"], "%Y-%m-%d").date()
            week_start = dt - timedelta(days=dt.weekday())
            week_end = week_start + timedelta(days=6)
            key = week_start.strftime("%Y-%m-%d")
            if key not in week_buckets:
                week_buckets[key] = {
                    "start": week_start,
                    "end": week_end,
                    "rows": [],
                }
            week_buckets[key]["rows"].append(r)

        period_items = []
        for key in sorted(week_buckets.keys(), reverse=True):
            info = week_buckets[key]
            rows_in_bucket = info["rows"]
            inc = round(
                sum(float(r["amount"]) for r in rows_in_bucket if r["type"] == "income"),
                2,
            )
            exp = round(
                sum(
                    float(r["amount"]) for r in rows_in_bucket if r["type"] == "expense"
                ),
                2,
            )
            label = (
                f"{info['start'].strftime('%d %b')} - "
                f"{info['end'].strftime('%d %b %Y')}"
            )
            period_items.append(
                {
                    "period_key": key,
                    "label": label,
                    "income": inc,
                    "expense": exp,
                    "net": round(inc - exp, 2),
                    "count": len(rows_in_bucket),
                    "top_category": _top_expense_category(rows_in_bucket),
                }
            )

    else:  # monthly
        tx_rows = db.execute(
            """
            SELECT substr(date, 1, 7) AS ym, type, amount, category
            FROM transactions
            ORDER BY ym DESC
            """
        ).fetchall()
        month_buckets: dict[str, list] = {}
        for r in tx_rows:
            month_buckets.setdefault(r["ym"], []).append(r)

        period_items = []
        for ym in sorted(month_buckets.keys(), reverse=True):
            rows_in_bucket = month_buckets[ym]
            inc = round(
                sum(float(r["amount"]) for r in rows_in_bucket if r["type"] == "income"),
                2,
            )
            exp = round(
                sum(
                    float(r["amount"]) for r in rows_in_bucket if r["type"] == "expense"
                ),
                2,
            )
            period_items.append(
                {
                    "period_key": ym,
                    "label": _format_month_label(ym),
                    "income": inc,
                    "expense": exp,
                    "net": round(inc - exp, 2),
                    "count": len(rows_in_bucket),
                    "top_category": _top_expense_category(rows_in_bucket),
                }
            )

    total_period_expense = round(sum(item["expense"] for item in period_items), 2)
    total_period_income = round(sum(item["income"] for item in period_items), 2)
    avg_period_expense = (
        round(total_period_expense / len(period_items), 2) if period_items else 0.0
    )
    highest_period = (
        max(period_items, key=lambda item: item["expense"])
        if period_items and any(item["expense"] > 0 for item in period_items)
        else None
    )

    return jsonify(
        {
            "period": period,
            "scope": scope,
            "month": month,
            "expense_by_category": expense_by_category,
            "total_category_expense": round(total_cat_expense, 2),
            "monthly_comparison": monthly_comparison,
            "period_report": {
                "items": period_items,
                "summary": {
                    "total_expense": total_period_expense,
                    "total_income": total_period_income,
                    "average_expense": avg_period_expense,
                    "periods_count": len(period_items),
                    "highest_period": (
                        {
                            "label": highest_period["label"],
                            "expense": highest_period["expense"],
                        }
                        if highest_period
                        else None
                    ),
                },
            },
        }
    )
