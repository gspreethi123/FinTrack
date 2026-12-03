/**
 * Chart.js visualization helpers for Expense Tracker.
 */

window.FinanceCharts = (function () {
  const CATEGORY_COLORS = {
    Food: "#f97316",
    Travel: "#0ea5e9",
    Shopping: "#8b5cf6",
    Education: "#4f46e5",
    Entertainment: "#ec4899",
    Healthcare: "#10b981",
    Bills: "#ef4444",
    Others: "#64748b",
  };

  const FALLBACK_COLORS = [
    "#4f46e5",
    "#0ea5e9",
    "#10b981",
    "#f97316",
    "#ec4899",
    "#8b5cf6",
    "#ef4444",
    "#64748b",
  ];

  const instances = {};

  function destroyChart(canvasId) {
    if (instances[canvasId]) {
      instances[canvasId].destroy();
      delete instances[canvasId];
    }
  }

  function formatMoney(val, symbol) {
    const num = Number(val) || 0;
    return `${symbol}${num.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function renderCategoryPie(canvasId, emptyId, items, currencySymbol) {
    const canvas = document.getElementById(canvasId);
    const emptyEl = document.getElementById(emptyId);
    if (!canvas) return;

    destroyChart(canvasId);

    const hasData = Array.isArray(items) && items.some((item) => item.total > 0);
    if (!hasData || typeof window.Chart === "undefined") {
      if (emptyEl) {
        emptyEl.classList.remove("hidden");
        if (typeof window.Chart === "undefined") {
          emptyEl.textContent = "Chart library unavailable offline.";
        }
      }
      return;
    }

    if (emptyEl) emptyEl.classList.add("hidden");

    const filtered = items.filter((item) => item.total > 0);
    const labels = filtered.map((item) => item.category);
    const data = filtered.map((item) => item.total);
    const colors = labels.map(
      (cat, idx) =>
        CATEGORY_COLORS[cat] || FALLBACK_COLORS[idx % FALLBACK_COLORS.length]
    );

    instances[canvasId] = new window.Chart(canvas, {
      type: "pie",
      data: {
        labels,
        datasets: [
          {
            data,
            backgroundColor: colors,
            borderColor: "#ffffff",
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              usePointStyle: true,
              padding: 14,
              font: { family: "Inter, sans-serif", size: 12 },
            },
          },
          tooltip: {
            callbacks: {
              label: function (ctx) {
                const item = filtered[ctx.dataIndex];
                const formatted = formatMoney(item.total, currencySymbol);
                return ` ${item.category}: ${formatted} (${item.percentage}%)`;
              },
            },
          },
        },
      },
    });
  }

  function renderMonthlyBar(canvasId, emptyId, items, currencySymbol) {
    const canvas = document.getElementById(canvasId);
    const emptyEl = document.getElementById(emptyId);
    if (!canvas) return;

    destroyChart(canvasId);

    const hasData =
      Array.isArray(items) &&
      items.some((item) => item.income > 0 || item.expense > 0);

    if (!hasData || typeof window.Chart === "undefined") {
      if (emptyEl) {
        emptyEl.classList.remove("hidden");
        if (typeof window.Chart === "undefined") {
          emptyEl.textContent = "Chart library unavailable offline.";
        }
      }
      return;
    }

    if (emptyEl) emptyEl.classList.add("hidden");

    const labels = items.map((item) => item.label);
    const incomeData = items.map((item) => item.income);
    const expenseData = items.map((item) => item.expense);

    instances[canvasId] = new window.Chart(canvas, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Income",
            data: incomeData,
            backgroundColor: "#10b981",
            borderRadius: 6,
            maxBarThickness: 28,
          },
          {
            label: "Expenses",
            data: expenseData,
            backgroundColor: "#ef4444",
            borderRadius: 6,
            maxBarThickness: 28,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: { family: "Inter, sans-serif", size: 12 } },
          },
          y: {
            beginAtZero: true,
            grid: { color: "#e2e8f0" },
            ticks: {
              font: { family: "Inter, sans-serif", size: 11 },
              callback: function (value) {
                return `${currencySymbol}${Number(value).toLocaleString()}`;
              },
            },
          },
        },
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              usePointStyle: true,
              padding: 14,
              font: { family: "Inter, sans-serif", size: 12 },
            },
          },
          tooltip: {
            callbacks: {
              label: function (ctx) {
                return ` ${ctx.dataset.label}: ${formatMoney(
                  ctx.parsed.y,
                  currencySymbol
                )}`;
              },
            },
          },
        },
      },
    });
  }

  return {
    renderCategoryPie,
    renderMonthlyBar,
  };
})();
