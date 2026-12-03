"""Automated tests for Expense Tracker – Personal Finance Manager."""

import os
import tempfile
import unittest

from app import create_app
from config import TestConfig


class ExpenseTrackerTestCase(unittest.TestCase):
    """End-to-end API and persistence test suite."""

    def setUp(self):
        self.db_fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(self.db_fd)

        class LocalTestConfig(TestConfig):
            DATABASE_PATH = self.db_path

        self.config_cls = LocalTestConfig
        self.app = create_app(self.config_cls)
        self.client = self.app.test_client()

    def tearDown(self):
        if os.path.exists(self.db_path):
            os.remove(self.db_path)

    def test_initial_state_has_no_dummy_data(self):
        res = self.client.get("/api/dashboard?month=2026-12")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["summary"]["total_income"], 0.0)
        self.assertEqual(data["summary"]["total_expenses"], 0.0)
        self.assertEqual(data["summary"]["remaining_balance"], 0.0)
        self.assertEqual(data["recent_transactions"], [])
        self.assertFalse(data["budget"]["has_budget"])

    def test_transaction_crud_and_persistence(self):
        # Create income
        res_inc = self.client.post(
            "/api/transactions",
            json={
                "type": "income",
                "amount": 3500.00,
                "category": "Salary",
                "description": "Monthly paycheck",
                "date": "2026-12-01",
            },
        )
        self.assertEqual(res_inc.status_code, 201)
        inc_tx = res_inc.get_json()["transaction"]

        # Create expense
        res_exp = self.client.post(
            "/api/transactions",
            json={
                "type": "expense",
                "amount": 125.50,
                "category": "Food",
                "description": "Weekly groceries",
                "date": "2026-12-02",
            },
        )
        self.assertEqual(res_exp.status_code, 201)
        exp_tx = res_exp.get_json()["transaction"]

        # Update expense
        res_upd = self.client.put(
            f"/api/transactions/{exp_tx['id']}",
            json={
                "type": "expense",
                "amount": 150.00,
                "category": "Bills",
                "description": "Electricity bill",
                "date": "2026-12-02",
            },
        )
        self.assertEqual(res_upd.status_code, 200)
        self.assertEqual(res_upd.get_json()["transaction"]["amount"], 150.00)
        self.assertEqual(res_upd.get_json()["transaction"]["category"], "Bills")

        # Verify persistence across a fresh app restart using the same SQLite DB
        restarted_app = create_app(self.config_cls)
        restarted_client = restarted_app.test_client()
        dash = restarted_client.get("/api/dashboard?month=2026-12").get_json()
        self.assertEqual(dash["summary"]["total_income"], 3500.00)
        self.assertEqual(dash["summary"]["total_expenses"], 150.00)
        self.assertEqual(dash["summary"]["remaining_balance"], 3350.00)

        # Delete income transaction
        res_del = restarted_client.delete(f"/api/transactions/{inc_tx['id']}")
        self.assertEqual(res_del.status_code, 200)
        self.assertTrue(res_del.get_json()["deleted"])

        # Confirm 404 on deleted record
        self.assertEqual(
            restarted_client.get(f"/api/transactions/{inc_tx['id']}").status_code, 404
        )

    def test_input_validation_rejects_invalid_transactions(self):
        invalid_payloads = [
            {
                "type": "expense",
                "amount": -50,
                "category": "Food",
                "description": "Negative",
                "date": "2026-12-01",
            },
            {
                "type": "expense",
                "amount": 0,
                "category": "Food",
                "description": "Zero",
                "date": "2026-12-01",
            },
            {
                "type": "expense",
                "amount": "abc",
                "category": "Food",
                "description": "Bad amount",
                "date": "2026-12-01",
            },
            {
                "type": "expense",
                "amount": 20,
                "category": "NonExistentCat",
                "description": "Invalid category",
                "date": "2026-12-01",
            },
            {
                "type": "expense",
                "amount": 20,
                "category": "Food",
                "description": "   ",
                "date": "2026-12-01",
            },
            {
                "type": "expense",
                "amount": 20,
                "category": "Food",
                "description": "Bad date",
                "date": "2026-99-99",
            },
        ]
        for payload in invalid_payloads:
            res = self.client.post("/api/transactions", json=payload)
            self.assertEqual(res.status_code, 400, f"Expected 400 for {payload}")

    def test_search_filter_and_csv_export(self):
        entries = [
            ("expense", 45.0, "Food", "Lunch cafe", "2026-12-01"),
            ("expense", 120.0, "Travel", "Train ticket", "2026-12-03"),
            ("income", 1000.0, "Freelance", "Web project", "2026-12-04"),
        ]
        for t, amt, cat, desc, dt in entries:
            self.client.post(
                "/api/transactions",
                json={
                    "type": t,
                    "amount": amt,
                    "category": cat,
                    "description": desc,
                    "date": dt,
                },
            )

        res = self.client.get(
            "/api/transactions?type=expense&category=Travel&search=Train"
        )
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["count"], 1)
        self.assertEqual(data["transactions"][0]["category"], "Travel")

        csv_res = self.client.get("/api/transactions/export?type=expense")
        self.assertEqual(csv_res.status_code, 200)
        self.assertIn("text/csv", csv_res.content_type)
        csv_text = csv_res.data.decode("utf-8")
        self.assertIn("Lunch cafe", csv_text)
        self.assertIn("Train ticket", csv_text)
        self.assertNotIn("Web project", csv_text)

    def test_budget_management_and_exceeded_warning(self):
        # Negative budget rejected
        bad_budget = self.client.put(
            "/api/budget", json={"month": "2026-12", "amount": -100}
        )
        self.assertEqual(bad_budget.status_code, 400)

        # Set valid budget
        res_b = self.client.put(
            "/api/budget", json={"month": "2026-12", "amount": 500}
        )
        self.assertEqual(res_b.status_code, 200)
        self.assertEqual(res_b.get_json()["status"], "ok")

        # Add expense within warning threshold (425 / 500 = 85%)
        self.client.post(
            "/api/transactions",
            json={
                "type": "expense",
                "amount": 425.00,
                "category": "Shopping",
                "description": "Winter coat",
                "date": "2026-12-02",
            },
        )
        warn_status = self.client.get("/api/budget?month=2026-12").get_json()
        self.assertEqual(warn_status["status"], "warning")
        self.assertEqual(warn_status["remaining"], 75.00)

        # Exceed budget (425 + 125 = 550 > 500)
        self.client.post(
            "/api/transactions",
            json={
                "type": "expense",
                "amount": 125.00,
                "category": "Healthcare",
                "description": "Pharmacy",
                "date": "2026-12-03",
            },
        )
        exc_status = self.client.get("/api/budget?month=2026-12").get_json()
        self.assertEqual(exc_status["status"], "exceeded")
        self.assertEqual(exc_status["exceeded_by"], 50.00)
        self.assertEqual(exc_status["remaining"], -50.00)

    def test_reports_daily_weekly_monthly(self):
        self.client.post(
            "/api/transactions",
            json={
                "type": "income",
                "amount": 2000,
                "category": "Salary",
                "description": "Payday",
                "date": "2026-12-01",
            },
        )
        self.client.post(
            "/api/transactions",
            json={
                "type": "expense",
                "amount": 80,
                "category": "Education",
                "description": "Online course",
                "date": "2026-12-02",
            },
        )
        self.client.post(
            "/api/transactions",
            json={
                "type": "expense",
                "amount": 40,
                "category": "Entertainment",
                "description": "Cinema",
                "date": "2026-12-03",
            },
        )

        for period in ("daily", "weekly", "monthly"):
            res = self.client.get(
                f"/api/reports?period={period}&scope=month&month=2026-12"
            )
            self.assertEqual(res.status_code, 200)
            body = res.get_json()
            self.assertEqual(body["total_category_expense"], 120.0)
            self.assertEqual(len(body["monthly_comparison"]), 6)
            self.assertGreaterEqual(len(body["period_report"]["items"]), 1)

    def test_all_eight_expense_categories_accepted(self):
        categories = [
            "Food",
            "Travel",
            "Shopping",
            "Education",
            "Entertainment",
            "Healthcare",
            "Bills",
            "Others",
        ]
        for cat in categories:
            res = self.client.post(
                "/api/transactions",
                json={
                    "type": "expense",
                    "amount": 10.0,
                    "category": cat,
                    "description": f"Test {cat}",
                    "date": "2026-12-03",
                },
            )
            self.assertEqual(res.status_code, 201, f"Category {cat} failed")


if __name__ == "__main__":
    unittest.main()
