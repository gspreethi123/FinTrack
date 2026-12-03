"""Frontend page routes."""

from flask import Blueprint, current_app, render_template

pages_bp = Blueprint("pages", __name__)


@pages_bp.route("/")
def index():
    """Render the single-page personal finance dashboard."""
    return render_template(
        "index.html",
        currency_symbol=current_app.config["CURRENCY_SYMBOL"],
        expense_categories=current_app.config["EXPENSE_CATEGORIES"],
        income_categories=current_app.config["INCOME_CATEGORIES"],
    )
