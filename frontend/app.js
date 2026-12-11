(() => {
  const API_BASE = "/api/v1";

  function getCurrentYearMonth() {
    return new Date().toISOString().slice(0, 7);
  }

  function shiftYearMonth(ym, delta) {
    const [yStr, mStr] = (ym || getCurrentYearMonth()).split("-");
    const year = parseInt(yStr, 10);
    const month = parseInt(mStr, 10) - 1 + delta;
    const d = new Date(Date.UTC(year, month, 1));
    return d.toISOString().slice(0, 7);
  }

  const state = {
    billingMonth: getCurrentYearMonth(),
    shops: [],
    selectedShopIds: new Set(),
    bills: [],
    mailMode: false,
    selectedMailShopIds: new Set(),
    allEbRecords: [],
    uploadHistory: { total_uploads: 0, uploads: [] },
    activeShopModalId: null,
    selectedBillingShopId: null,
    selectedShopHistoryBills: [],
    activeShopBill: null,
    charts: {
      overviewPie: null,
      overviewBar: null,
      shopBillPie: null,
      shopTrendBar: null,
    },
    ebRecord: null,
    selectedEbShopId: "",
    selectedFile: null,
    selectedExtraFile: null,
    lastWarnings: [],
    lastAlerts: [],
  };

  // --- Helpers ---
  function formatCurrency(val) {
    const num = Number(val || 0);
    return (
      "₹" +
      num.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    );
  }

  function escapeHtml(text) {
    if (text === null || text === undefined) return "";
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(message, type = "success") {
    const container = document.getElementById("toast-container");
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
  }

  const apiCache = new Map();
  const API_CACHE_TTL_MS = 15000;

  async function apiRequest(url, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const isGet = method === "GET";

    if (!isGet) {
      apiCache.clear();
    } else if (apiCache.has(url)) {
      const cached = apiCache.get(url);
      if (Date.now() - cached.ts < API_CACHE_TTL_MS) {
        return cached.data;
      }
    }

    const fetchOptions = { ...options };
    if (
      typeof fetchOptions.body === "string" &&
      !(fetchOptions.headers && (fetchOptions.headers["Content-Type"] || fetchOptions.headers["content-type"]))
    ) {
      fetchOptions.headers = {
        "Content-Type": "application/json",
        ...(fetchOptions.headers || {}),
      };
    }
    const response = await fetch(url, fetchOptions);
    const contentType = response.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await response.json()
      : await response.text();
    if (!response.ok) {
      let detail = "Request failed";
      if (data && Array.isArray(data.detail)) {
        detail = data.detail
          .map((item) => (item && item.msg ? item.msg : JSON.stringify(item)))
          .join("; ");
      } else if (data && data.detail) {
        detail =
          typeof data.detail === "string"
            ? data.detail
            : JSON.stringify(data.detail);
      } else if (typeof data === "string" && data) {
        detail = data;
      }
      throw new Error(detail);
    }
    if (isGet) {
      apiCache.set(url, { data, ts: Date.now() });
    }
    return data;
  }

  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
  }

  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  function syncMonthBadges() {
    document.getElementById("global-billing-month").value = state.billingMonth;
    document.querySelectorAll("[data-month-badge]").forEach((el) => {
      el.textContent = state.billingMonth;
    });
  }

  async function setBillingMonth(newMonth) {
    if (!newMonth) return;
    state.billingMonth = newMonth;
    syncMonthBadges();
    await loadAllData(false);
    if (state.selectedBillingShopId) {
      await openShopBillingDashboard(state.selectedBillingShopId);
    }
  }

  // --- DB Health ---
  async function checkDbHealth() {
    const pill = document.getElementById("db-status-pill");
    if (!pill) return;
    try {
      const data = await apiRequest("/health/db");
      pill.title = `MongoDB Connected: ${data.database}`;
      pill.className = "db-dot status-active";
    } catch (err) {
      pill.title = "MongoDB Disconnected";
      pill.className = "db-dot status-vacated";
    }
  }

  // --- Theme & Sidebar Drawer ---
  function applyTheme(theme) {
    const isDark = theme === "dark";
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    const iconEl = document.getElementById("theme-toggle-icon");
    if (iconEl) {
      iconEl.textContent = isDark ? "☀️" : "🌙";
    }
    if (typeof Chart !== "undefined") {
      Chart.defaults.color = isDark ? "#e2e8f0" : "#1e293b";
    }
  }

  function initThemeToggle() {
    const saved = localStorage.getItem("pms_theme") || "light";
    applyTheme(saved);
    const btn = document.getElementById("btn-theme-toggle");
    if (btn) {
      btn.addEventListener("click", () => {
        const next =
          document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        localStorage.setItem("pms_theme", next);
        applyTheme(next);
      });
    }

    const sidebar = document.getElementById("app-sidebar");
    const backdrop = document.getElementById("sidebar-backdrop");
    const mobileBtn = document.getElementById("btn-mobile-menu");
    if (mobileBtn && sidebar && backdrop) {
      mobileBtn.addEventListener("click", () => {
        sidebar.classList.add("sidebar-open");
        backdrop.classList.remove("hidden");
      });
      backdrop.addEventListener("click", () => {
        sidebar.classList.remove("sidebar-open");
        backdrop.classList.add("hidden");
      });
    }
  }

  // --- Navigation Tabs ---
  const TAB_META = {
    overview: ["Upload & Overview", "Workspace / Overview & Reports"],
    shops: ["Shops Master", "Workspace / Master Directory"],
    eb: ["EB & Sub-Meters", "Workspace / Electricity & Sub-Meters"],
    billing: ["Monthly Billing & Ledger", "Workspace / Billing & Ledger"],
  };

  function initTabs() {
    const tabs = document.querySelectorAll(".nav-tab");
    const panels = document.querySelectorAll(".tab-panel");
    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.tab;
        tabs.forEach((t) => t.classList.toggle("active", t === tab));
        panels.forEach((p) =>
          p.classList.toggle("active", p.id === `tab-${target}`)
        );
        const [title, crumb] = TAB_META[target] || ["Dashboard", "Workspace"];
        const titleEl = document.getElementById("topbar-page-title");
        const crumbEl = document.getElementById("topbar-breadcrumb");
        if (titleEl) titleEl.textContent = title;
        if (crumbEl) crumbEl.textContent = crumb;

        const sidebar = document.getElementById("app-sidebar");
        const backdrop = document.getElementById("sidebar-backdrop");
        if (sidebar) sidebar.classList.remove("sidebar-open");
        if (backdrop) backdrop.classList.add("hidden");

        if (target === "eb") {
          loadAllEbSummary();
          if (state.selectedEbShopId) {
            loadEbReadings();
          }
        }
      });
    });
  }

  // --- Data Loaders ---
  async function loadAllData(openAlertsPopup = false) {
    syncMonthBadges();
    await Promise.all([
      loadShops(),
      loadBills(),
      loadAllEbSummary(),
      loadUploadHistory(),
    ]);
    renderOverview();
    if (openAlertsPopup) {
      maybeOpenMaintenanceModal();
    }
    if (state.selectedEbShopId) {
      await loadEbReadings();
    } else {
      state.ebRecord = null;
      renderEbTable();
    }
  }

  async function loadUploadHistory() {
    const data = await apiRequest(`${API_BASE}/upload/history`);
    state.uploadHistory = data;
    renderUploadHistory();
  }

  function renderUploadHistory() {
    const total = Number(state.uploadHistory?.total_uploads || 0);
    const uploads = state.uploadHistory?.uploads || [];
    document.getElementById("kpi-total-uploads").textContent = String(total);
    document.getElementById("history-total-uploads").textContent = String(total);

    const listEl = document.getElementById("upload-history-list");
    if (uploads.length === 0) {
      listEl.innerHTML = `<tr><td colspan="6" class="empty-cell">No Excel files uploaded yet.</td></tr>`;
      return;
    }

    listEl.innerHTML = uploads
      .map((item) => {
        const dt = item.uploaded_at
          ? new Date(item.uploaded_at).toLocaleString()
          : "-";
        return `
        <tr>
          <td><strong>${escapeHtml(item.filename)}</strong></td>
          <td>${escapeHtml(item.billing_month || "-")}</td>
          <td class="muted">${escapeHtml(dt)}</td>
          <td class="num">${item.shops_upserted}</td>
          <td class="num">${item.eb_records_upserted}</td>
          <td class="num">${item.bills_upserted}</td>
        </tr>`;
      })
      .join("");
  }

  async function loadShops() {
    const statusFilter = document.getElementById("shop-status-filter").value;
    const query = statusFilter
      ? `?status=${encodeURIComponent(statusFilter)}`
      : "";
    state.shops = await apiRequest(`${API_BASE}/shops${query}`);
    renderShopsCards();
    populateShopDropdowns();
  }

  async function loadBills() {
    const shopFilter = document.getElementById("bill-shop-filter").value;
    const params = new URLSearchParams();
    if (state.billingMonth) params.set("billing_month", state.billingMonth);
    if (shopFilter) params.set("shop_id", shopFilter);
    state.bills = await apiRequest(`${API_BASE}/bills?${params.toString()}`);
    renderBillingCardsGrid();
  }

  async function loadAllEbSummary() {
    const params = new URLSearchParams();
    if (state.billingMonth) params.set("billing_month", state.billingMonth);
    state.allEbRecords = await apiRequest(`${API_BASE}/eb?${params.toString()}`);
    renderAllEbSummaryTable();
  }

  async function loadEbReadings() {
    const shopId = state.selectedEbShopId;
    const shop = state.shops.find((s) => s.id === shopId);
    document.getElementById("eb-selected-shop-label").textContent = shop
      ? shop.shop_name
      : "-";
    document.getElementById("eb-selected-month-label").textContent =
      state.billingMonth || "-";

    if (!shopId) {
      state.ebRecord = null;
      renderEbTable();
      return;
    }

    const params = new URLSearchParams();
    if (state.billingMonth) params.set("billing_month", state.billingMonth);
    const records = await apiRequest(
      `${API_BASE}/eb/${encodeURIComponent(shopId)}?${params.toString()}`
    );
    state.ebRecord = records.length > 0 ? records[0] : null;
    renderEbTable();
  }

  // --- Overview Rendering ---
  function renderOverview() {
    const totalShops = state.shops.length;
    const activeCount = state.shops.filter(
      (s) => s.agreement_status === "Active"
    ).length;
    const vacatedCount = totalShops - activeCount;

    const totalBilled = state.bills.reduce(
      (acc, b) => acc + Number(b.monthly_total || 0),
      0
    );
    const totalBalance = state.bills.reduce(
      (acc, b) => acc + Number(b.total_balance || 0),
      0
    );

    document.getElementById("kpi-total-shops").textContent = String(totalShops);
    document.getElementById(
      "kpi-status-split"
    ).textContent = `${activeCount} / ${vacatedCount}`;
    document.getElementById("kpi-monthly-billed").textContent =
      formatCurrency(totalBilled);
    document.getElementById(
      "kpi-month-label"
    ).textContent = `For ${state.billingMonth}`;
    document.getElementById("kpi-total-balance").textContent =
      formatCurrency(totalBalance);

    const warnBanner = document.getElementById("overview-warnings-banner");
    const warnList = document.getElementById("overview-warnings-list");
    if (state.lastWarnings.length > 0) {
      warnList.innerHTML = state.lastWarnings
        .map((w) => `<li>${escapeHtml(w)}</li>`)
        .join("");
      warnBanner.classList.remove("hidden");
    } else {
      warnBanner.classList.add("hidden");
    }

    const missingBills = state.bills.filter((b) => b.maintenance_missing_alert);
    const alertBanner = document.getElementById("overview-alerts-banner");
    const alertList = document.getElementById("overview-alerts-list");
    const alertMessages = missingBills
      .map((b) => b.alert_message)
      .filter(Boolean);

    if (alertMessages.length > 0) {
      alertList.innerHTML = alertMessages
        .map((m) => `<li>${escapeHtml(m)}</li>`)
        .join("");
      alertBanner.classList.remove("hidden");
    } else {
      alertBanner.classList.add("hidden");
    }
  }

  function maybeOpenMaintenanceModal() {
    const missingBills = state.bills.filter((b) => b.maintenance_missing_alert);
    if (missingBills.length === 0) {
      closeModal("maintenance-modal");
      return;
    }

    const container = document.getElementById("maintenance-alert-rows");
    container.innerHTML = missingBills
      .map(
        (bill) => `
      <div class="alert-modal-row" data-bill-id="${escapeHtml(bill.id)}">
        <div>
          <strong>${escapeHtml(bill.shop_name)}</strong>
          <div class="muted">${escapeHtml(bill.billing_month)} · ${escapeHtml(
          (bill.shop_numbers || []).join(", ")
        )}</div>
        </div>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="number" class="inline-input maint-modal-input" min="0" step="0.01" placeholder="Maint. ₹" />
          <button type="button" class="btn btn-primary btn-sm btn-save-modal-maint">Save</button>
        </div>
      </div>`
      )
      .join("");

    container.querySelectorAll(".btn-save-modal-maint").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const row = btn.closest(".alert-modal-row");
        const billId = row.dataset.billId;
        const val = parseFloat(row.querySelector(".maint-modal-input").value);
        if (Number.isNaN(val) || val <= 0) {
          showToast("Please enter a positive maintenance amount.", "error");
          return;
        }
        try {
          await apiRequest(`${API_BASE}/bills/${encodeURIComponent(billId)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ maintenance: val }),
          });
          showToast("Maintenance updated and bill recalculated.");
          await loadBills();
          renderOverview();
          maybeOpenMaintenanceModal();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    openModal("maintenance-modal");
  }

  // --- Excel Upload ---
  function initExcelUpload() {
    const dropZone = document.getElementById("drop-zone");
    const fileInput = document.getElementById("excel-file-input");
    const browseBtn = document.getElementById("btn-browse-file");
    const fileLabel = document.getElementById("selected-file-name");
    const form = document.getElementById("excel-upload-form");

    function setFile(file) {
      state.selectedFile = file || null;
      fileLabel.textContent = file
        ? `${file.name} (${Math.round(file.size / 1024)} KB)`
        : "No file selected";
    }

    browseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      fileInput.click();
    });
    dropZone.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => setFile(fileInput.files[0]));

    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("drag-over");
    });
    dropZone.addEventListener("dragleave", () =>
      dropZone.classList.remove("drag-over")
    );
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.classList.remove("drag-over");
      if (e.dataTransfer.files.length > 0) {
        setFile(e.dataTransfer.files[0]);
      }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.selectedFile) {
        showToast("Please select an .xlsx Excel file first.", "error");
        return;
      }

      const formData = new FormData();
      formData.append("file", state.selectedFile);
      formData.append("mode", "full");

      const btn = document.getElementById("btn-upload-excel");
      btn.disabled = true;
      btn.textContent = "Importing...";
      try {
        const res = await apiRequest(`${API_BASE}/upload/excel`, {
          method: "POST",
          body: formData,
        });
        state.lastWarnings = res.warnings || [];
        state.lastAlerts = res.alerts || [];
        if (res.billing_month) {
          state.billingMonth = res.billing_month;
        }

        document.getElementById("sum-month").textContent = res.billing_month;
        document.getElementById("sum-shops").textContent = res.shops_upserted;
        document.getElementById("sum-eb").textContent = res.eb_records_upserted;
        document.getElementById("sum-bills").textContent = res.bills_upserted;
        document.getElementById("upload-summary-box").classList.remove("hidden");

        showToast("Full workbook imported successfully.");
        await loadAllData(true);
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Upload Full Workbook";
      }
    });
  }

  function initExtraExcelUpload() {
    const dropZone = document.getElementById("extra-drop-zone");
    const fileInput = document.getElementById("extra-excel-file-input");
    const browseBtn = document.getElementById("btn-browse-extra-file");
    const fileLabel = document.getElementById("selected-extra-file-name");
    const form = document.getElementById("extra-upload-form");

    function setFile(file) {
      state.selectedExtraFile = file || null;
      fileLabel.textContent = file
        ? `${file.name} (${Math.round(file.size / 1024)} KB)`
        : "No file selected";
    }

    browseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      fileInput.click();
    });
    dropZone.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => setFile(fileInput.files[0]));

    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("drag-over");
    });
    dropZone.addEventListener("dragleave", () =>
      dropZone.classList.remove("drag-over")
    );
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.classList.remove("drag-over");
      if (e.dataTransfer.files.length > 0) {
        setFile(e.dataTransfer.files[0]);
      }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.selectedExtraFile) {
        showToast("Please select an extra .xlsx file first.", "error");
        return;
      }

      const formData = new FormData();
      formData.append("file", state.selectedExtraFile);

      const btn = document.getElementById("btn-upload-extra-excel");
      btn.disabled = true;
      btn.textContent = "Merging...";
      try {
        const res = await apiRequest(`${API_BASE}/upload/excel-extra`, {
          method: "POST",
          body: formData,
        });

        const detectedEl = document.getElementById("extra-sum-month");
        if (detectedEl) {
          const monthsText =
            res.detected_months && res.detected_months.length > 0
              ? res.detected_months.join(", ")
              : res.billing_month || "-";
          detectedEl.textContent = monthsText;
        }
        document.getElementById("extra-sum-shops").textContent =
          res.shops_updated ?? 0;
        document.getElementById("extra-sum-bills").textContent =
          res.sales_bills_updated ?? 0;

        const detailsEl = document.getElementById("extra-updated-list");
        const mappings = res.detected_mappings || [];
        const details = res.updated_details || [];
        const listItems = [];
        if (mappings.length > 0) {
          listItems.push(
            `<li><strong>Detected Columns:</strong> ${escapeHtml(
              mappings.join(", ")
            )}</li>`
          );
        }
        details.forEach((d) => {
          listItems.push(`<li>${escapeHtml(d)}</li>`);
        });
        detailsEl.innerHTML =
          listItems.length > 0
            ? listItems.join("")
            : `<li>No new missing fields or sales changes detected.</li>`;

        const unmatchedBox = document.getElementById("extra-unmatched-box");
        const unmatchedList = document.getElementById("extra-unmatched-list");
        const unmatched = res.unmatched_shops || [];
        if (unmatched.length > 0) {
          unmatchedList.innerHTML = unmatched
            .map((u) => `<li>${escapeHtml(u)}</li>`)
            .join("");
          unmatchedBox.classList.remove("hidden");
        } else {
          unmatchedBox.classList.add("hidden");
        }

        document
          .getElementById("extra-upload-summary-box")
          .classList.remove("hidden");
        showToast("Extra shop / sales data merged successfully.");
        await loadAllData(true);
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Upload & Merge Extra Data";
      }
    });
  }

  // --- Shops Master (Inline + Modal Editing) ---
  function populateShopDropdowns() {
    const ebSelect = document.getElementById("eb-shop-select");
    const billSelect = document.getElementById("bill-shop-filter");
    const prevEb = state.selectedEbShopId || ebSelect.value;
    const prevBill = billSelect.value;

    const optionsHtml = state.shops
      .map(
        (s) =>
          `<option value="${escapeHtml(s.id)}">${escapeHtml(
            s.shop_name
          )} (${escapeHtml((s.shop_numbers || []).join(", ") || "-")})</option>`
      )
      .join("");

    ebSelect.innerHTML =
      state.shops.length > 0
        ? optionsHtml
        : `<option value="">No shops available</option>`;
    billSelect.innerHTML = `<option value="">All Shops</option>${optionsHtml}`;

    if (prevEb && state.shops.some((s) => s.id === prevEb)) {
      ebSelect.value = prevEb;
      state.selectedEbShopId = prevEb;
    } else if (state.shops.length > 0) {
      ebSelect.value = state.shops[0].id;
      state.selectedEbShopId = state.shops[0].id;
    } else {
      state.selectedEbShopId = "";
    }

    if (prevBill && state.shops.some((s) => s.id === prevBill)) {
      billSelect.value = prevBill;
    }
  }

  // --- Shops Master (Card Grid + Multi-Select + View/Edit Modal) ---
  function syncShopSelectionUI() {
    const visibleIds = new Set(state.shops.map((s) => s.id));
    // Prune stale IDs no longer in the visible shop list
    Array.from(state.selectedShopIds).forEach((id) => {
      if (!visibleIds.has(id)) {
        state.selectedShopIds.delete(id);
      }
    });

    const totalVisible = state.shops.length;
    const selectedCount = state.selectedShopIds.size;

    const selectAllEl = document.getElementById("select-all-shops");
    const selectAllLabel = document.getElementById("select-all-label");
    const deleteBtn = document.getElementById("btn-delete-selected-shops");

    if (selectAllEl) {
      selectAllEl.disabled = totalVisible === 0;
      selectAllEl.checked = totalVisible > 0 && selectedCount === totalVisible;
      selectAllEl.indeterminate =
        selectedCount > 0 && selectedCount < totalVisible;
    }
    if (selectAllLabel) {
      selectAllLabel.textContent = `Select All (${selectedCount} / ${totalVisible} selected)`;
    }
    if (deleteBtn) {
      deleteBtn.textContent = `Delete Selected (${selectedCount})`;
      deleteBtn.disabled = selectedCount === 0;
    }
  }

  let newDataExpiryTimer = null;

  function isShopRecentlyUpdated(shop) {
    if (!shop || !shop.last_updated_at) return false;
    const fields = shop.last_updated_fields || [];
    if (fields.length === 0) return false;
    const ageMs = Date.now() - new Date(shop.last_updated_at).getTime();
    return ageMs >= 0 && ageMs <= 60000;
  }

  function renderShopsCards() {
    const countPill = document.getElementById("sidebar-shops-count");
    if (countPill) {
      countPill.textContent = String(state.shops.length);
    }
    const grid = document.getElementById("shops-card-grid");
    if (newDataExpiryTimer) {
      clearTimeout(newDataExpiryTimer);
      newDataExpiryTimer = null;
    }
    if (state.shops.length === 0) {
      state.selectedShopIds.clear();
      syncShopSelectionUI();
      grid.innerHTML = `<p class="muted">No shops found. Upload an Excel file or click "+ Add Shop".</p>`;
      return;
    }

    let minRemainingMs = Infinity;
    grid.innerHTML = state.shops
      .map((shop) => {
        const contactDisplay =
          shop.contact_number && shop.contact_number.trim()
            ? shop.contact_number.trim()
            : "Not provided";
        const isSelected = state.selectedShopIds.has(shop.id);
        const hasNewData = isShopRecentlyUpdated(shop);
        if (hasNewData) {
          const remaining =
            60000 - (Date.now() - new Date(shop.last_updated_at).getTime());
          if (remaining > 0 && remaining < minRemainingMs) {
            minRemainingMs = remaining;
          }
        }
        return `
        <article class="shop-card${
          isSelected ? " shop-card-selected" : ""
        }" data-shop-id="${escapeHtml(shop.id)}">
          <div>
            <div class="shop-card-header-row">
              <h3 class="shop-card-title">${escapeHtml(shop.shop_name)}${
                hasNewData ? `<span class="new-data-badge">NEW DATA</span>` : ""
              }</h3>
              <input
                type="checkbox"
                class="shop-select-checkbox"
                aria-label="Select ${escapeHtml(shop.shop_name)}"
                ${isSelected ? "checked" : ""}
              />
            </div>
            <p class="shop-card-contact">Contact: ${escapeHtml(
              contactDisplay
            )}</p>
          </div>
          <div class="shop-card-actions">
            <button type="button" class="btn btn-primary btn-sm btn-view-shop">View Details</button>
          </div>
        </article>`;
      })
      .join("");

    if (minRemainingMs < Infinity) {
      newDataExpiryTimer = setTimeout(() => {
        renderShopsCards();
      }, minRemainingMs + 250);
    }

    syncShopSelectionUI();

    grid.querySelectorAll(".shop-select-checkbox").forEach((checkbox) => {
      checkbox.addEventListener("click", (e) => {
        e.stopPropagation();
      });
      checkbox.addEventListener("change", (e) => {
        const card = checkbox.closest(".shop-card");
        const shopId = card.dataset.shopId;
        if (checkbox.checked) {
          state.selectedShopIds.add(shopId);
          card.classList.add("shop-card-selected");
        } else {
          state.selectedShopIds.delete(shopId);
          card.classList.remove("shop-card-selected");
        }
        syncShopSelectionUI();
      });
    });

    grid.querySelectorAll(".btn-view-shop").forEach((btn) => {
      btn.addEventListener("click", () => {
        const shopId = btn.closest(".shop-card").dataset.shopId;
        const shop = state.shops.find((s) => s.id === shopId);
        if (shop) openShopViewModal(shop);
      });
    });
  }

  function openShopViewModal(shop) {
    state.activeShopModalId = shop.id;
    document.getElementById("shop-modal-title").textContent = shop.shop_name;
    document.getElementById("shop-view-container").classList.remove("hidden");
    document.getElementById("shop-form").classList.add("hidden");

    const maintText =
      shop.default_maintenance !== null && shop.default_maintenance !== undefined
        ? formatCurrency(shop.default_maintenance)
        : "Missing (Alert Active)";

    const recentFields = new Set(
      isShopRecentlyUpdated(shop) ? shop.last_updated_fields || [] : []
    );

    const details = [
      ["Shop Name", shop.shop_name, false, "shop_name"],
      ["Shop Numbers", (shop.shop_numbers || []).join(", ") || shop.shop_numbers_raw || "-", false, "shop_numbers"],
      ["Owner Name", shop.owner_name || "-", false, "owner_name"],
      ["ID Proof", shop.owner_id_proof || "-", false, "owner_id_proof"],
      ["Address", shop.address || "-", true, "address"],
      ["Contact Number", shop.contact_number || "Not provided", false, "contact_number"],
      ["Email ID", shop.email_id || "-", false, "email_id"],
      ["GST Number", shop.gst_number || "-", false, "gst_number"],
      ["Shop Size", shop.shop_size || "-", false, "shop_size"],
      ["Menu Highlights", shop.menu_highlights || "-", true, "menu_highlights"],
      ["Agreement Date", shop.agreement_date || "-", false, "agreement_date"],
      ["11-Month Expiry Date", shop.agreement_expiry_date || "-", false, "agreement_expiry_date"],
      ["Agreement Status", shop.agreement_status || "-", false, "agreement_status"],
      ["Advance Amount", formatCurrency(shop.advance_amount ?? 0), false, "advance_amount"],
      ["Fixed RS Fee", formatCurrency(shop.fixed_rs_licensing_fee ?? 0), false, "fixed_rs_licensing_fee"],
      ["Revenue Share %", `${Number(shop.revenue_share_percent || 0).toFixed(2)}%`, false, "revenue_share_percent"],
      ["Default GST Fee", formatCurrency(shop.default_gst_licensing_fee ?? 0), false, "default_gst_licensing_fee"],
      ["Default Maintenance", maintText, false, "default_maintenance"],
    ];

    const customEntries = Object.entries(shop.custom_fields || {});
    customEntries.forEach(([k, v]) => {
      details.push([k, String(v), false, k]);
    });

    document.getElementById("shop-view-grid").innerHTML = details
      .map(([label, val, full, fieldKey]) => {
        const isNew = recentFields.has(fieldKey);
        return `
        <div class="shop-detail-item${full ? " span-2" : ""}${
          isNew ? " shop-detail-item-new" : ""
        }">
          <span>${escapeHtml(label)}${
            isNew ? `<span class="new-data-badge">NEW DATA</span>` : ""
          }</span>
          <strong>${escapeHtml(val)}</strong>
        </div>`;
      })
      .join("");

    openModal("shop-modal");
  }

  function openShopEditForm(shop = null) {
    state.activeShopModalId = shop ? shop.id : null;
    document.getElementById("shop-modal-title").textContent = shop
      ? `Edit ${shop.shop_name}`
      : "Add Shop";
    document.getElementById("shop-view-container").classList.add("hidden");
    document.getElementById("shop-form").classList.remove("hidden");

    document.getElementById("shop-form-id").value = shop ? shop.id : "";
    document.getElementById("shop-sno").value = shop?.sno ?? "";
    document.getElementById("shop-name").value = shop?.shop_name ?? "";
    document.getElementById("shop-numbers-raw").value =
      shop?.shop_numbers_raw ?? "";
    document.getElementById("shop-agreement-date").value =
      shop?.agreement_date ?? "";
    document.getElementById("shop-owner-name").value = shop?.owner_name ?? "";
    document.getElementById("shop-owner-id-proof").value =
      shop?.owner_id_proof ?? "";
    document.getElementById("shop-address").value = shop?.address ?? "";
    document.getElementById("shop-contact").value = shop?.contact_number ?? "";
    document.getElementById("shop-email").value = shop?.email_id ?? "";
    document.getElementById("shop-gst-number").value = shop?.gst_number ?? "";
    document.getElementById("shop-size").value = shop?.shop_size ?? "";
    document.getElementById("shop-menu-highlights").value =
      shop?.menu_highlights ?? "";
    document.getElementById("shop-advance").value = shop?.advance_amount ?? 0;
    document.getElementById("shop-fixed-rs").value =
      shop?.fixed_rs_licensing_fee ?? 0;
    document.getElementById("shop-rev-share").value =
      shop?.revenue_share_percent ?? 0;
    document.getElementById("shop-default-gst").value =
      shop?.default_gst_licensing_fee ?? 0;
    document.getElementById("shop-default-maint").value =
      shop?.default_maintenance ?? "";
    openModal("shop-modal");
  }

  let pendingDeleteCallback = null;

  function openDeleteConfirmModal(targetLabel, onConfirm) {
    const msgEl = document.getElementById("delete-confirm-message");
    msgEl.textContent = `Are you sure you want to delete ${targetLabel}? This will permanently remove the shop along with all its EB readings and Monthly Billing records.`;
    pendingDeleteCallback = onConfirm;
    const confirmBtn = document.getElementById("btn-confirm-delete-action");
    confirmBtn.disabled = false;
    confirmBtn.textContent = "Yes, Delete";
    openModal("delete-confirm-modal");
  }

  function initShopForm() {
    document
      .getElementById("btn-confirm-delete-action")
      .addEventListener("click", async () => {
        if (!pendingDeleteCallback) return;
        const confirmBtn = document.getElementById("btn-confirm-delete-action");
        confirmBtn.disabled = true;
        confirmBtn.textContent = "Deleting...";
        try {
          await pendingDeleteCallback();
          pendingDeleteCallback = null;
          closeModal("delete-confirm-modal");
        } catch (err) {
          showToast(err.message || "Failed to delete shop(s).", "error");
        } finally {
          confirmBtn.disabled = false;
          confirmBtn.textContent = "Yes, Delete";
        }
      });

    document
      .getElementById("btn-add-shop")
      .addEventListener("click", () => openShopEditForm(null));
    document
      .getElementById("shop-status-filter")
      .addEventListener("change", () => loadShops());

    const selectAllEl = document.getElementById("select-all-shops");
    selectAllEl.addEventListener("change", () => {
      if (selectAllEl.checked) {
        state.shops.forEach((s) => state.selectedShopIds.add(s.id));
      } else {
        state.selectedShopIds.clear();
      }
      renderShopsCards();
    });

    document
      .getElementById("btn-delete-selected-shops")
      .addEventListener("click", () => {
        const ids = Array.from(state.selectedShopIds);
        if (ids.length === 0) return;

        openDeleteConfirmModal(`${ids.length} selected shop(s)`, async () => {
          const btn = document.getElementById("btn-delete-selected-shops");
          btn.disabled = true;
          try {
            const result = await apiRequest(`${API_BASE}/shops/bulk-delete`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ shop_ids: ids }),
            });
            state.selectedShopIds.clear();
            if (ids.includes(state.selectedBillingShopId)) {
              showBillingGridView();
            }
            if (ids.includes(state.selectedEbShopId)) {
              state.selectedEbShopId = "";
            }
            showToast(
              `Deleted ${result.deleted_count ?? result.deleted_shops} shop(s), ${result.deleted_eb ?? result.deleted_eb_records} EB record(s), and ${result.deleted_bills} bill(s).`
            );
            await loadAllData(false);
          } finally {
            syncShopSelectionUI();
          }
        });
      });

    document
      .getElementById("btn-modal-edit-shop")
      .addEventListener("click", () => {
        const shop = state.shops.find((s) => s.id === state.activeShopModalId);
        if (shop) openShopEditForm(shop);
      });

    document
      .getElementById("btn-cancel-shop-edit")
      .addEventListener("click", () => {
        const shop = state.shops.find((s) => s.id === state.activeShopModalId);
        if (shop) {
          openShopViewModal(shop);
        } else {
          closeModal("shop-modal");
        }
      });

    document
      .getElementById("btn-modal-delete-shop")
      .addEventListener("click", () => {
        const shopId = state.activeShopModalId;
        if (!shopId) return;
        const shop = state.shops.find((s) => s.id === shopId);
        const shopLabel = shop ? `"${shop.shop_name}"` : "this shop";

        openDeleteConfirmModal(shopLabel, async () => {
          await apiRequest(`${API_BASE}/shops/${encodeURIComponent(shopId)}`, {
            method: "DELETE",
          });
          state.selectedShopIds.delete(shopId);
          if (state.selectedBillingShopId === shopId) {
            showBillingGridView();
          }
          if (state.selectedEbShopId === shopId) {
            state.selectedEbShopId = "";
          }
          closeModal("shop-modal");
          showToast("Shop and linked EB/billing records deleted.");
          await loadAllData(false);
        });
      });

    document
      .getElementById("shop-form")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        const shopId = document.getElementById("shop-form-id").value;
        const snoVal = document.getElementById("shop-sno").value;
        const maintVal = document.getElementById("shop-default-maint").value;
        const payload = {
          sno: snoVal ? parseInt(snoVal, 10) : null,
          shop_name: document.getElementById("shop-name").value.trim(),
          shop_numbers_raw: document
            .getElementById("shop-numbers-raw")
            .value.trim(),
          agreement_date:
            document.getElementById("shop-agreement-date").value || null,
          owner_name:
            document.getElementById("shop-owner-name").value.trim() || null,
          owner_id_proof:
            document.getElementById("shop-owner-id-proof").value.trim() || null,
          address: document.getElementById("shop-address").value.trim() || null,
          contact_number:
            document.getElementById("shop-contact").value.trim() || null,
          email_id: document.getElementById("shop-email").value.trim() || null,
          gst_number:
            document.getElementById("shop-gst-number").value.trim() || null,
          shop_size:
            document.getElementById("shop-size").value.trim() || null,
          menu_highlights:
            document.getElementById("shop-menu-highlights").value.trim() || null,
          advance_amount: parseFloat(
            document.getElementById("shop-advance").value || "0"
          ),
          fixed_rs_licensing_fee: parseFloat(
            document.getElementById("shop-fixed-rs").value || "0"
          ),
          revenue_share_percent: parseFloat(
            document.getElementById("shop-rev-share").value || "0"
          ),
          default_gst_licensing_fee: parseFloat(
            document.getElementById("shop-default-gst").value || "0"
          ),
          default_maintenance: maintVal !== "" ? parseFloat(maintVal) : null,
        };

        try {
          let savedShop;
          if (shopId) {
            savedShop = await apiRequest(
              `${API_BASE}/shops/${encodeURIComponent(shopId)}`,
              {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
              }
            );
            showToast("Shop updated.");
          } else {
            savedShop = await apiRequest(`${API_BASE}/shops`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            showToast("Shop created.");
          }
          await loadAllData(false);
          const refreshed =
            state.shops.find((s) => s.id === savedShop.id) || savedShop;
          openShopViewModal(refreshed);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
  }

  // --- EB & Dynamic Sub-Meters ---
  function renderAllEbSummaryTable() {
    const tbody = document.getElementById("eb-all-tbody");
    if (!state.allEbRecords || state.allEbRecords.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No shops registered yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.allEbRecords
      .map((rec) => {
        const meters = rec.meters || [];
        const prevSum = meters.reduce(
          (acc, m) => acc + Number(m.previous_reading || 0),
          0
        );
        const currSum = meters.reduce(
          (acc, m) => acc + Number(m.current_reading || 0),
          0
        );
        const isActive = rec.eb_active !== false;
        const isSaved = Boolean(rec.id);
        let statePill = `<span class="status-pill status-neutral">Carry-Forward / 0 Default</span>`;
        if (!isActive) {
          statePill = `<span class="status-pill status-vacated">Pre-Agreement</span>`;
        } else if (isSaved) {
          statePill = `<span class="status-pill status-active">Saved</span>`;
        }

        const startBadge = rec.agreement_start_month
          ? `<span class="shop-badge">EB Active from: ${escapeHtml(
              rec.agreement_start_month
            )}</span>`
          : `<span class="muted">Not set</span>`;

        return `
        <tr data-shop-id="${escapeHtml(rec.shop_id)}">
          <td><strong>${escapeHtml(rec.shop_name)}</strong></td>
          <td>${startBadge}</td>
          <td>${meters.length}</td>
          <td class="num">${prevSum.toFixed(2)}</td>
          <td class="num">${currSum.toFixed(2)}</td>
          <td class="num">${Number(rec.total_units || 0).toFixed(2)}</td>
          <td class="num"><strong>${formatCurrency(
            rec.total_eb_charges
          )}</strong></td>
          <td>${statePill}</td>
          <td>
            <button type="button" class="btn btn-secondary btn-sm btn-inspect-eb">Edit Meters</button>
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll(".btn-inspect-eb").forEach((btn) => {
      btn.addEventListener("click", () => {
        const shopId = btn.closest("tr").dataset.shopId;
        state.selectedEbShopId = shopId;
        document.getElementById("eb-shop-select").value = shopId;
        loadEbReadings();
      });
    });
  }

  function updateLiveEbTotalsFromDom() {
    const tbody = document.getElementById("eb-tbody");
    let totalUnits = 0;
    let totalCharges = 0;

    tbody.querySelectorAll("tr[data-meter-id]").forEach((row) => {
      const prev = parseFloat(row.querySelector(".eb-prev-input").value || "0");
      const curr = parseFloat(row.querySelector(".eb-curr-input").value || "0");
      const rate = parseFloat(
        row.querySelector(".eb-rate-input").value || "14.5"
      );
      const units = Math.max(0, curr - prev);
      const amount = Math.round(units * rate * 100) / 100;

      row.querySelector(".eb-units-cell").textContent = units.toFixed(2);
      row.querySelector(".eb-amount-cell").innerHTML = `<strong>${formatCurrency(
        amount
      )}</strong>`;

      totalUnits += units;
      totalCharges += amount;
    });

    document.getElementById("eb-total-units").textContent =
      totalUnits.toFixed(2);
    document.getElementById("eb-total-charges").textContent =
      formatCurrency(totalCharges);
  }

  function renderEbTable() {
    const tbody = document.getElementById("eb-tbody");
    const rec = state.ebRecord;
    const preBanner = document.getElementById("eb-pre-agreement-banner");
    const preText = document.getElementById("eb-pre-agreement-text");
    const startBadgeEl = document.getElementById("eb-agreement-start-badge");
    const mainBtn = document.getElementById("btn-upsert-main-eb");
    const subBtn = document.getElementById("btn-add-submeter");

    const startMonth = rec?.agreement_start_month || null;
    startBadgeEl.textContent = startMonth
      ? `EB Active from: ${startMonth}`
      : "Not set";

    if (rec && rec.eb_active === false) {
      document.getElementById("eb-total-units").textContent = "0.00";
      document.getElementById("eb-total-charges").textContent = "₹0.00";
      preText.textContent = `EB billing for ${rec.shop_name} starts from ${
        rec.agreement_start_month || "-"
      }. No EB charges apply for ${rec.billing_month}.`;
      preBanner.classList.remove("hidden");
      mainBtn.disabled = true;
      subBtn.disabled = true;
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">Pre-agreement month (${escapeHtml(
        rec.billing_month
      )}). EB billing starts from ${escapeHtml(
        rec.agreement_start_month || "-"
      )}.</td></tr>`;
      return;
    }

    preBanner.classList.add("hidden");
    mainBtn.disabled = false;
    subBtn.disabled = false;

    if (!rec || !rec.meters || rec.meters.length === 0) {
      document.getElementById("eb-total-units").textContent = "0.00";
      document.getElementById("eb-total-charges").textContent = "₹0.00";
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">Select a shop to view or enter EB readings.</td></tr>`;
      return;
    }

    document.getElementById("eb-total-units").textContent = Number(
      rec.total_units || 0
    ).toFixed(2);
    document.getElementById("eb-total-charges").textContent = formatCurrency(
      rec.total_eb_charges
    );

    tbody.innerHTML = rec.meters
      .map(
        (m) => `
      <tr data-meter-id="${escapeHtml(m.meter_id)}">
        <td><strong>${escapeHtml(m.meter_name)}</strong></td>
        <td><span class="status-pill ${
          m.meter_type === "main" ? "status-active" : "status-neutral"
        }">${escapeHtml(m.meter_type)}</span></td>
        <td class="num"><input type="number" step="0.01" min="0" class="inline-input eb-prev-input" value="${
          m.previous_reading ?? 0
        }" /></td>
        <td class="num"><input type="number" step="0.01" min="0" class="inline-input eb-curr-input" value="${
          m.current_reading ?? 0
        }" /></td>
        <td class="num eb-units-cell">${Number(m.units || 0).toFixed(2)}</td>
        <td class="num"><input type="number" step="0.01" min="0.01" class="inline-input eb-rate-input" value="${
          m.unit_rate ?? 14.5
        }" /></td>
        <td class="num eb-amount-cell"><strong>${formatCurrency(
          m.amount
        )}</strong></td>
        <td>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-primary btn-sm btn-save-meter">Save</button>
            ${
              rec.id
                ? `<button type="button" class="btn btn-danger btn-sm btn-del-meter">Delete</button>`
                : ""
            }
          </div>
        </td>
      </tr>`
      )
      .join("");

    tbody.querySelectorAll(".eb-prev-input, .eb-curr-input, .eb-rate-input").forEach((inp) => {
      inp.addEventListener("input", updateLiveEbTotalsFromDom);
    });

    tbody.querySelectorAll(".btn-save-meter").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const row = btn.closest("tr");
        const meterId = row.dataset.meterId;
        const payload = {
          billing_month: state.billingMonth,
          previous_reading: parseFloat(
            row.querySelector(".eb-prev-input").value || "0"
          ),
          current_reading: parseFloat(
            row.querySelector(".eb-curr-input").value || "0"
          ),
          unit_rate: parseFloat(
            row.querySelector(".eb-rate-input").value || "14.5"
          ),
        };
        try {
          state.ebRecord = await apiRequest(
            `${API_BASE}/eb/${encodeURIComponent(
              state.selectedEbShopId
            )}/sub-meters/${encodeURIComponent(meterId)}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            }
          );
          showToast("Meter saved and monthly bill synced.");
          renderEbTable();
          await Promise.all([loadAllEbSummary(), loadBills()]);
          renderOverview();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    tbody.querySelectorAll(".btn-del-meter").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const meterId = btn.closest("tr").dataset.meterId;
        if (!confirm("Remove this meter reading?")) return;
        try {
          state.ebRecord = await apiRequest(
            `${API_BASE}/eb/${encodeURIComponent(
              state.selectedEbShopId
            )}/sub-meters/${encodeURIComponent(
              meterId
            )}?billing_month=${encodeURIComponent(state.billingMonth)}`,
            { method: "DELETE" }
          );
          showToast("Meter removed and totals synced.");
          renderEbTable();
          await Promise.all([loadAllEbSummary(), loadBills()]);
          renderOverview();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function initEbControls() {
    document
      .getElementById("eb-shop-select")
      .addEventListener("change", (e) => {
        state.selectedEbShopId = e.target.value;
        loadEbReadings();
      });

    document
      .getElementById("btn-add-submeter")
      .addEventListener("click", () => {
        if (!state.selectedEbShopId) {
          showToast("Select a shop first.", "error");
          return;
        }
        document.getElementById("submeter-form").reset();
        document.getElementById("submeter-prev").value = "0";
        document.getElementById("submeter-curr").value = "0";
        document.getElementById("submeter-rate").value = "14.5";
        openModal("submeter-modal");
      });

    document
      .getElementById("submeter-form")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        const prevVal = document.getElementById("submeter-prev").value.trim();
        const payload = {
          billing_month: state.billingMonth,
          meter_name: document.getElementById("submeter-name").value.trim(),
          previous_reading: prevVal !== "" ? parseFloat(prevVal) : null,
          current_reading: parseFloat(
            document.getElementById("submeter-curr").value || "0"
          ),
          unit_rate: parseFloat(
            document.getElementById("submeter-rate").value || "14.5"
          ),
        };
        try {
          state.ebRecord = await apiRequest(
            `${API_BASE}/eb/${encodeURIComponent(
              state.selectedEbShopId
            )}/sub-meters`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            }
          );
          closeModal("submeter-modal");
          showToast("Sub-meter added and bill synced.");
          renderEbTable();
          await Promise.all([loadAllEbSummary(), loadBills()]);
          renderOverview();
        } catch (err) {
          showToast(err.message, "error");
        }
      });

    document
      .getElementById("btn-upsert-main-eb")
      .addEventListener("click", () => {
        if (!state.selectedEbShopId) {
          showToast("Select a shop first.", "error");
          return;
        }
        const firstMain = state.ebRecord?.meters?.[0];
        document.getElementById("main-eb-name").value =
          firstMain?.meter_name || "Main Meter Reading - 1";
        document.getElementById("main-eb-prev").value =
          firstMain?.previous_reading ?? "";
        document.getElementById("main-eb-curr").value =
          firstMain?.current_reading ?? 0;
        document.getElementById("main-eb-rate").value =
          firstMain?.unit_rate ?? 14.5;
        openModal("main-eb-modal");
      });

    document
      .getElementById("main-eb-form")
      .addEventListener("submit", async (e) => {
        e.preventDefault();
        const rate = parseFloat(
          document.getElementById("main-eb-rate").value || "14.5"
        );
        const prevRaw = document.getElementById("main-eb-prev").value.trim();
        const payload = {
          billing_month: state.billingMonth,
          unit_rate: rate,
          meters: [
            {
              meter_name: document.getElementById("main-eb-name").value.trim(),
              meter_type: "main",
              previous_reading: prevRaw !== "" ? parseFloat(prevRaw) : null,
              current_reading: parseFloat(
                document.getElementById("main-eb-curr").value || "0"
              ),
              unit_rate: rate,
            },
          ],
        };
        try {
          state.ebRecord = await apiRequest(
            `${API_BASE}/eb/${encodeURIComponent(
              state.selectedEbShopId
            )}/readings`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            }
          );
          closeModal("main-eb-modal");
          showToast("Main meter reading saved and bill synced.");
          renderEbTable();
          await Promise.all([loadAllEbSummary(), loadBills()]);
          renderOverview();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
  }

  // --- Chart Helpers ---
  let chartDefaultsInitialized = false;

  function ensureChartJsDefaults() {
    if (chartDefaultsInitialized || typeof Chart === "undefined") return;
    if (typeof ChartDataLabels !== "undefined") {
      Chart.register(ChartDataLabels);
    }
    Chart.defaults.devicePixelRatio = Math.max(window.devicePixelRatio || 1, 2);
    Chart.defaults.font.family =
      'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    Chart.defaults.font.size = 12;
    Chart.defaults.font.weight = "600";
    Chart.defaults.color = "#1e293b";
    chartDefaultsInitialized = true;
  }

  function getRetinaDpr() {
    return Math.max(window.devicePixelRatio || 1, 2);
  }

  function formatRupeeLabel(val) {
    const num = Number(val || 0);
    return (
      "₹" +
      num.toLocaleString("en-IN", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      })
    );
  }

  function formatMonthShort(ym) {
    if (!ym || typeof ym !== "string") return String(ym || "");
    const match = ym.match(/^(\d{4})-(\d{2})$/);
    if (!match) return ym;
    const year = match[1];
    const monthIdx = parseInt(match[2], 10) - 1;
    const names = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    return monthIdx >= 0 && monthIdx < 12 ? `${names[monthIdx]} ${year}` : ym;
  }

  const doughnutCenterTextPlugin = {
    id: "doughnutCenterText",
    afterDraw(chart) {
      const cfg = chart.options?.plugins?.doughnutCenterText;
      if (!cfg || chart.config.type !== "doughnut") return;
      const meta = chart.getDatasetMeta(0);
      if (!meta || !meta.data || meta.data.length === 0) return;
      const { x, y } = meta.data[0];
      const ctx = chart.ctx;
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#64748b";
      ctx.font =
        '600 11px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(cfg.title || "Monthly Total", x, y - 10);
      ctx.fillStyle = "#0f172a";
      ctx.font =
        '700 15px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(cfg.value || "₹0", x, y + 10);
      ctx.restore();
    },
  };

  function buildDoughnutLegendOptions() {
    return {
      position: "bottom",
      labels: {
        padding: 16,
        boxWidth: 14,
        usePointStyle: true,
        color: "#1e293b",
        font: { size: 12, weight: "600" },
        generateLabels(chart) {
          const base =
            Chart.defaults.plugins.legend.labels.generateLabels(chart);
          const dataArr = chart.data?.datasets?.[0]?.data || [];
          return base.map((item) => {
            const val = Number(dataArr[item.index] || 0);
            return {
              ...item,
              text: `${item.text}: ${formatRupeeLabel(val)}`,
            };
          });
        },
      },
    };
  }

  function buildDoughnutDatalabelsOptions() {
    return {
      color: "#ffffff",
      font: { weight: "700", size: 12 },
      display(ctx) {
        const val = Number(ctx.dataset.data[ctx.dataIndex] || 0);
        const total = (ctx.dataset.data || []).reduce(
          (acc, n) => acc + Number(n || 0),
          0
        );
        return val > 0 && total > 0 && (val / total) * 100 >= 3;
      },
      formatter(value, ctx) {
        const total = (ctx.dataset.data || []).reduce(
          (acc, n) => acc + Number(n || 0),
          0
        );
        if (total <= 0) return "";
        return `${Math.round((Number(value) / total) * 100)}%`;
      },
    };
  }

  function buildBarOptions(showLegend = true) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      devicePixelRatio: getRetinaDpr(),
      layout: {
        padding: { top: 20, right: 8, left: 4, bottom: 0 },
      },
      plugins: {
        legend: {
          display: showLegend,
          position: "bottom",
          labels: {
            padding: 16,
            boxWidth: 14,
            usePointStyle: true,
            color: "#1e293b",
            font: { size: 12, weight: "600" },
          },
        },
        tooltip: { callbacks: buildCurrencyTooltipCallback(false) },
        datalabels: {
          anchor: "end",
          align: "top",
          offset: 4,
          color: "#1e293b",
          font: { weight: "700", size: 11 },
          display(ctx) {
            return Number(ctx.dataset.data[ctx.dataIndex] || 0) > 0;
          },
          formatter(value) {
            return formatRupeeLabel(value);
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: "#1e293b",
            font: { size: 12, weight: "600" },
          },
        },
        y: {
          beginAtZero: true,
          grace: "15%",
          grid: { color: "rgba(148, 163, 184, 0.2)" },
          ticks: {
            color: "#475569",
            font: { size: 11, weight: "600" },
            callback(val) {
              return "₹" + Number(val).toLocaleString("en-IN");
            },
          },
        },
      },
    };
  }

  function destroyChart(key) {
    if (state.charts[key]) {
      state.charts[key].destroy();
      state.charts[key] = null;
    }
  }

  function destroyOverviewCharts() {
    destroyChart("overviewPie");
    destroyChart("overviewBar");
  }

  function destroyShopDashboardCharts() {
    destroyChart("shopBillPie");
    destroyChart("shopTrendBar");
  }

  function buildCurrencyTooltipCallback(includePct = false) {
    return {
      label(ctx) {
        const val = Number(ctx.parsed?.y ?? ctx.parsed ?? 0);
        const label = ctx.dataset?.label || ctx.label || "";
        if (!includePct) {
          return `${label}: ${formatCurrency(val)}`;
        }
        const total = (ctx.dataset?.data || []).reduce(
          (acc, n) => acc + Number(n || 0),
          0
        );
        const pct = total > 0 ? ((val / total) * 100).toFixed(1) : "0.0";
        return `${ctx.label}: ${formatCurrency(val)} (${pct}%)`;
      },
    };
  }

  // --- Monthly Billing & Ledger (View 1: Card Grid -> View 2: Full-Page Shop Dashboard) ---
  function round2(num) {
    return Math.round((Number(num || 0) + Number.EPSILON) * 100) / 100;
  }

  function syncMailSelectionUI() {
    const visibleShopIds = new Set(state.bills.map((b) => b.shop_id));
    Array.from(state.selectedMailShopIds).forEach((id) => {
      if (!visibleShopIds.has(id)) {
        state.selectedMailShopIds.delete(id);
      }
    });

    const totalVisible = state.bills.length;
    const selectedCount = state.selectedMailShopIds.size;

    const selectAllEl = document.getElementById("select-all-mail-shops");
    const selectAllLabel = document.getElementById("select-all-mail-label");
    const sendBtn = document.getElementById("btn-send-selected-mails");

    if (selectAllEl) {
      selectAllEl.disabled = totalVisible === 0;
      selectAllEl.checked = totalVisible > 0 && selectedCount === totalVisible;
      selectAllEl.indeterminate =
        selectedCount > 0 && selectedCount < totalVisible;
    }
    if (selectAllLabel) {
      selectAllLabel.textContent = `Select All (${selectedCount} / ${totalVisible})`;
    }
    if (sendBtn) {
      sendBtn.textContent = `Send Selected Mails (${selectedCount})`;
      sendBtn.disabled = selectedCount === 0;
    }
  }

  function renderBillingCardsGrid() {
    const grid = document.getElementById("billing-cards-grid");
    if (!grid) return;

    if (state.bills.length === 0) {
      state.selectedMailShopIds.clear();
      syncMailSelectionUI();
      grid.innerHTML = `<p class="muted">No bills for ${escapeHtml(
        state.billingMonth
      )}. Click "Generate Bills for Month" or upload an Excel file.</p>`;
      return;
    }

    const shopById = new Map(state.shops.map((s) => [s.id, s]));

    grid.innerHTML = state.bills
      .map((bill) => {
        const balance = Number(bill.total_balance || 0);
        const isPaid = balance <= 0;
        const isMailSelected =
          state.mailMode && state.selectedMailShopIds.has(bill.shop_id);
        const cardClass = [
          "billing-card",
          isPaid ? "billing-card-paid" : "",
          isMailSelected ? "billing-card-selected" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const statusPill = isPaid
          ? `<span class="status-pill status-active">Paid</span>`
          : `<span class="status-pill status-pending">Pending</span>`;
        const maintDot = bill.maintenance_missing_alert
          ? `<span class="maint-alert-dot" title="${escapeHtml(
              bill.alert_message || "Missing maintenance"
            )}">!</span>`
          : "";
        const badges = (bill.shop_numbers || [])
          .map((n) => `<span class="shop-badge">${escapeHtml(n)}</span>`)
          .join("");

        const shopObj = shopById.get(bill.shop_id);
        const emailText = (shopObj?.email_id || "").trim();
        const emailBadgeHtml = state.mailMode
          ? `<div class="billing-card-email">${
              emailText
                ? `Email: <strong>${escapeHtml(emailText)}</strong>`
                : `<span class="email-missing-badge">No email</span>`
            }</div>`
          : "";

        const mailCheckboxHtml = state.mailMode
          ? `<input type="checkbox" class="shop-select-checkbox bill-mail-checkbox" aria-label="Select ${escapeHtml(
              bill.shop_name
            )} for email" ${isMailSelected ? "checked" : ""} />`
          : "";

        return `
        <article class="${cardClass}" data-shop-id="${escapeHtml(bill.shop_id)}">
          <div>
            <div class="billing-card-top">
              <div>
                <h3 class="shop-card-title">${escapeHtml(bill.shop_name)}${maintDot}</h3>
                <div class="badge-list">${badges || `<span class="muted">-</span>`}</div>
              </div>
              <div style="display:flex; align-items:center; gap:8px;">
                ${statusPill}
                ${mailCheckboxHtml}
              </div>
            </div>
            ${emailBadgeHtml}
          </div>

          <div class="billing-card-metrics">
            <div>
              <span>Monthly Total</span>
              <strong>${formatCurrency(bill.monthly_total)}</strong>
            </div>
            <div>
              <span>Pending Balance</span>
              <strong>${formatCurrency(balance)}</strong>
            </div>
          </div>

          <div class="billing-card-actions">
            <div class="card-undo-redo-group">
              <button type="button" class="btn btn-secondary btn-sm btn-card-undo" data-bill-id="${escapeHtml(
                bill.id
              )}" ${bill.can_undo ? "" : "disabled"}>&#x21B6; Undo</button>
              <button type="button" class="btn btn-secondary btn-sm btn-card-redo" data-bill-id="${escapeHtml(
                bill.id
              )}" ${bill.can_redo ? "" : "disabled"}>&#x21B7; Redo</button>
            </div>
            <button type="button" class="btn btn-primary btn-sm btn-open-shop-dashboard">
              View Billing Dashboard
            </button>
          </div>
        </article>`;
      })
      .join("");

    syncMailSelectionUI();

    grid.querySelectorAll(".bill-mail-checkbox").forEach((checkbox) => {
      checkbox.addEventListener("click", (e) => {
        e.stopPropagation();
      });
      checkbox.addEventListener("change", () => {
        const card = checkbox.closest(".billing-card");
        const shopId = card.dataset.shopId;
        if (checkbox.checked) {
          state.selectedMailShopIds.add(shopId);
          card.classList.add("billing-card-selected");
        } else {
          state.selectedMailShopIds.delete(shopId);
          card.classList.remove("billing-card-selected");
        }
        syncMailSelectionUI();
      });
    });

    grid.querySelectorAll(".btn-card-undo").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        performBillUndoRedo(btn.dataset.billId, "undo");
      });
    });

    grid.querySelectorAll(".btn-card-redo").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        performBillUndoRedo(btn.dataset.billId, "redo");
      });
    });

    grid.querySelectorAll(".billing-card").forEach((card) => {
      card.addEventListener("click", () => {
        const shopId = card.dataset.shopId;
        if (shopId) openShopBillingDashboard(shopId);
      });
    });
  }

  async function performBillUndoRedo(billId, action) {
    if (!billId) return;
    try {
      const updated = await apiRequest(
        `${API_BASE}/bills/${encodeURIComponent(billId)}/${action}`,
        { method: "POST" }
      );
      await loadBills();
      renderOverview();
      if (state.selectedBillingShopId === updated.shop_id) {
        await openShopBillingDashboard(updated.shop_id);
      }
      showToast(
        action === "undo"
          ? "Reverted to previous bill state"
          : "Redid bill change"
      );
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function showBillingGridView() {
    state.selectedBillingShopId = null;
    state.activeShopBill = null;
    destroyShopDashboardCharts();
    document.getElementById("shop-billing-dashboard").classList.add("hidden");
    document.getElementById("billing-grid-view").classList.remove("hidden");
  }

  function renderShopDashboardCharts(bill, historyBills) {
    if (typeof Chart === "undefined") return;
    ensureChartJsDefaults();
    destroyShopDashboardCharts();

    // Left Chart: Doughnut Breakdown of Active Month Bill
    if (bill) {
      const pieCtx = document
        .getElementById("shop-bill-pie-canvas")
        .getContext("2d");
      const pieValues = [
        Number(bill.rs_licensing_fee || 0),
        Number(bill.gst_18_percent || 0),
        Number(bill.maintenance || 0),
        Number(bill.eb_charges || 0),
      ];
      state.charts.shopBillPie = new Chart(pieCtx, {
        type: "doughnut",
        plugins: [doughnutCenterTextPlugin],
        data: {
          labels: ["RS / Lic. Fee", "GST (18%)", "Maintenance", "EB Charges"],
          datasets: [
            {
              data: pieValues,
              backgroundColor: ["#dc2626", "#f59e0b", "#1e293b", "#10b981"],
              borderWidth: 2,
              borderColor: "#ffffff",
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          devicePixelRatio: getRetinaDpr(),
          cutout: "60%",
          plugins: {
            legend: buildDoughnutLegendOptions(),
            tooltip: { callbacks: buildCurrencyTooltipCallback(true) },
            datalabels: buildDoughnutDatalabelsOptions(),
            doughnutCenterText: {
              title: "Monthly Total",
              value: formatRupeeLabel(bill.monthly_total || 0),
            },
          },
        },
      });
    }

    // Right Chart: Multi-Month Performance Trend
    if (historyBills && historyBills.length > 0) {
      const trendCtx = document
        .getElementById("shop-trend-bar-canvas")
        .getContext("2d");
      const hasAnySales = historyBills.some(
        (b) => Number(b.monthly_sales || 0) > 0
      );
      const trendDatasets = [];
      if (hasAnySales) {
        trendDatasets.push({
          label: "Monthly Sales",
          data: historyBills.map((b) => Number(b.monthly_sales || 0)),
          backgroundColor: "rgba(100, 116, 139, 0.8)",
          borderRadius: 6,
          maxBarThickness: 48,
        });
      }
      trendDatasets.push(
        {
          label: "RS / Lic. Fee",
          data: historyBills.map((b) => Number(b.rs_licensing_fee || 0)),
          backgroundColor: "rgba(220, 38, 38, 0.88)",
          borderRadius: 6,
          maxBarThickness: 48,
        },
        {
          label: "Total Billed",
          data: historyBills.map((b) => Number(b.monthly_total || 0)),
          backgroundColor: "rgba(245, 158, 11, 0.88)",
          borderRadius: 6,
          maxBarThickness: 48,
        }
      );

      state.charts.shopTrendBar = new Chart(trendCtx, {
        type: "bar",
        data: {
          labels: historyBills.map((b) => formatMonthShort(b.billing_month)),
          datasets: trendDatasets,
        },
        options: buildBarOptions(true),
      });
    }
  }

  function updateShopDashboardEditorAndValidate(showToastOnError = false) {
    const bill = state.activeShopBill;
    if (!bill) return true;

    const fixedRs = Number(bill.fixed_rs_licensing_fee || 0);
    const revPct = Number(bill.revenue_share_percent || 0);
    const origSales = Number(bill.monthly_sales || 0);

    const salesInput = document.getElementById("sdb-f-sales");
    const rsInput = document.getElementById("sdb-f-rs");
    const gstInput = document.getElementById("sdb-f-gst");
    const maintInput = document.getElementById("sdb-f-maint");
    const ebInput = document.getElementById("sdb-f-eb");
    const prevOutInput = document.getElementById("sdb-f-prev-out");
    const ebPaidInput = document.getElementById("sdb-f-eb-paid");
    const accPaidInput = document.getElementById("sdb-f-acc-paid");
    const gstPaidInput = document.getElementById("sdb-f-gst-paid");

    const sales = parseFloat(salesInput.value || "0");
    const revShareAmount = round2(sales * (revPct / 100));
    let rsFee = parseFloat(rsInput.value || "0");

    if (sales !== origSales && !rsInput.dataset.manualEdit) {
      rsFee = sales > 0 && revShareAmount > fixedRs ? revShareAmount : fixedRs;
      rsInput.value = rsFee;
    }

    const basisBadge = document.getElementById("sdb-rs-basis-badge");
    if (sales > 0 && revShareAmount > fixedRs && !rsInput.dataset.manualEdit) {
      basisBadge.textContent = "Revenue Share";
      basisBadge.className = "status-pill status-active";
    } else if (rsInput.dataset.manualEdit === "1") {
      basisBadge.textContent = "Manual Override";
      basisBadge.className = "status-pill status-pending";
    } else {
      basisBadge.textContent = "Fixed RS";
      basisBadge.className = "status-pill status-neutral";
    }

    const gstFee = parseFloat(gstInput.value || "0");
    const gst18 = round2(gstFee * 0.18);
    const cashAmount = round2(rsFee - gstFee);
    const maint = maintInput.value !== "" ? parseFloat(maintInput.value) : 0;
    const ebCharges = parseFloat(ebInput.value || "0");
    const prevOut = parseFloat(prevOutInput.value || "0");
    const ebPaid = parseFloat(ebPaidInput.value || "0");
    const accPaid = parseFloat(accPaidInput.value || "0");
    const gstPaid = parseFloat(gstPaidInput.value || "0");

    const monthlyTotal = round2(gst18 + rsFee + cashAmount + maint + ebCharges);
    const totalPaid = round2(ebPaid + accPaid + gstPaid);
    const totalBalance = round2(monthlyTotal + prevOut - totalPaid);

    document.getElementById("sdb-f-rev-amt").textContent =
      formatCurrency(revShareAmount);
    document.getElementById("sdb-f-gst18").textContent = formatCurrency(gst18);
    document.getElementById("sdb-f-cash").textContent =
      formatCurrency(cashAmount);
    document.getElementById("sdb-f-monthly-total").textContent =
      formatCurrency(monthlyTotal);
    document.getElementById("sdb-f-balance").textContent =
      formatCurrency(totalBalance);

    // Update top KPI cards live
    document.getElementById("sdb-kpi-sales").textContent = formatCurrency(sales);
    document.getElementById("sdb-kpi-billed").textContent =
      formatCurrency(monthlyTotal);
    document.getElementById("sdb-kpi-paid").textContent =
      formatCurrency(totalPaid);
    document.getElementById("sdb-kpi-balance").textContent =
      formatCurrency(totalBalance);

    // Update collection progress bar
    const totalDuePool = Math.max(0, monthlyTotal + prevOut);
    const pct =
      totalDuePool > 0
        ? Math.min(100, Math.max(0, (totalPaid / totalDuePool) * 100))
        : 0;
    document.getElementById("sdb-progress-paid").textContent =
      formatCurrency(totalPaid);
    document.getElementById("sdb-progress-rem").textContent = formatCurrency(
      Math.max(0, totalBalance)
    );
    document.getElementById("sdb-progress-fill").style.width = `${pct.toFixed(
      1
    )}%`;

    // Dynamic min/max bounds
    ebPaidInput.min = "0";
    ebPaidInput.max = String(Math.max(0, ebCharges));
    accPaidInput.min = "0";
    accPaidInput.max = String(Math.max(0, monthlyTotal));
    gstPaidInput.min = "0";
    gstPaidInput.max = String(Math.max(0, gstFee));

    const errors = [];
    ebPaidInput.classList.remove("inline-input-error");
    accPaidInput.classList.remove("inline-input-error");
    gstPaidInput.classList.remove("inline-input-error");

    if (Number.isNaN(ebPaid) || ebPaid < 0 || ebPaid > ebCharges) {
      ebPaidInput.classList.add("inline-input-error");
      errors.push(
        `EB Paid Online (${formatCurrency(
          ebPaid
        )}) cannot exceed EB Charges (${formatCurrency(ebCharges)}).`
      );
    }
    if (Number.isNaN(accPaid) || accPaid < 0 || accPaid > monthlyTotal) {
      accPaidInput.classList.add("inline-input-error");
      errors.push(
        `Paid Acc & Cash (${formatCurrency(
          accPaid
        )}) cannot exceed Monthly Total (${formatCurrency(monthlyTotal)}).`
      );
    }
    if (Number.isNaN(gstPaid) || gstPaid < 0 || gstPaid > gstFee) {
      gstPaidInput.classList.add("inline-input-error");
      errors.push(
        `Paid GST (${formatCurrency(
          gstPaid
        )}) cannot exceed GST (18%) (${formatCurrency(gstFee)}).`
      );
    }

    const saveBtn = document.getElementById("btn-sdb-save-bill");
    const banner = document.getElementById("billing-validation-banner");
    const bannerText = document.getElementById("billing-validation-text");

    if (errors.length > 0) {
      saveBtn.disabled = true;
      bannerText.textContent = errors[0];
      banner.classList.remove("hidden");
      if (showToastOnError) showToast(errors[0], "error");
      return false;
    }

    saveBtn.disabled = false;
    banner.classList.add("hidden");
    return true;
  }

  function renderShopHistoryTable(historyBills) {
    const tbody = document.getElementById("shop-history-tbody");
    if (!historyBills || historyBills.length === 0) {
      tbody.innerHTML = `<tr><td colspan="11" class="empty-cell">No billing history found for this shop.</td></tr>`;
      return;
    }

    tbody.innerHTML = historyBills
      .map((b) => {
        const totalPaid =
          Number(b.eb_paid_online || 0) +
          Number(b.paid_acc_and_cash || 0) +
          Number(b.paid_gst || 0);
        const isCurrent = b.billing_month === state.billingMonth;
        return `
        <tr class="${isCurrent ? "row-active-month" : ""}">
          <td><strong>${escapeHtml(b.billing_month)}</strong></td>
          <td class="num">${formatCurrency(b.monthly_sales)}</td>
          <td class="num">${formatCurrency(b.rs_licensing_fee)}</td>
          <td class="num">${formatCurrency(b.gst_18_percent)}</td>
          <td class="num">${formatCurrency(b.maintenance ?? 0)}</td>
          <td class="num">${formatCurrency(b.eb_charges)}</td>
          <td class="num col-total">${formatCurrency(b.monthly_total)}</td>
          <td class="num">${formatCurrency(b.previous_outstandings)}</td>
          <td class="num">${formatCurrency(totalPaid)}</td>
          <td class="num col-balance">${formatCurrency(b.total_balance)}</td>
          <td>
            <button type="button" class="btn btn-secondary btn-sm btn-open-hist-month" data-month="${escapeHtml(
              b.billing_month
            )}">
              ${isCurrent ? "Active" : "Open Month"}
            </button>
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll(".btn-open-hist-month").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = btn.dataset.month;
        if (m && m !== state.billingMonth) {
          setBillingMonth(m);
        }
      });
    });
  }

  async function openShopBillingDashboard(shopId) {
    state.selectedBillingShopId = shopId;
    document.getElementById("billing-grid-view").classList.add("hidden");
    document.getElementById("shop-billing-dashboard").classList.remove("hidden");

    const shop = state.shops.find((s) => s.id === shopId);
    const historyBills = await apiRequest(
      `${API_BASE}/bills?shop_id=${encodeURIComponent(shopId)}`
    );
    state.selectedShopHistoryBills = historyBills;

    const activeBill =
      historyBills.find((b) => b.billing_month === state.billingMonth) || null;
    state.activeShopBill = activeBill;

    document.getElementById("sdb-shop-title").textContent =
      shop?.shop_name || activeBill?.shop_name || "Shop Billing Dashboard";
    const shopNums =
      (shop?.shop_numbers || activeBill?.shop_numbers || []).join(", ") || "-";
    document.getElementById("sdb-shop-numbers").textContent = shopNums;

    const noBillCard = document.getElementById("sdb-no-bill-card");
    const editorGrid = document.getElementById("sdb-editor-grid");
    const saveBtn = document.getElementById("btn-sdb-save-bill");
    const undoBtn = document.getElementById("btn-sdb-undo");
    const redoBtn = document.getElementById("btn-sdb-redo");
    const stepBadge = document.getElementById("sdb-history-step");
    const genSingleBtn = document.getElementById("btn-sdb-generate-single");
    document.getElementById("billing-validation-banner").classList.add("hidden");

    if (!activeBill) {
      noBillCard.classList.remove("hidden");
      editorGrid.classList.add("hidden");
      saveBtn.classList.add("hidden");
      undoBtn.classList.add("hidden");
      redoBtn.classList.add("hidden");
      stepBadge.classList.add("hidden");
      genSingleBtn.classList.remove("hidden");

      document.getElementById("sdb-kpi-sales").textContent = "₹0.00";
      document.getElementById("sdb-kpi-billed").textContent = "₹0.00";
      document.getElementById("sdb-kpi-paid").textContent = "₹0.00";
      document.getElementById("sdb-kpi-balance").textContent = "₹0.00";
      document.getElementById("sdb-progress-paid").textContent = "₹0.00";
      document.getElementById("sdb-progress-rem").textContent = "₹0.00";
      document.getElementById("sdb-progress-fill").style.width = "0%";
    } else {
      noBillCard.classList.add("hidden");
      editorGrid.classList.remove("hidden");
      saveBtn.classList.remove("hidden");
      undoBtn.classList.remove("hidden");
      redoBtn.classList.remove("hidden");
      stepBadge.classList.remove("hidden");
      genSingleBtn.classList.add("hidden");

      undoBtn.disabled = !activeBill.can_undo;
      redoBtn.disabled = !activeBill.can_redo;
      stepBadge.textContent = `Step ${activeBill.current_step || 1} of ${
        activeBill.total_steps || 1
      }`;

      const rsInput = document.getElementById("sdb-f-rs");
      delete rsInput.dataset.manualEdit;

      document.getElementById("sdb-rev-pct-label").textContent = `${Number(
        activeBill.revenue_share_percent || 0
      ).toFixed(1)}%`;
      document.getElementById("sdb-f-sales").value =
        activeBill.monthly_sales ?? 0;
      rsInput.value = activeBill.rs_licensing_fee ?? 0;
      document.getElementById("sdb-f-gst").value =
        activeBill.gst_licensing_fee ?? 0;

      const maintInput = document.getElementById("sdb-f-maint");
      maintInput.value = activeBill.maintenance ?? 0;
      maintInput.classList.toggle(
        "inline-input-missing",
        Boolean(activeBill.maintenance_missing_alert)
      );

      document.getElementById("sdb-f-eb").value = activeBill.eb_charges ?? 0;
      document.getElementById("sdb-f-prev-out").value =
        activeBill.previous_outstandings ?? 0;
      document.getElementById("sdb-f-eb-paid").value =
        activeBill.eb_paid_online ?? 0;
      document.getElementById("sdb-f-acc-paid").value =
        activeBill.paid_acc_and_cash ?? 0;
      document.getElementById("sdb-f-gst-paid").value =
        activeBill.paid_gst ?? 0;

      updateShopDashboardEditorAndValidate(false);
    }

    renderShopDashboardCharts(activeBill, historyBills);
    renderShopHistoryTable(historyBills);
  }

  function initBillingControls() {
    document
      .getElementById("bill-shop-filter")
      .addEventListener("change", () => loadBills());

    document
      .getElementById("btn-back-to-billing-grid")
      .addEventListener("click", () => showBillingGridView());

    document
      .getElementById("btn-toggle-send-mail")
      .addEventListener("click", () => {
        state.mailMode = !state.mailMode;
        document
          .getElementById("send-mail-toolbar")
          .classList.toggle("hidden", !state.mailMode);
        if (!state.mailMode) {
          state.selectedMailShopIds.clear();
        }
        renderBillingCardsGrid();
      });

    document
      .getElementById("btn-cancel-send-mail")
      .addEventListener("click", () => {
        state.mailMode = false;
        state.selectedMailShopIds.clear();
        document.getElementById("send-mail-toolbar").classList.add("hidden");
        renderBillingCardsGrid();
      });

    const selectAllMailEl = document.getElementById("select-all-mail-shops");
    selectAllMailEl.addEventListener("change", () => {
      if (selectAllMailEl.checked) {
        state.bills.forEach((b) => state.selectedMailShopIds.add(b.shop_id));
      } else {
        state.selectedMailShopIds.clear();
      }
      renderBillingCardsGrid();
    });

    document
      .getElementById("btn-send-selected-mails")
      .addEventListener("click", () => {
        const ids = Array.from(state.selectedMailShopIds);
        if (ids.length === 0) return;

        const selectedTemplate =
          document.getElementById("mailTemplateSelect")?.value || "invoice";
        const formatLabel =
          selectedTemplate === "invoice"
            ? "Invoice (Tax Invoice PDF)"
            : "GST (Monthly Statement Table)";

        const shopById = new Map(state.shops.map((s) => [s.id, s]));
        document.getElementById(
          "send-mail-confirm-message"
        ).textContent = `Are you sure you want to send [${formatLabel}] to the selected ${ids.length} shop(s)?`;

        const missingShops = [];
        const listHtml = ids
          .map((sid) => {
            const shop = shopById.get(sid);
            const name = shop ? shop.shop_name : sid;
            const email = (shop?.email_id || "").trim();
            if (!email) missingShops.push(name);
            return `<li><strong>${escapeHtml(name)}</strong> &rarr; ${
              email
                ? escapeHtml(email)
                : `<span class="email-missing-badge">No email</span>`
            }</li>`;
          })
          .join("");
        document.getElementById("send-mail-recipient-list").innerHTML = listHtml;

        const warnEl = document.getElementById("send-mail-missing-warning");
        if (missingShops.length > 0) {
          warnEl.textContent = `Warning: ${missingShops.join(
            ", "
          )} has no email_id saved and will be skipped.`;
          warnEl.classList.remove("hidden");
        } else {
          warnEl.classList.add("hidden");
        }

        openModal("send-mail-confirm-modal");
      });

    document
      .getElementById("btn-confirm-send-mail-action")
      .addEventListener("click", async () => {
        const ids = Array.from(state.selectedMailShopIds);
        if (ids.length === 0) return;
        const btn = document.getElementById("btn-confirm-send-mail-action");
        btn.disabled = true;
        btn.textContent = "Sending...";
        try {
          const selectedTemplate =
            document.getElementById("mailTemplateSelect")?.value || "gst";
          const res = await apiRequest(`${API_BASE}/bills/send-emails`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              billing_month: state.billingMonth,
              shop_ids: ids,
              template_type: selectedTemplate,
            }),
          });
          closeModal("send-mail-confirm-modal");

          const banner = document.getElementById("send-mail-result-banner");
          const parts = [
            `<strong>Email Delivery Summary (${escapeHtml(
              state.billingMonth
            )}):</strong> Sent: <strong>${res.sent_count}</strong>`,
          ];
          if (res.skipped_shops && res.skipped_shops.length > 0) {
            parts.push(
              `Skipped (${res.skipped_shops.length}): ${escapeHtml(
                res.skipped_shops.join("; ")
              )}`
            );
          }
          if (res.failed_shops && res.failed_shops.length > 0) {
            parts.push(
              `Failed (${res.failed_shops.length}): ${escapeHtml(
                res.failed_shops.join("; ")
              )}`
            );
          }
          banner.innerHTML = parts.join(" &nbsp;|&nbsp; ");
          banner.classList.remove("hidden");

          showToast(
            `Sent ${res.sent_count} email(s).${
              res.skipped_shops?.length
                ? ` Skipped ${res.skipped_shops.length}.`
                : ""
            }`
          );
          state.mailMode = false;
          state.selectedMailShopIds.clear();
          document.getElementById("send-mail-toolbar").classList.add("hidden");
          renderBillingCardsGrid();
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          btn.disabled = false;
          btn.textContent = "Confirm & Send";
        }
      });

    document
      .getElementById("btn-generate-bills")
      .addEventListener("click", async () => {
        const shopId = document.getElementById("bill-shop-filter").value || null;
        try {
          const res = await apiRequest(`${API_BASE}/bills/generate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              billing_month: state.billingMonth,
              shop_id: shopId,
            }),
          });
          showToast(
            `Generated ${res.bills_generated} bill(s) for ${res.billing_month}.`
          );
          await loadBills();
          renderOverview();
          if (res.alerts && res.alerts.length > 0) {
            maybeOpenMaintenanceModal();
          }
        } catch (err) {
          showToast(err.message, "error");
        }
      });

    document
      .getElementById("btn-sdb-generate-single")
      .addEventListener("click", async () => {
        if (!state.selectedBillingShopId) return;
        try {
          const res = await apiRequest(`${API_BASE}/bills/generate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              billing_month: state.billingMonth,
              shop_id: state.selectedBillingShopId,
            }),
          });
          showToast(`Generated bill for ${res.billing_month}.`);
          await loadBills();
          renderOverview();
          await openShopBillingDashboard(state.selectedBillingShopId);
          if (res.alerts && res.alerts.length > 0) {
            maybeOpenMaintenanceModal();
          }
        } catch (err) {
          showToast(err.message, "error");
        }
      });

    document
      .getElementById("btn-sdb-undo")
      .addEventListener("click", () => {
        if (state.activeShopBill) {
          performBillUndoRedo(state.activeShopBill.id, "undo");
        }
      });

    document
      .getElementById("btn-sdb-redo")
      .addEventListener("click", () => {
        if (state.activeShopBill) {
          performBillUndoRedo(state.activeShopBill.id, "redo");
        }
      });

    const sdbRsInput = document.getElementById("sdb-f-rs");
    sdbRsInput.addEventListener("input", () => {
      sdbRsInput.dataset.manualEdit = "1";
    });
    document.querySelectorAll("#sdb-editor-grid input").forEach((inp) => {
      inp.addEventListener("input", () =>
        updateShopDashboardEditorAndValidate(false)
      );
    });

    document
      .getElementById("btn-sdb-save-bill")
      .addEventListener("click", async () => {
        const bill = state.activeShopBill;
        if (!bill) return;
        if (!updateShopDashboardEditorAndValidate(true)) return;

        const maintRaw = document.getElementById("sdb-f-maint").value;
        const payload = {
          monthly_sales: parseFloat(
            document.getElementById("sdb-f-sales").value || "0"
          ),
          gst_licensing_fee: parseFloat(
            document.getElementById("sdb-f-gst").value || "0"
          ),
          maintenance: maintRaw !== "" ? parseFloat(maintRaw) : 0,
          eb_charges: parseFloat(
            document.getElementById("sdb-f-eb").value || "0"
          ),
          previous_outstandings: parseFloat(
            document.getElementById("sdb-f-prev-out").value || "0"
          ),
          eb_paid_online: parseFloat(
            document.getElementById("sdb-f-eb-paid").value || "0"
          ),
          paid_acc_and_cash: parseFloat(
            document.getElementById("sdb-f-acc-paid").value || "0"
          ),
          paid_gst: parseFloat(
            document.getElementById("sdb-f-gst-paid").value || "0"
          ),
        };
        if (document.getElementById("sdb-f-rs").dataset.manualEdit === "1") {
          payload.rs_licensing_fee = parseFloat(
            document.getElementById("sdb-f-rs").value || "0"
          );
        }

        try {
          const updated = await apiRequest(
            `${API_BASE}/bills/${encodeURIComponent(bill.id)}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            }
          );
          await loadBills();
          renderOverview();
          await openShopBillingDashboard(updated.shop_id);
          showToast(`Saved bill and refreshed charts for ${updated.shop_name}.`);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
  }

  // --- Overview Reports (Monthly / Yearly / Date Range + Chart.js) ---
  const STRICT_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
  const STRICT_YEAR_RE = /^\d{4}$/;

  function toggleReportInputs() {
    const mode = document.getElementById("report-mode-select").value;
    document
      .getElementById("report-month-wrap")
      .classList.toggle("hidden", mode !== "monthly");
    document
      .getElementById("report-year-wrap")
      .classList.toggle("hidden", mode !== "yearly");
    document
      .getElementById("report-start-wrap")
      .classList.toggle("hidden", mode !== "range");
    document
      .getElementById("report-end-wrap")
      .classList.toggle("hidden", mode !== "range");
  }

  function showReportError(msg) {
    destroyOverviewCharts();
    document.getElementById("report-charts-grid").classList.add("hidden");
    const banner = document.getElementById("report-error-banner");
    document.getElementById("report-error-text").textContent = msg;
    banner.classList.remove("hidden");
  }

  function clearReportError() {
    document.getElementById("report-error-banner").classList.add("hidden");
  }

  function renderOverviewReportCharts(report) {
    if (typeof Chart === "undefined") return;
    ensureChartJsDefaults();
    destroyOverviewCharts();

    // Chart 1: Revenue Component Breakdown Doughnut
    const pieCtx = document
      .getElementById("overview-pie-canvas")
      .getContext("2d");
    state.charts.overviewPie = new Chart(pieCtx, {
      type: "doughnut",
      plugins: [doughnutCenterTextPlugin],
      data: {
        labels: ["RS / Licensing Fee", "GST (18%)", "Maintenance", "EB Charges"],
        datasets: [
          {
            data: [
              Number(report.total_rs_fee || 0),
              Number(report.total_gst || 0),
              Number(report.total_maintenance || 0),
              Number(report.total_eb_charges || 0),
            ],
            backgroundColor: ["#dc2626", "#f59e0b", "#1e293b", "#10b981"],
            borderWidth: 2,
            borderColor: "#ffffff",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        devicePixelRatio: getRetinaDpr(),
        cutout: "60%",
        plugins: {
          legend: buildDoughnutLegendOptions(),
          tooltip: { callbacks: buildCurrencyTooltipCallback(true) },
          datalabels: buildDoughnutDatalabelsOptions(),
          doughnutCenterText: {
            title: "Total Billed",
            value: formatRupeeLabel(report.total_billed || 0),
          },
        },
      },
    });

    // Chart 2: Bar Chart (Shop-wise for Monthly, Month-wise for Yearly / Range)
    let labels = [];
    let billedSeries = [];
    let paidSeries = [];
    let balanceSeries = [];

    if (report.mode === "monthly") {
      document.getElementById("overview-bar-title").textContent =
        "Shop-Wise Collection Status";
      labels = report.rows.map((r) => r.shop_name);
      billedSeries = report.rows.map((r) => Number(r.monthly_total || 0));
      paidSeries = report.rows.map((r) => Number(r.total_paid || 0));
      balanceSeries = report.rows.map((r) => Number(r.total_balance || 0));
    } else {
      document.getElementById("overview-bar-title").textContent =
        "Month-Wise Collection Trend";
      const byMonth = new Map();
      report.rows.forEach((r) => {
        const cur = byMonth.get(r.billing_month) || {
          billed: 0,
          paid: 0,
          balance: 0,
        };
        cur.billed += Number(r.monthly_total || 0);
        cur.paid += Number(r.total_paid || 0);
        cur.balance += Number(r.total_balance || 0);
        byMonth.set(r.billing_month, cur);
      });
      const sortedMonths = Array.from(byMonth.keys()).sort();
      labels = sortedMonths.map((m) => formatMonthShort(m));
      billedSeries = sortedMonths.map((m) => round2(byMonth.get(m).billed));
      paidSeries = sortedMonths.map((m) => round2(byMonth.get(m).paid));
      balanceSeries = sortedMonths.map((m) => round2(byMonth.get(m).balance));
    }

    const barCtx = document
      .getElementById("overview-bar-canvas")
      .getContext("2d");
    state.charts.overviewBar = new Chart(barCtx, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Total Billed",
            data: billedSeries,
            backgroundColor: "rgba(220, 38, 38, 0.88)",
            borderRadius: 6,
            maxBarThickness: 48,
          },
          {
            label: "Total Paid",
            data: paidSeries,
            backgroundColor: "rgba(245, 158, 11, 0.88)",
            borderRadius: 6,
            maxBarThickness: 48,
          },
          {
            label: "Pending Balance",
            data: balanceSeries,
            backgroundColor: "rgba(220, 38, 38, 0.8)",
            borderRadius: 6,
            maxBarThickness: 48,
          },
        ],
      },
      options: buildBarOptions(true),
    });
  }

  function renderReportResults(report) {
    document
      .getElementById("report-results-container")
      .classList.remove("hidden");
    document.getElementById("rep-period").textContent =
      report.period_label || "-";
    document.getElementById("rep-sales").textContent = formatCurrency(
      report.total_sales
    );
    document.getElementById("rep-rs").textContent = formatCurrency(
      report.total_rs_fee
    );
    document.getElementById("rep-gst").textContent = formatCurrency(
      report.total_gst
    );
    document.getElementById("rep-maint").textContent = formatCurrency(
      report.total_maintenance
    );
    document.getElementById("rep-eb").textContent = formatCurrency(
      report.total_eb_charges
    );
    document.getElementById("rep-billed").textContent = formatCurrency(
      report.total_billed
    );
    document.getElementById("rep-paid").textContent = formatCurrency(
      report.total_paid
    );
    document.getElementById("rep-balance").textContent = formatCurrency(
      report.total_pending_balance
    );

    const emptyCard = document.getElementById("report-empty-card");
    const chartsGrid = document.getElementById("report-charts-grid");
    const tableWrap = document.getElementById("report-table-wrap");
    const tbody = document.getElementById("report-tbody");

    if (!report.has_data || !report.rows || report.rows.length === 0) {
      destroyOverviewCharts();
      chartsGrid.classList.add("hidden");
      emptyCard.classList.remove("hidden");
      tableWrap.classList.add("hidden");
      tbody.innerHTML = "";
      return;
    }

    emptyCard.classList.add("hidden");
    chartsGrid.classList.remove("hidden");
    tableWrap.classList.remove("hidden");
    renderOverviewReportCharts(report);

    tbody.innerHTML = report.rows
      .map(
        (r) => `
      <tr>
        <td>${escapeHtml(r.billing_month)}</td>
        <td><strong>${escapeHtml(r.shop_name)}</strong></td>
        <td>${escapeHtml((r.shop_numbers || []).join(", ") || "-")}</td>
        <td class="num">${formatCurrency(r.monthly_sales)}</td>
        <td class="num">${formatCurrency(r.rs_licensing_fee)}</td>
        <td class="num">${formatCurrency(r.gst_18_percent)}</td>
        <td class="num">${formatCurrency(r.maintenance ?? 0)}</td>
        <td class="num">${Number(r.eb_units || 0).toFixed(2)}</td>
        <td class="num">${formatCurrency(r.eb_charges)}</td>
        <td class="num col-total">${formatCurrency(r.monthly_total)}</td>
        <td class="num">${formatCurrency(r.total_paid)}</td>
        <td class="num col-balance">${formatCurrency(r.total_balance)}</td>
      </tr>`
      )
      .join("");
  }

  async function runOverviewReport() {
    clearReportError();
    const mode = document.getElementById("report-mode-select").value;
    const params = new URLSearchParams({ mode });

    if (mode === "monthly") {
      const m = document.getElementById("report-month-input").value.trim();
      if (!STRICT_MONTH_RE.test(m)) {
        showReportError(
          "Invalid month format. Expected YYYY-MM (e.g., 2026-01)."
        );
        return;
      }
      params.set("month", m);
    } else if (mode === "yearly") {
      const y = document.getElementById("report-year-input").value.trim();
      const yNum = Number(y);
      if (!STRICT_YEAR_RE.test(y) || yNum < 2000 || yNum > 2100) {
        showReportError(
          "Invalid year format. Expected 4-digit year (e.g., 2026)."
        );
        return;
      }
      params.set("year", y);
    } else if (mode === "range") {
      const startM = document.getElementById("report-start-month").value.trim();
      const endM = document.getElementById("report-end-month").value.trim();
      if (!STRICT_MONTH_RE.test(startM) || !STRICT_MONTH_RE.test(endM)) {
        showReportError(
          "Invalid month format. Expected YYYY-MM (e.g., 2026-01)."
        );
        return;
      }
      if (startM > endM) {
        showReportError("Start month cannot be later than end month.");
        return;
      }
      params.set("start_month", startM);
      params.set("end_month", endM);
    }

    try {
      const report = await apiRequest(
        `${API_BASE}/bills/report?${params.toString()}`
      );
      renderReportResults(report);
    } catch (err) {
      showReportError(err.message);
    }
  }

  function initReportControls() {
    document.getElementById("report-month-input").value = state.billingMonth;
    document.getElementById("report-year-input").value =
      state.billingMonth.slice(0, 4);
    document.getElementById("report-start-month").value =
      `${state.billingMonth.slice(0, 4)}-01`;
    document.getElementById("report-end-month").value = state.billingMonth;

    document
      .getElementById("report-mode-select")
      .addEventListener("change", toggleReportInputs);
    document
      .getElementById("report-filter-form")
      .addEventListener("submit", (e) => {
        e.preventDefault();
        runOverviewReport();
      });
    toggleReportInputs();
  }

  // --- Global Init ---
  function initModals() {
    document.querySelectorAll("[data-close-modal]").forEach((el) => {
      el.addEventListener("click", () => closeModal(el.dataset.closeModal));
    });
    document
      .getElementById("btn-open-maintenance-modal")
      .addEventListener("click", () => maybeOpenMaintenanceModal());
  }

  function initMonthControls() {
    const monthInput = document.getElementById("global-billing-month");
    monthInput.value = state.billingMonth;
    monthInput.addEventListener("change", () => {
      setBillingMonth(monthInput.value || getCurrentYearMonth());
    });
    document.getElementById("btn-prev-month").addEventListener("click", () => {
      setBillingMonth(shiftYearMonth(state.billingMonth, -1));
    });
    document.getElementById("btn-next-month").addEventListener("click", () => {
      setBillingMonth(shiftYearMonth(state.billingMonth, 1));
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    initThemeToggle();
    initMonthControls();
    initTabs();
    initModals();
    initExcelUpload();
    initExtraExcelUpload();
    initReportControls();
    initShopForm();
    initEbControls();
    initBillingControls();

    await checkDbHealth();
    try {
      await loadAllData(false);
    } catch (err) {
      showToast(`Could not load initial data: ${err.message}`, "error");
    }
  });
})();
