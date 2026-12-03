/**
 * Expense Tracker – Personal Finance Manager
 * Frontend application controller connected to Flask + SQLite REST API.
 */

(function () {
  const CONFIG = window.APP_CONFIG || {
    currencySymbol: "$",
    expenseCategories: [
      "Food",
      "Travel",
      "Shopping",
      "Education",
      "Entertainment",
      "Healthcare",
      "Bills",
      "Others",
    ],
    incomeCategories: [
      "Salary",
      "Freelance",
      "Business",
      "Investments",
      "Gift",
      "Others",
    ],
  };

  const SECTION_META = {
    dashboard: {
      title: "Dashboard",
      subtitle: "Overview of your income, expenses, and monthly budget",
    },
    "add-transaction": {
      title: "Add Transaction",
      subtitle: "Record a new income or expense entry",
    },
    transactions: {
      title: "Transactions",
      subtitle: "View, search, filter, edit, and delete transactions",
    },
    budget: {
      title: "Budget Management",
      subtitle: "Set monthly spending limits and monitor budget health",
    },
    reports: {
      title: "Reports & Analytics",
      subtitle: "Daily, weekly, and monthly reports with interactive charts",
    },
  };

  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function getCurrentMonthISO() {
    return getTodayISO().slice(0, 7);
  }

  const state = {
    activeSection: "dashboard",
    activeMonth: getCurrentMonthISO(),
    reportPeriod: "daily",
    reportScope: "month",
    transactions: [],
    pendingDeleteId: null,
    searchTimer: null,
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text == null ? "" : String(text);
    return div.innerHTML;
  }

  function formatMoney(amount, signed = false) {
    const num = Number(amount) || 0;
    const absFormatted = `${CONFIG.currencySymbol}${Math.abs(num).toLocaleString(
      undefined,
      {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }
    )}`;
    if (signed) {
      if (num > 0) return `+${absFormatted}`;
      if (num < 0) return `-${absFormatted}`;
    } else if (num < 0) {
      return `-${absFormatted}`;
    }
    return absFormatted;
  }

  function formatMonthLabel(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || "";
    const [y, m] = ym.split("-").map(Number);
    const dt = new Date(y, m - 1, 1);
    return dt.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }

  function formatDateDisplay(isoDate) {
    if (!isoDate) return "";
    const [y, m, d] = isoDate.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }

  function showToast(message, type = "success") {
    const container = $("toastContainer");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  async function apiRequest(url, options = {}) {
    const opts = {
      headers: { "Content-Type": "application/json" },
      ...options,
    };
    const response = await fetch(url, opts);
    let data = null;
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      data = await response.json();
    }
    if (!response.ok) {
      const msg = (data && data.error) || `Request failed (${response.status})`;
      throw new Error(msg);
    }
    return data;
  }

  // Navigation & Sidebar
  function openSidebar() {
    $("sidebar").classList.add("open");
    $("sidebarBackdrop").classList.add("open");
  }

  function closeSidebar() {
    $("sidebar").classList.remove("open");
    $("sidebarBackdrop").classList.remove("open");
  }

  function navigateTo(sectionName) {
    if (!SECTION_META[sectionName]) return;
    state.activeSection = sectionName;

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.section === sectionName);
    });
    document.querySelectorAll(".view-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `section-${sectionName}`);
    });

    $("pageTitle").textContent = SECTION_META[sectionName].title;
    $("pageSubtitle").textContent = SECTION_META[sectionName].subtitle;

    closeSidebar();

    if (sectionName === "dashboard") loadDashboard();
    if (sectionName === "transactions") loadTransactions();
    if (sectionName === "budget") loadBudget();
    if (sectionName === "reports") loadReports();
  }

  // Category Select Population
  function populateCategoryOptions(selectEl, txType, selectedValue = "") {
    if (!selectEl) return;
    const categories =
      txType === "income" ? CONFIG.incomeCategories : CONFIG.expenseCategories;
    selectEl.innerHTML = categories
      .map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`)
      .join("");
    if (selectedValue && categories.includes(selectedValue)) {
      selectEl.value = selectedValue;
    }
  }

  function populateFilterCategories() {
    const filterCat = $("filterCategory");
    if (!filterCat) return;
    const allCats = Array.from(
      new Set([...CONFIG.expenseCategories, ...CONFIG.incomeCategories])
    );
    filterCat.innerHTML =
      '<option value="all">All Categories</option>' +
      allCats
        .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
        .join("");
  }

  // Validation
  function clearFormErrors(prefix) {
    ["Amount", "Date", "Category", "Description"].forEach((field) => {
      const errEl = $(`${prefix}${field}Error`);
      const inputEl = $(`${prefix}${field}Input`);
      if (errEl) errEl.textContent = "";
      if (inputEl) inputEl.classList.remove("is-invalid");
    });
  }

  function setFieldError(prefix, field, message) {
    const errEl = $(`${prefix}${field}Error`);
    const inputEl = $(`${prefix}${field}Input`);
    if (errEl) errEl.textContent = message;
    if (inputEl) inputEl.classList.add("is-invalid");
  }

  function validateTransactionForm(prefix) {
    clearFormErrors(prefix);
    let valid = true;

    const type = $(`${prefix}TypeInput`).value;
    const amountRaw = $(`${prefix}AmountInput`).value.trim();
    const amountNum = Number(amountRaw);
    const dateVal = $(`${prefix}DateInput`).value.trim();
    const categoryVal = $(`${prefix}CategoryInput`).value.trim();
    const descVal = $(`${prefix}DescriptionInput`).value.trim();

    if (!amountRaw || Number.isNaN(amountNum) || !Number.isFinite(amountNum)) {
      setFieldError(prefix, "Amount", "Please enter a valid numeric amount.");
      valid = false;
    } else if (amountNum <= 0) {
      setFieldError(prefix, "Amount", "Amount must be greater than zero.");
      valid = false;
    } else if (amountNum > 1000000000) {
      setFieldError(prefix, "Amount", "Amount exceeds maximum allowed limit.");
      valid = false;
    }

    if (!dateVal || !/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
      setFieldError(prefix, "Date", "Please select a valid transaction date.");
      valid = false;
    }

    if (!categoryVal) {
      setFieldError(prefix, "Category", "Please select a category.");
      valid = false;
    }

    if (!descVal) {
      setFieldError(prefix, "Description", "Please enter a description.");
      valid = false;
    } else if (descVal.length > 200) {
      setFieldError(
        prefix,
        "Description",
        "Description must be 200 characters or fewer."
      );
      valid = false;
    }

    if (!valid) return null;

    return {
      type,
      amount: Math.round(amountNum * 100) / 100,
      date: dateVal,
      category: categoryVal,
      description: descVal,
    };
  }

  // Global Budget Banner & Sidebar Hint
  function renderGlobalBudgetUI(budget) {
    const banner = $("globalBudgetAlert");
    const sidebarLabel = $("sidebarMonthLabel");
    const sidebarHint = $("sidebarBudgetHint");

    if (sidebarLabel) {
      sidebarLabel.textContent = formatMonthLabel(state.activeMonth);
    }

    if (!budget || !budget.has_budget) {
      if (sidebarHint) sidebarHint.textContent = "No monthly budget set";
      if (banner) {
        banner.classList.add("hidden");
        banner.innerHTML = "";
      }
      return;
    }

    if (sidebarHint) {
      sidebarHint.textContent = `${formatMoney(budget.spent)} / ${formatMoney(
        budget.budget_amount
      )} (${budget.percent_used}%)`;
    }

    if (!banner) return;

    if (budget.status === "exceeded") {
      banner.className = "alert-banner danger";
      banner.innerHTML = `
        <span><strong>Budget Limit Exceeded (${escapeHtml(
          formatMonthLabel(budget.month)
        )}):</strong> You have spent ${formatMoney(
        budget.spent
      )} against a budget of ${formatMoney(
        budget.budget_amount
      )} (exceeded by ${formatMoney(budget.exceeded_by)}).</span>
        <button type="button" class="btn btn-secondary btn-sm" id="bannerBudgetBtn">Review Budget</button>
      `;
      banner.classList.remove("hidden");
      const btn = $("bannerBudgetBtn");
      if (btn) btn.addEventListener("click", () => navigateTo("budget"));
    } else if (budget.status === "warning") {
      banner.className = "alert-banner warning";
      banner.innerHTML = `
        <span><strong>Budget Alert (${escapeHtml(
          formatMonthLabel(budget.month)
        )}):</strong> You have used ${budget.percent_used}% of your monthly budget. ${formatMoney(
        budget.remaining
      )} remaining.</span>
        <button type="button" class="btn btn-secondary btn-sm" id="bannerBudgetBtn">View Budget</button>
      `;
      banner.classList.remove("hidden");
      const btn = $("bannerBudgetBtn");
      if (btn) btn.addEventListener("click", () => navigateTo("budget"));
    } else {
      banner.classList.add("hidden");
      banner.innerHTML = "";
    }
  }

  // 1. Dashboard Loader
  async function loadDashboard() {
    try {
      const [dashData, repData] = await Promise.all([
        apiRequest(`/api/dashboard?month=${encodeURIComponent(state.activeMonth)}`),
        apiRequest(
          `/api/reports?period=monthly&scope=month&month=${encodeURIComponent(
            state.activeMonth
          )}`
        ),
      ]);

      const { summary, monthly_summary, budget, recent_transactions } = dashData;

      $("kpiTotalIncome").textContent = formatMoney(summary.total_income);
      $("kpiTotalExpenses").textContent = formatMoney(summary.total_expenses);

      const balEl = $("kpiRemainingBalance");
      balEl.textContent = formatMoney(summary.remaining_balance);
      balEl.classList.toggle("text-expense", summary.remaining_balance < 0);
      balEl.classList.toggle("text-income", summary.remaining_balance > 0);
      $("kpiBalanceFoot").textContent =
        summary.total_transactions > 0
          ? `Across ${summary.total_transactions} transaction(s)`
          : "Income minus expenses";

      $("kpiMonthlyExpenses").textContent = formatMoney(monthly_summary.expenses);
      $("kpiMonthlyFoot").textContent = `${formatMonthLabel(
        monthly_summary.month
      )} • ${monthly_summary.transaction_count} entry(s)`;

      $("dashSummaryMonthLabel").textContent = `Summary for ${formatMonthLabel(
        monthly_summary.month
      )}`;
      $("dashMonthIncome").textContent = formatMoney(monthly_summary.income);
      $("dashMonthExpenses").textContent = formatMoney(monthly_summary.expenses);

      const netEl = $("dashMonthNet");
      netEl.textContent = formatMoney(monthly_summary.net, true);
      netEl.className =
        monthly_summary.net > 0
          ? "text-income"
          : monthly_summary.net < 0
          ? "text-expense"
          : "";

      $("dashTopCategory").textContent = monthly_summary.top_category
        ? `${monthly_summary.top_category} (${formatMoney(
            monthly_summary.top_category_amount
          )})`
        : "—";

      // Dashboard Budget Progress
      const bar = $("dashBudgetBar");
      const badge = $("dashBudgetPct");
      if (!budget.has_budget) {
        $("dashBudgetText").textContent = `No budget set for ${formatMonthLabel(
          budget.month
        )}`;
        badge.textContent = "Unset";
        badge.className = "badge badge-neutral";
        bar.style.width = "0%";
        bar.className = "progress-fill";
        $("dashBudgetSpent").textContent = `Spent: ${formatMoney(budget.spent)}`;
        $("dashBudgetRemaining").textContent = "Set a budget to track progress";
      } else {
        $("dashBudgetText").textContent = `Monthly Budget: ${formatMoney(
          budget.budget_amount
        )}`;
        badge.textContent = `${budget.percent_used}% used`;
        badge.className =
          budget.status === "exceeded"
            ? "badge badge-expense"
            : budget.status === "warning"
            ? "badge badge-warning"
            : "badge badge-income";
        bar.style.width = `${Math.min(100, budget.percent_used)}%`;
        bar.className = `progress-fill status-${budget.status}`;
        $("dashBudgetSpent").textContent = `Spent: ${formatMoney(budget.spent)}`;
        $("dashBudgetRemaining").textContent =
          budget.remaining < 0
            ? `Exceeded by: ${formatMoney(Math.abs(budget.remaining))}`
            : `Remaining: ${formatMoney(budget.remaining)}`;
      }

      renderGlobalBudgetUI(budget);
      renderRecentTransactions(recent_transactions);

      window.FinanceCharts.renderCategoryPie(
        "dashCategoryChart",
        "dashCategoryEmpty",
        repData.expense_by_category,
        CONFIG.currencySymbol
      );
      window.FinanceCharts.renderMonthlyBar(
        "dashMonthlyChart",
        "dashMonthlyEmpty",
        repData.monthly_comparison,
        CONFIG.currencySymbol
      );
    } catch (err) {
      showToast(err.message || "Failed to load dashboard.", "error");
    }
  }

  function renderRecentTransactions(items) {
    const list = $("recentTransactionsList");
    if (!list) return;
    if (!items || items.length === 0) {
      list.innerHTML =
        '<div class="empty-state"><p>No transactions yet. Add your first income or expense to get started.</p></div>';
      return;
    }

    list.innerHTML = items
      .map((tx) => {
        const isIncome = tx.type === "income";
        const signClass = isIncome ? "text-income" : "text-expense";
        const amountStr = `${isIncome ? "+" : "-"}${formatMoney(tx.amount)}`;
        return `
          <div class="recent-item">
            <div class="recent-item-left">
              <span class="recent-desc">${escapeHtml(tx.description)}</span>
              <span class="recent-meta">${escapeHtml(tx.category)} • ${escapeHtml(
          formatDateDisplay(tx.date)
        )}</span>
            </div>
            <span class="recent-amount ${signClass}">${amountStr}</span>
          </div>
        `;
      })
      .join("");
  }

  // 2. Transactions CRUD
  function buildFilterQueryString() {
    const params = new URLSearchParams();
    const search = $("filterSearch").value.trim();
    const type = $("filterType").value;
    const category = $("filterCategory").value;
    const startDate = $("filterStartDate").value;
    const endDate = $("filterEndDate").value;
    const sort = $("filterSort").value;

    if (search) params.set("search", search);
    if (type && type !== "all") params.set("type", type);
    if (category && category !== "all") params.set("category", category);
    if (startDate) params.set("start_date", startDate);
    if (endDate) params.set("end_date", endDate);
    if (sort) params.set("sort", sort);

    return params.toString();
  }

  async function loadTransactions() {
    try {
      const qs = buildFilterQueryString();
      const data = await apiRequest(`/api/transactions${qs ? `?${qs}` : ""}`);
      state.transactions = data.transactions || [];

      $("txCountLabel").textContent = data.count;
      $("txFilteredIncome").textContent = formatMoney(data.totals.income);
      $("txFilteredExpense").textContent = formatMoney(data.totals.expense);
      const netEl = $("txFilteredNet");
      netEl.textContent = formatMoney(data.totals.net, true);
      netEl.className =
        data.totals.net > 0
          ? "text-income"
          : data.totals.net < 0
          ? "text-expense"
          : "";

      renderTransactionsTable(state.transactions);
    } catch (err) {
      showToast(err.message || "Failed to load transactions.", "error");
    }
  }

  function renderTransactionsTable(items) {
    const tbody = $("transactionsTableBody");
    const emptyState = $("transactionsEmptyState");
    if (!tbody) return;

    if (!items || items.length === 0) {
      tbody.innerHTML = "";
      emptyState.classList.remove("hidden");
      return;
    }

    emptyState.classList.add("hidden");
    tbody.innerHTML = items
      .map((tx) => {
        const isIncome = tx.type === "income";
        const badgeClass = isIncome ? "badge-income" : "badge-expense";
        const amountClass = isIncome ? "text-income" : "text-expense";
        const signedAmt = `${isIncome ? "+" : "-"}${formatMoney(tx.amount)}`;

        return `
          <tr>
            <td>${escapeHtml(formatDateDisplay(tx.date))}</td>
            <td><span class="badge ${badgeClass}">${escapeHtml(
          isIncome ? "Income" : "Expense"
        )}</span></td>
            <td>${escapeHtml(tx.category)}</td>
            <td>${escapeHtml(tx.description)}</td>
            <td class="text-right ${amountClass}"><strong>${signedAmt}</strong></td>
            <td class="text-right">
              <div class="action-cell">
                <button type="button" class="btn-table" data-action="edit" data-id="${
                  tx.id
                }">Edit</button>
                <button type="button" class="btn-table btn-table-danger" data-action="delete" data-id="${
                  tx.id
                }">Delete</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  // Add Transaction Form
  function setAddType(txType) {
    $("addTypeInput").value = txType;
    $("addTypeExpense").classList.toggle("active", txType === "expense");
    $("addTypeIncome").classList.toggle("active", txType === "income");
    populateCategoryOptions($("addCategoryInput"), txType);
  }

  function resetAddForm() {
    $("addTransactionForm").reset();
    clearFormErrors("add");
    setAddType("expense");
    $("addDateInput").value = getTodayISO();
    $("addDescCount").textContent = "0 / 200";
  }

  async function handleAddSubmit(e) {
    e.preventDefault();
    const payload = validateTransactionForm("add");
    if (!payload) return;

    const btn = $("addSubmitBtn");
    btn.disabled = true;
    try {
      await apiRequest("/api/transactions", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showToast("Transaction saved successfully.", "success");
      resetAddForm();
      await refreshActiveAndGlobalState();
    } catch (err) {
      showToast(err.message || "Could not save transaction.", "error");
    } finally {
      btn.disabled = false;
    }
  }

  // Edit Modal
  function setEditType(txType, currentCategory = "") {
    $("editTypeInput").value = txType;
    $("editTypeExpense").classList.toggle("active", txType === "expense");
    $("editTypeIncome").classList.toggle("active", txType === "income");
    populateCategoryOptions($("editCategoryInput"), txType, currentCategory);
  }

  function openEditModal(tx) {
    clearFormErrors("edit");
    $("editTxId").value = tx.id;
    setEditType(tx.type, tx.category);
    $("editAmountInput").value = tx.amount;
    $("editDateInput").value = tx.date;
    $("editDescriptionInput").value = tx.description;
    $("editModal").classList.remove("hidden");
  }

  function closeEditModal() {
    $("editModal").classList.add("hidden");
  }

  async function handleEditSubmit(e) {
    e.preventDefault();
    const txId = $("editTxId").value;
    const payload = validateTransactionForm("edit");
    if (!payload) return;

    try {
      await apiRequest(`/api/transactions/${txId}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      closeEditModal();
      showToast("Transaction updated.", "success");
      await refreshActiveAndGlobalState();
    } catch (err) {
      showToast(err.message || "Failed to update transaction.", "error");
    }
  }

  // Delete Modal
  function openDeleteModal(tx) {
    state.pendingDeleteId = tx.id;
    $("deleteModalMessage").textContent = `Delete "${tx.description}" (${formatMoney(
      tx.amount
    )}) from ${formatDateDisplay(tx.date)}? This action cannot be undone.`;
    $("deleteModal").classList.remove("hidden");
  }

  function closeDeleteModal() {
    state.pendingDeleteId = null;
    $("deleteModal").classList.add("hidden");
  }

  async function confirmDelete() {
    if (!state.pendingDeleteId) return;
    try {
      await apiRequest(`/api/transactions/${state.pendingDeleteId}`, {
        method: "DELETE",
      });
      closeDeleteModal();
      showToast("Transaction deleted.", "success");
      await refreshActiveAndGlobalState();
    } catch (err) {
      showToast(err.message || "Failed to delete transaction.", "error");
    }
  }

  // 3. Budget Management
  async function loadBudget() {
    const month = $("budgetMonthInput").value || state.activeMonth;
    try {
      const data = await apiRequest(
        `/api/budget?month=${encodeURIComponent(month)}`
      );
      $("budgetMonthSubtitle").textContent = `Manage monthly limit for ${formatMonthLabel(
        data.month
      )}`;
      $("budgetAmountInput").value =
        data.has_budget && data.budget_amount !== null ? data.budget_amount : "";

      const badge = $("budgetHealthBadge");
      const bar = $("budgetProgressBar");
      const statusAlert = $("budgetStatusAlert");

      $("budgetSpentVal").textContent = formatMoney(data.spent);
      $("budgetPercentVal").textContent = `${data.percent_used}%`;

      if (!data.has_budget) {
        badge.textContent = "Unset";
        badge.className = "badge badge-neutral";
        $("budgetLimitVal").textContent = "—";
        $("budgetRemainingLabel").textContent = "Remaining Budget";
        $("budgetRemainingVal").textContent = "—";
        $("budgetRemainingVal").className = "";
        bar.style.width = "0%";
        bar.className = "progress-fill";
        statusAlert.classList.add("hidden");
      } else {
        $("budgetLimitVal").textContent = formatMoney(data.budget_amount);
        bar.style.width = `${Math.min(100, data.percent_used)}%`;
        bar.className = `progress-fill status-${data.status}`;

        if (data.status === "exceeded") {
          badge.textContent = "Exceeded";
          badge.className = "badge badge-expense";
          $("budgetRemainingLabel").textContent = "Exceeded By";
          $("budgetRemainingVal").textContent = formatMoney(data.exceeded_by);
          $("budgetRemainingVal").className = "text-expense";
          statusAlert.className = "inline-alert danger";
          statusAlert.textContent = `Warning: You have exceeded your ${formatMonthLabel(
            data.month
          )} budget limit by ${formatMoney(data.exceeded_by)}.`;
          statusAlert.classList.remove("hidden");
        } else if (data.status === "warning") {
          badge.textContent = "Near Limit";
          badge.className = "badge badge-warning";
          $("budgetRemainingLabel").textContent = "Remaining Budget";
          $("budgetRemainingVal").textContent = formatMoney(data.remaining);
          $("budgetRemainingVal").className = "";
          statusAlert.className = "inline-alert warning";
          statusAlert.textContent = `Heads up: You have spent ${data.percent_used}% of your monthly budget.`;
          statusAlert.classList.remove("hidden");
        } else {
          badge.textContent = "On Track";
          badge.className = "badge badge-income";
          $("budgetRemainingLabel").textContent = "Remaining Budget";
          $("budgetRemainingVal").textContent = formatMoney(data.remaining);
          $("budgetRemainingVal").className = "text-income";
          statusAlert.className = "inline-alert success";
          statusAlert.textContent = `Great job! You are within budget with ${formatMoney(
            data.remaining
          )} remaining.`;
          statusAlert.classList.remove("hidden");
        }
      }

      if (month === state.activeMonth) {
        renderGlobalBudgetUI(data);
      }

      renderBudgetCategoryBreakdown(data.category_spending || [], data.spent);
    } catch (err) {
      showToast(err.message || "Failed to load budget.", "error");
    }
  }

  function renderBudgetCategoryBreakdown(items, totalSpent) {
    const container = $("budgetCategoryList");
    if (!container) return;
    if (!items || items.length === 0) {
      container.innerHTML =
        '<div class="empty-state"><p>No expenses recorded for this month yet.</p></div>';
      return;
    }

    container.innerHTML = items
      .map((item) => {
        const pct = totalSpent > 0 ? Math.round((item.total / totalSpent) * 100) : 0;
        return `
          <div class="budget-cat-row">
            <span class="budget-cat-name">${escapeHtml(item.category)}</span>
            <div class="progress-track">
              <div class="progress-fill" style="width: ${pct}%"></div>
            </div>
            <span><strong>${formatMoney(item.total)}</strong> (${pct}%)</span>
          </div>
        `;
      })
      .join("");
  }

  async function handleBudgetSubmit(e) {
    e.preventDefault();
    const errEl = $("budgetAmountError");
    const input = $("budgetAmountInput");
    errEl.textContent = "";
    input.classList.remove("is-invalid");

    const month = $("budgetMonthInput").value || state.activeMonth;
    const raw = input.value.trim();
    const num = Number(raw);
    if (!raw || Number.isNaN(num) || !Number.isFinite(num) || num < 0) {
      errEl.textContent = "Please enter a valid non-negative budget amount.";
      input.classList.add("is-invalid");
      return;
    }

    try {
      await apiRequest("/api/budget", {
        method: "PUT",
        body: JSON.stringify({
          month,
          amount: Math.round(num * 100) / 100,
        }),
      });
      if (month !== state.activeMonth) {
        state.activeMonth = month;
        $("activeMonthInput").value = month;
      }
      showToast("Monthly budget saved.", "success");
      await refreshActiveAndGlobalState();
    } catch (err) {
      showToast(err.message || "Failed to save budget.", "error");
    }
  }

  async function handleClearBudget() {
    const month = $("budgetMonthInput").value || state.activeMonth;
    try {
      await apiRequest(`/api/budget?month=${encodeURIComponent(month)}`, {
        method: "DELETE",
      });
      showToast("Monthly budget cleared.", "success");
      await refreshActiveAndGlobalState();
    } catch (err) {
      showToast(err.message || "Failed to clear budget.", "error");
    }
  }

  // 4. Reports & Analytics
  async function loadReports() {
    try {
      const qs = new URLSearchParams({
        period: state.reportPeriod,
        scope: state.reportScope,
        month: state.activeMonth,
      });
      const data = await apiRequest(`/api/reports?${qs.toString()}`);

      const summary = data.period_report.summary;
      $("repTotalExpense").textContent = formatMoney(summary.total_expense);
      $("repTotalIncome").textContent = formatMoney(summary.total_income);
      $("repAvgExpense").textContent = formatMoney(summary.average_expense);
      $("repHighestPeriod").textContent = summary.highest_period
        ? `${summary.highest_period.label} (${formatMoney(
            summary.highest_period.expense
          )})`
        : "—";

      $("repCategorySubtitle").textContent =
        state.reportScope === "month"
          ? `Share of expenses for ${formatMonthLabel(state.activeMonth)}`
          : "All-time share of expenses across categories";

      const titleMap = {
        daily: "Daily Expense Report",
        weekly: "Weekly Expense Report",
        monthly: "Monthly Expense Report",
      };
      $("periodTableTitle").textContent = titleMap[state.reportPeriod];

      window.FinanceCharts.renderCategoryPie(
        "reportCategoryChart",
        "reportCategoryEmpty",
        data.expense_by_category,
        CONFIG.currencySymbol
      );
      window.FinanceCharts.renderMonthlyBar(
        "reportMonthlyChart",
        "reportMonthlyEmpty",
        data.monthly_comparison,
        CONFIG.currencySymbol
      );

      renderReportTable(data.period_report.items);
    } catch (err) {
      showToast(err.message || "Failed to load reports.", "error");
    }
  }

  function renderReportTable(items) {
    const tbody = $("reportTableBody");
    const emptyEl = $("reportTableEmpty");
    if (!tbody) return;

    if (!items || items.length === 0) {
      tbody.innerHTML = "";
      emptyEl.classList.remove("hidden");
      return;
    }

    emptyEl.classList.add("hidden");
    tbody.innerHTML = items
      .map((row) => {
        const netClass =
          row.net > 0 ? "text-income" : row.net < 0 ? "text-expense" : "";
        return `
          <tr>
            <td><strong>${escapeHtml(row.label)}</strong></td>
            <td>${row.count}</td>
            <td>${escapeHtml(row.top_category || "—")}</td>
            <td class="text-right text-income">${formatMoney(row.income)}</td>
            <td class="text-right text-expense">${formatMoney(row.expense)}</td>
            <td class="text-right ${netClass}"><strong>${formatMoney(
          row.net,
          true
        )}</strong></td>
          </tr>
        `;
      })
      .join("");
  }

  async function refreshActiveAndGlobalState() {
    try {
      const budgetData = await apiRequest(
        `/api/budget?month=${encodeURIComponent(state.activeMonth)}`
      );
      renderGlobalBudgetUI(budgetData);
    } catch (_) {
      // Ignore secondary refresh error; active loader handles user feedback
    }

    if (state.activeSection === "dashboard") await loadDashboard();
    if (state.activeSection === "transactions") await loadTransactions();
    if (state.activeSection === "budget") await loadBudget();
    if (state.activeSection === "reports") await loadReports();
  }

  function bindEvents() {
    // Sidebar & Navigation
    $("openSidebarBtn").addEventListener("click", openSidebar);
    $("closeSidebarBtn").addEventListener("click", closeSidebar);
    $("sidebarBackdrop").addEventListener("click", closeSidebar);

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => navigateTo(btn.dataset.section));
    });

    document.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => navigateTo(btn.dataset.goto));
    });

    $("quickAddBtn").addEventListener("click", () =>
      navigateTo("add-transaction")
    );

    // Active Month Picker
    $("activeMonthInput").addEventListener("change", (e) => {
      const val = e.target.value;
      if (!val) return;
      state.activeMonth = val;
      $("budgetMonthInput").value = val;
      refreshActiveAndGlobalState();
    });

    // Add Transaction Form
    $("addTypeExpense").addEventListener("click", () => setAddType("expense"));
    $("addTypeIncome").addEventListener("click", () => setAddType("income"));
    $("addDescriptionInput").addEventListener("input", (e) => {
      $("addDescCount").textContent = `${e.target.value.length} / 200`;
    });
    $("addTransactionForm").addEventListener("submit", handleAddSubmit);
    $("addResetBtn").addEventListener("click", () => {
      setTimeout(resetAddForm, 0);
    });

    // Transactions Filter Controls
    $("filterSearch").addEventListener("input", () => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(loadTransactions, 220);
    });
    [
      "filterType",
      "filterCategory",
      "filterStartDate",
      "filterEndDate",
      "filterSort",
    ].forEach((id) => {
      $(id).addEventListener("change", loadTransactions);
    });

    $("resetFiltersBtn").addEventListener("click", () => {
      $("filterSearch").value = "";
      $("filterType").value = "all";
      $("filterCategory").value = "all";
      $("filterStartDate").value = "";
      $("filterEndDate").value = "";
      $("filterSort").value = "date_desc";
      loadTransactions();
    });

    $("exportCsvBtn").addEventListener("click", () => {
      const qs = buildFilterQueryString();
      window.location.href = `/api/transactions/export${qs ? `?${qs}` : ""}`;
    });

    // Table Edit / Delete Delegation
    $("transactionsTableBody").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const id = Number(btn.dataset.id);
      const tx = state.transactions.find((item) => item.id === id);
      if (!tx) return;
      if (btn.dataset.action === "edit") openEditModal(tx);
      if (btn.dataset.action === "delete") openDeleteModal(tx);
    });

    // Edit Modal
    $("editTypeExpense").addEventListener("click", () => setEditType("expense"));
    $("editTypeIncome").addEventListener("click", () => setEditType("income"));
    $("closeEditModalBtn").addEventListener("click", closeEditModal);
    $("cancelEditBtn").addEventListener("click", closeEditModal);
    $("editTransactionForm").addEventListener("submit", handleEditSubmit);
    $("editModal").addEventListener("click", (e) => {
      if (e.target === $("editModal")) closeEditModal();
    });

    // Delete Modal
    $("closeDeleteModalBtn").addEventListener("click", closeDeleteModal);
    $("cancelDeleteBtn").addEventListener("click", closeDeleteModal);
    $("confirmDeleteBtn").addEventListener("click", confirmDelete);
    $("deleteModal").addEventListener("click", (e) => {
      if (e.target === $("deleteModal")) closeDeleteModal();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeEditModal();
        closeDeleteModal();
        closeSidebar();
      }
    });

    // Budget Form
    $("budgetMonthInput").addEventListener("change", () => {
      loadBudget();
    });
    $("budgetForm").addEventListener("submit", handleBudgetSubmit);
    $("clearBudgetBtn").addEventListener("click", handleClearBudget);

    // Reports Controls
    document.querySelectorAll(".seg-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document
          .querySelectorAll(".seg-tab")
          .forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        state.reportPeriod = tab.dataset.period;
        loadReports();
      });
    });

    $("reportScopeSelect").addEventListener("change", (e) => {
      state.reportScope = e.target.value;
      loadReports();
    });
  }

  function init() {
    $("activeMonthInput").value = state.activeMonth;
    $("budgetMonthInput").value = state.activeMonth;
    populateFilterCategories();
    resetAddForm();
    bindEvents();
    loadDashboard();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
