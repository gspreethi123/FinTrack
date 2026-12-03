"""Application configuration for Expense Tracker - Personal Finance Manager."""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent


class Config:
    """Default application configuration."""

    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-change-in-production")
    DATABASE_PATH = os.environ.get(
        "DATABASE_PATH", str(BASE_DIR / "instance" / "expense_tracker.db")
    )
    CURRENCY_SYMBOL = os.environ.get("CURRENCY_SYMBOL", "$")

    EXPENSE_CATEGORIES = [
        "Food",
        "Travel",
        "Shopping",
        "Education",
        "Entertainment",
        "Healthcare",
        "Bills",
        "Others",
    ]

    INCOME_CATEGORIES = [
        "Salary",
        "Freelance",
        "Business",
        "Investments",
        "Gift",
        "Others",
    ]

    TRANSACTION_TYPES = ("income", "expense")


class TestConfig(Config):
    """Testing configuration using an isolated database path."""

    TESTING = True
