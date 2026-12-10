(function () {
    "use strict";

    async function api(path, options) {
        const res = await fetch(path, options);
        if (res.status === 401) {
            window.location.href = "/login?next=/admin";
            throw new Error("Not authenticated");
        }
        if (res.status === 403) {
            document.body.innerHTML = "<p style='padding:32px;font-family:sans-serif;'>Admin access required. <a href='/'>Back to dashboard</a></p>";
            throw new Error("Not authorized");
        }
        return res;
    }

    function fmtDate(iso) {
        if (!iso) return "-";
        try {
            return new Date(iso).toLocaleString();
        } catch (e) {
            return iso;
        }
    }

    async function loadMe() {
        const res = await api("/api/me");
        const me = await res.json();
        document.getElementById("accountWhoami").textContent = `${me.username} (${me.role})`;
        return me;
    }

    // Every menu page, {key, label}, as the server lists them.
    let pageList = [];

    /** The Page Access cell: the pages this account may open. An admin
     *  always has every page; a staff account every page but Admin unless an
     *  admin has narrowed it. */
    function pagesCellHtml(u) {
        const mine = u.available_pages || [];
        const staffPages = pageList.filter((p) => p.key !== "admin");
        let text;
        if (u.role === "admin") text = `<span class="pages-all">All pages</span>`;
        else if (staffPages.every((p) => mine.includes(p.key))) text = `<span class="pages-all">All pages</span>`;
        else if (!mine.length) text = `<span class="pages-none">No pages</span>`;
        else text = pageList.filter((p) => mine.includes(p.key))
            .map((p) => `<span class="page-chip">${escapeHtml(p.label)}</span>`).join("");
        const edit = u.role === "admin"
            ? `<span class="pages-note" title="Admins can always open every page">admin</span>`
            : `<button class="btn btn-secondary name-edit" data-action="pages" data-id="${u.id}"
                    data-pages="${escapeHtml(mine.join(","))}" title="Choose the pages this user can open">Edit</button>`;
        return `<td class="pages-col"><div class="pages-cell"><div class="pages-list">${text}</div>${edit}</div></td>`;
    }

    async function loadUsers() {
        const res = await api("/api/admin/users");
        const body = await res.json();
        const all = Array.isArray(body) ? body : (body.users || []);
        pageList = (body && body.pages) || pageList;
        // Deactivated accounts are hidden unless asked for. They are never
        // deleted: their login and audit history still names them, and an
        // admin may want to reactivate one.
        const showInactive = document.getElementById("showInactive").checked;
        const users = showInactive ? all : all.filter((u) => u.is_active);
        const hidden = all.length - users.length;
        document.getElementById("userCountBadge").textContent =
            `${users.length} user${users.length === 1 ? "" : "s"}`
            + (hidden ? ` · ${hidden} deactivated hidden` : "");
        const tbody = document.getElementById("usersBody");
        tbody.innerHTML = "";
        users.forEach((u) => {
            const tr = document.createElement("tr");
            if (!u.is_active) tr.classList.add("inactive-row");
            tr.innerHTML = `
                <td>${escapeHtml(u.username)}</td>
                <td class="name-col"><div class="name-cell name-cell-edit" data-id="${u.id}"
                        data-name="${escapeHtml(u.name || "")}" role="button" tabindex="0" title="Click to edit name">
                    <span class="name-text${u.name ? "" : " name-empty"}">${u.name ? escapeHtml(u.name) : "-"}</span>
                </div></td>
                <td><select class="admin-role-select" data-id="${u.id}" data-role="${escapeHtml(u.role)}"
                        aria-label="Change role for ${escapeHtml(u.username)}" title="Change role">
                    <option value="admin"${u.role === "admin" ? " selected" : ""}>Admin</option>
                    <option value="staff"${u.role === "staff" ? " selected" : ""}>Staff</option>
                </select></td>
                <td class="phone-col"><div class="phone-cell phone-cell-edit" data-id="${u.id}"
                        data-phone="${escapeHtml(u.phone_number || "")}" role="button" tabindex="0" title="Click to edit phone number">
                    <span class="phone-text${u.phone_number ? "" : " phone-empty"}">${u.phone_number ? escapeHtml(u.phone_number) : "-"}</span>
                </div></td>
                ${pagesCellHtml(u)}
                <td class="status-col"><select class="admin-status-select ${u.is_active ? "is-active" : "is-deactivated"}" data-id="${u.id}"
                        data-active="${u.is_active ? "1" : "0"}"
                        aria-label="Change status for ${escapeHtml(u.username)}" title="Change account status">
                    <option value="1"${u.is_active ? " selected" : ""}>Active</option>
                    <option value="0"${u.is_active ? "" : " selected"}>Deactivated</option>
                </select></td>
                <td>${fmtDate(u.created_at)}</td>
                <td class="row-actions">
                    <button class="btn btn-secondary" data-action="password" data-id="${u.id}" data-username="${escapeHtml(u.username)}" data-active="${u.is_active ? "1" : "0"}">Set password</button>
                </td>
            `;
            tbody.appendChild(tr);
        });

        tbody.querySelectorAll("button[data-action]").forEach((btn) => {
            btn.addEventListener("click", () => handleUserAction(btn));
        });
        tbody.querySelectorAll(".name-cell-edit").forEach((cell) => {
            cell.addEventListener("click", (e) => {
                if (!e.target.closest("input")) editName(cell);
            });
            cell.addEventListener("keydown", (e) => {
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    editName(cell);
                }
            });
        });
        tbody.querySelectorAll(".phone-cell-edit").forEach((cell) => {
            cell.addEventListener("click", (e) => {
                if (!e.target.closest("input")) editPhone(cell);
            });
            cell.addEventListener("keydown", (e) => {
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    editPhone(cell);
                }
            });
        });
        tbody.querySelectorAll(".admin-role-select").forEach((select) => {
            select.addEventListener("change", async () => {
                const previousRole = select.dataset.role;
                const nextRole = select.value;
                if (nextRole === previousRole) return;
                select.disabled = true;
                try {
                    await sendUserUpdate(select.dataset.id, { role: nextRole });
                    loadUsers();
                    loadAudit();
                } catch (e) {
                    alert(e.message);
                    select.value = previousRole;
                    select.disabled = false;
                }
            });
        });
        tbody.querySelectorAll(".admin-status-select").forEach((select) => {
            select.addEventListener("change", async () => {
                const previousStatus = select.dataset.active;
                const nextStatus = select.value;
                if (nextStatus === previousStatus) return;
                select.classList.toggle("is-active", nextStatus === "1");
                select.classList.toggle("is-deactivated", nextStatus !== "1");
                select.disabled = true;
                try {
                    await sendUserUpdate(select.dataset.id, { is_active: nextStatus === "1" });
                    loadUsers();
                    loadAudit();
                } catch (e) {
                    alert(e.message);
                    select.value = previousStatus;
                    select.classList.toggle("is-active", previousStatus === "1");
                    select.classList.toggle("is-deactivated", previousStatus !== "1");
                    select.disabled = false;
                }
            });
        });
    }

    // These calls used to ignore the response, so anything the server
    // rejected -- a password under six characters, a name already taken --
    // still looked like it had worked.
    async function sendUserUpdate(id, payload, method) {
        const options = { method: method || "PUT" };
        if (payload) {
            options.headers = { "Content-Type": "application/json" };
            options.body = JSON.stringify(payload);
        }
        const res = await api(`/api/admin/users/${id}`, options);
        let data = {};
        try {
            data = await res.json();
        } catch (e) {
            // some responses carry no body; the status is what matters
        }
        if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
        return data;
    }

    async function handleUserAction(btn) {
        const id = btn.getAttribute("data-id");
        const action = btn.getAttribute("data-action");

        if (action === "pages") {
            editPages(btn);
            return;
        }

        if (action === "password") {
            openPasswordModal(id, btn.getAttribute("data-username"),
                              btn.getAttribute("data-active") === "1");
        }
    }

    // ── Available pages, ticked in place ─────────────────────────────────────
    // A tick box per page (Admin is for admins only, so it is not offered);
    // Save stores them, Cancel puts the cell back.
    function editPages(btn) {
        const id = btn.getAttribute("data-id");
        const mine = (btn.getAttribute("data-pages") || "").split(",").filter(Boolean);
        const cell = btn.closest(".pages-cell");
        const boxes = pageList.filter((p) => p.key !== "admin").map((p) => `
            <label class="page-tick"><input type="checkbox" value="${escapeHtml(p.key)}"${mine.includes(p.key) ? " checked" : ""}>
                ${escapeHtml(p.label)}</label>`).join("");
        cell.innerHTML = `<div class="pages-editor">${boxes}
            <div class="pages-editor-actions">
                <button class="btn btn-primary" data-pe="save">Save</button>
                <button class="btn btn-secondary" data-pe="cancel">Cancel</button>
            </div></div>`;
        cell.querySelector("[data-pe='cancel']").addEventListener("click", () => loadUsers());
        cell.querySelector("[data-pe='save']").addEventListener("click", async (ev) => {
            const pages = [...cell.querySelectorAll("input[type=checkbox]")].filter((c) => c.checked).map((c) => c.value);
            if (!pages.length && !confirm("Untick every page? This user will not be able to open anything.")) return;
            ev.target.disabled = true;
            try {
                await sendUserUpdate(id, { pages });
            } catch (e) {
                alert(e.message);
                ev.target.disabled = false;
                return;
            }
            loadUsers();
            loadAudit();
        });
    }

    // ── Name, edited in place ────────────────────────────────────────────────
    // Swaps the cell for a text box: Enter or leaving the box saves, Esc puts
    // it back. In place rather than a prompt() for the reason given below.
    function editName(btn) {
        const id = btn.getAttribute("data-id");
        const original = btn.getAttribute("data-name") || "";
        const cell = btn.closest(".name-cell");
        cell.innerHTML = "";
        const input = document.createElement("input");
        input.type = "text";
        input.value = original;
        input.placeholder = "Full name";
        cell.appendChild(input);
        input.focus();
        input.select();

        let done = false;
        async function finish(save) {
            if (done) return;
            done = true;
            const name = input.value.trim();
            if (save && name !== original) {
                input.disabled = true;
                try {
                    await sendUserUpdate(id, { name });
                } catch (e) {
                    alert(e.message);
                }
                loadAudit();
            }
            loadUsers();
        }
        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") finish(true);
            else if (e.key === "Escape") finish(false);
        });
        input.addEventListener("blur", () => finish(true));
    }

    // A saved mobile number is the account's OTP sign-in identifier. Blank
    // means the account remains password-only until an admin adds one.
    function editPhone(btn) {
        const id = btn.getAttribute("data-id");
        const original = btn.getAttribute("data-phone") || "";
        const cell = btn.closest(".phone-cell");
        cell.innerHTML = "";
        const input = document.createElement("input");
        input.type = "tel";
        input.autocomplete = "tel";
        input.value = original;
        input.placeholder = "Mobile number";
        cell.appendChild(input);
        input.focus();
        input.select();

        let done = false;
        async function finish(save) {
            if (done) return;
            done = true;
            const phone_number = input.value.trim();
            if (save && phone_number !== original) {
                input.disabled = true;
                try {
                    await sendUserUpdate(id, { phone_number });
                } catch (e) {
                    alert(e.message);
                }
                loadAudit();
            }
            loadUsers();
        }
        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") finish(true);
            else if (e.key === "Escape") finish(false);
        });
        input.addEventListener("blur", () => finish(true));
    }

    // ── Set-password dialog ──────────────────────────────────────────────────
    // A dialog rather than prompt(): the Portal runs inside Electron, which
    // does not implement window.prompt(), so the old Reset password button
    // did nothing at all on the desktop app.
    let pwUserId = null;

    function setPwVisibility(show) {
        const type = show ? "text" : "password";
        document.getElementById("pwNew").type = type;
        document.getElementById("pwConfirm").type = type;
    }

    function openPasswordModal(id, username, isActive) {
        pwUserId = id;
        document.getElementById("pwTargetName").textContent = username;
        document.getElementById("pwNew").value = "";
        document.getElementById("pwConfirm").value = "";
        document.getElementById("pwShow").checked = false;
        setPwVisibility(false);
        document.getElementById("pwError").textContent = "";
        // Reactivating someone and handing them a new password is one errand,
        // so a deactivated account offers both in the same dialog.
        document.getElementById("pwReactivateRow").style.display = isActive ? "none" : "flex";
        document.getElementById("pwReactivate").checked = !isActive;
        document.getElementById("pwModal").style.display = "flex";
        document.getElementById("pwNew").focus();
    }

    function closePasswordModal() {
        document.getElementById("pwModal").style.display = "none";
        // Do not leave the typed password sitting in the DOM.
        document.getElementById("pwNew").value = "";
        document.getElementById("pwConfirm").value = "";
        pwUserId = null;
    }

    async function savePassword() {
        if (pwUserId === null) return;
        const password = document.getElementById("pwNew").value;
        const confirmation = document.getElementById("pwConfirm").value;
        const errorBox = document.getElementById("pwError");
        errorBox.textContent = "";

        if (password.length < 6) {
            errorBox.textContent = "Password must be at least 6 characters.";
            return;
        }
        if (password !== confirmation) {
            errorBox.textContent = "The two passwords do not match.";
            return;
        }

        const payload = { password };
        const reactivate = document.getElementById("pwReactivateRow").style.display !== "none"
            && document.getElementById("pwReactivate").checked;
        if (reactivate) payload.is_active = true;

        const saveBtn = document.getElementById("pwSaveBtn");
        saveBtn.disabled = true;
        try {
            await sendUserUpdate(pwUserId, payload);
        } catch (e) {
            errorBox.textContent = e.message;
            return;
        } finally {
            saveBtn.disabled = false;
        }

        closePasswordModal();
        loadUsers();
        loadAudit();
        alert(reactivate
            ? "Password set, and the account can log in again."
            : "Password set.");
    }

    async function addUser() {
        const username = document.getElementById("newUsername").value.trim();
        const name = document.getElementById("newName").value.trim();
        const phone_number = document.getElementById("newPhoneNumber").value.trim();
        const password = document.getElementById("newPassword").value;
        const role = document.getElementById("newRole").value;
        const errorBox = document.getElementById("userFormError");
        errorBox.textContent = "";

        if (!username || password.length < 6) {
            errorBox.textContent = "Username is required and password must be at least 6 characters.";
            return;
        }

        const res = await api("/api/admin/users", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, name, phone_number, password, role })
        });
        const data = await res.json();
        if (!res.ok) {
            errorBox.textContent = data.error || "Failed to create user";
            return;
        }
        document.getElementById("newUsername").value = "";
        document.getElementById("newName").value = "";
        document.getElementById("newPhoneNumber").value = "";
        document.getElementById("newPassword").value = "";
        loadUsers();
        loadAudit();
    }

    async function loadAudit() {
        const entityType = document.getElementById("entityFilter").value;
        const qs = entityType ? `?entity_type=${encodeURIComponent(entityType)}` : "";
        const res = await api(`/api/admin/audit-log${qs}`);
        const entries = await res.json();
        document.getElementById("auditCountBadge").textContent = `${entries.length} entr${entries.length === 1 ? "y" : "ies"}`;
        const tbody = document.getElementById("auditBody");
        tbody.innerHTML = "";
        entries.forEach((entry) => {
            const tr = document.createElement("tr");
            const details = entry.before_json || entry.after_json
                ? `<details><summary>view</summary><div class="audit-diff">Before: ${escapeHtml(entry.before_json || "-")}\n\nAfter: ${escapeHtml(entry.after_json || "-")}</div></details>`
                : "-";
            tr.innerHTML = `
                <td>${fmtDate(entry.created_at)}</td>
                <td>${escapeHtml(entry.username)}</td>
                <td>${escapeHtml(entry.action)}</td>
                <td>${escapeHtml(entry.entity_type)}</td>
                <td>${escapeHtml(entry.entity_summary || "")}</td>
                <td class="audit-detail-cell">${details}</td>
            `;
            tbody.appendChild(tr);
        });
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    document.getElementById("addUserBtn").addEventListener("click", addUser);
    document.getElementById("showInactive").addEventListener("change", loadUsers);
    document.getElementById("pwSaveBtn").addEventListener("click", savePassword);
    document.getElementById("pwCancelBtn").addEventListener("click", closePasswordModal);
    document.getElementById("pwModalClose").addEventListener("click", closePasswordModal);
    document.getElementById("pwModal").addEventListener("click", (e) => {
        if (e.target.id === "pwModal") closePasswordModal();
    });
    document.getElementById("pwShow").addEventListener("change", (e) => setPwVisibility(e.target.checked));
    ["pwNew", "pwConfirm"].forEach((id) => {
        document.getElementById(id).addEventListener("keydown", (e) => {
            if (e.key === "Enter") savePassword();
        });
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && document.getElementById("pwModal").style.display !== "none") {
            closePasswordModal();
        }
    });
    document.getElementById("entityFilter").addEventListener("change", loadAudit);
    document.getElementById("logoutBtn").addEventListener("click", async () => {
        await fetch("/logout", { method: "POST" });
        window.location.href = "/login";
    });

    loadMe().then(() => {
        loadUsers();
        loadAudit();
    }).catch(() => {});
})();
