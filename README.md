# Expense Tracker – Personal Finance Manager

A full-stack, responsive personal finance web application built with **Python (Flask)**, **SQLite**, **HTML/CSS/JavaScript**, and **Chart.js** to help users record daily income and expenses, manage monthly budgets, categorize spending, and analyze financial habits.

## Features

- **Dashboard Overview**
  - Displays total income, total expenses, and automatically calculated remaining balance.
  - Shows a monthly spending summary (monthly income, expenses, net savings, top expense category, and budget progress).
  - Displays recent transactions and live charts.
- **Add & Manage Transactions (Full CRUD)**
  - Record income or expense entries with amount, category, date, and description.
  - Strict input validation (blocks negative, zero, or invalid amounts and malformed dates).
  - View all transactions, edit existing entries, delete with confirmation, and export filtered results to CSV.
  - Search by keyword and filter by type, category, date range, and sort order.
- **Expense Categories**
  - `Food`, `Travel`, `Shopping`, `Education`, `Entertainment`, `Healthcare`, `Bills`, and `Others` (plus dedicated income categories).
- **Budget Management**
  - Set and persist monthly budgets in SQLite.
  - Track amount spent, remaining budget, and usage percentage.
  - Automatic warning alerts when nearing (`>= 80%`) or exceeding (`> 100%`) the monthly budget limit.
- **Reports & Analytics**
  - Daily, weekly, and monthly expense report tables.
  - Interactive **Pie Chart** (expenses by category) and **Bar Chart** (monthly income vs. expenses) powered by Chart.js.
- **Persistent Storage**
  - All transactions and monthly budgets are stored in SQLite (`instance/expense_tracker.db`) and preserved across page refreshes and server restarts.

## Tech Stack

- **Frontend:** HTML5, CSS3, Vanilla JavaScript, Chart.js
- **Backend:** Python, Flask
- **Database:** SQLite (`sqlite3`)
- **Testing:** `pytest`

## Project Structure

```text
FinTrack/
├── .env.example
├── .gitignore
├── LICENSE
├── README.md
├── requirements.txt
├── app.py
├── config.py
├── db.py
├── routes/
│   ├── __init__.py
│   ├── api.py
│   └── pages.py
├── static/
│   ├── css/
│   │   └── styles.css
│   ├── js/
│   │   ├── app.js
│   │   └── charts.js
│   └── vendor/
│       └── chart.umd.min.js
├── templates/
│   └── index.html
└── tests/
    └── test_app.py
```

## Installation & Running Locally

### 1. Clone the repository

```bash
git clone https://github.com/<your-username>/<your-repo-name>.git
cd FinTrack
```

### 2. Create and activate a virtual environment

**Windows (PowerShell):**
```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
```

**macOS / Linux:**
```bash
python3 -m venv venv
source venv/bin/activate
```

### 3. Install dependencies

```bash
pip install -r requirements.txt
```

### 4. Run the application

```bash
python app.py
```

Open your browser and visit `http://127.0.0.1:5000`.

## Running Tests

```bash
pytest -v
```

## REST API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/dashboard?month=YYYY-MM` | Overall totals, monthly summary, budget, and recent transactions |
| `GET` | `/api/transactions` | List transactions with optional `search`, `type`, `category`, `start_date`, `end_date`, `month`, `sort` |
| `POST` | `/api/transactions` | Create a new transaction |
| `PUT` | `/api/transactions/<id>` | Update an existing transaction |
| `DELETE` | `/api/transactions/<id>` | Delete a transaction |
| `GET` | `/api/transactions/export` | Export filtered transactions as CSV |
| `GET` | `/api/budget?month=YYYY-MM` | Get monthly budget and spending status |
| `PUT` | `/api/budget` | Set or update a monthly budget |
| `DELETE` | `/api/budget?month=YYYY-MM` | Clear a monthly budget |
| `GET` | `/api/reports?period=daily\|weekly\|monthly&scope=month\|all&month=YYYY-MM` | Generate reports and chart datasets |

## Pushing to GitHub

This repository includes `.gitignore`, `LICENSE`, `requirements.txt`, `.env.example`, and `README.md` so you can commit and push cleanly without tracking virtual environments or local `.db` files:

```bash
git init
git add .
git commit -m "Initial commit: Expense Tracker – Personal Finance Manager"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo-name>.git
git push -u origin main
```
