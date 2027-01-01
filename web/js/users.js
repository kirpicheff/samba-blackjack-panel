async function loadUsers() {
    try {
        const response = await fetch('/api/users');
        if (response.status === 401) return;
        const data = await response.json();
        const table = document.getElementById('users-table-body');
        if (!table) return;
        table.innerHTML = '';

        data.forEach(user => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${escapeHtml(user.username)}</strong></td>
                <td><span class="mono">${escapeHtml(user.uid)}</span></td>
                <td>${escapeHtml(user.full_name || '-')}</td>
                <td>
                    <button class="btn-action btn-outline js-user-pass"><i data-lucide="key" style="width:14px"></i></button>
                    <button class="btn-action btn-outline js-user-del" style="color: #ef4444;"><i data-lucide="trash-2" style="width:14px"></i></button>
                </td>
            `;
            tr.querySelector('.js-user-pass').addEventListener('click', () => openPasswordModal(user.username));
            tr.querySelector('.js-user-del').addEventListener('click', () => deleteUser(user.username));
            table.appendChild(tr);
        });
        if (window.lucide) lucide.createIcons();
    } catch (e) { console.error(e); }
}

function openUserModal() {
    const modal = document.getElementById('user-modal');
    if (modal) modal.style.display = 'block';
    const form = document.getElementById('user-form');
    if (form) form.reset();
}

function closeUserModal() {
    const modal = document.getElementById('user-modal');
    if (modal) modal.style.display = 'none';
}

function openPasswordModal(username) {
    const modal = document.getElementById('password-modal');
    if (modal) modal.style.display = 'block';
    const uInput = document.getElementById('pass-username');
    if (uInput) uInput.value = username;
    const uDisplay = document.getElementById('pass-user-display');
    if (uDisplay) uDisplay.innerText = username;
    const pInput = document.getElementById('new-password');
    if (pInput) pInput.value = '';
}

function closePasswordModal() {
    const modal = document.getElementById('password-modal');
    if (modal) modal.style.display = 'none';
}

async function deleteUser(username) {
    if (!confirm(i18n('confirm_delete_user', { username }))) return;

    const res = await fetch('/api/users/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username })
    });

    if (res.ok) {
        loadUsers();
    } else {
        const error = await res.text();
        alert(i18n('error_delete_user') + ': ' + error);
    }
}

async function loadGroups() {
    try {
        const response = await fetch('/api/groups');
        if (response.status === 401) return;
        const groups = await response.json();
        const table = document.getElementById('groups-table-body');
        if (!table) return;
        table.innerHTML = '';

        groups.forEach(group => {
            const members = group.members && group.members.length > 0
                ? group.members.map(m => `<span class="badge" style="background: rgba(59, 130, 246, 0.1); color: var(--accent-blue); border:none; margin: 2px;">${escapeHtml(m)}</span>`).join('')
                : `<span style="color: #94a3b8; font-size: 0.8rem;">${i18n('label_no_members')}</span>`;

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${escapeHtml(group.name)}</strong></td>
                <td><span class="mono">${escapeHtml(group.gid)}</span></td>
                <td style="max-width: 300px; white-space: normal;">${members}</td>
                <td>
                    <button class="btn-action btn-outline js-grp-members" title="Участники"><i data-lucide="users" style="width:14px"></i></button>
                    <button class="btn-action btn-outline js-grp-del" style="color: #ef4444;" title="Удалить"><i data-lucide="trash-2" style="width:14px"></i></button>
                </td>
            `;
            tr.querySelector('.js-grp-members').addEventListener('click', () => openGroupMembersModal(group.name));
            tr.querySelector('.js-grp-del').addEventListener('click', () => deleteGroup(group.name));
            table.appendChild(tr);
        });
        if (window.lucide) lucide.createIcons();
    } catch (e) { console.error(e); }
}

function openGroupModal() {
    const modal = document.getElementById('group-modal');
    if (modal) modal.style.display = 'block';
    const form = document.getElementById('group-form');
    if (form) form.reset();
}

function closeGroupModal() {
    const modal = document.getElementById('group-modal');
    if (modal) modal.style.display = 'none';
}

async function deleteGroup(name) {
    if (!confirm(i18n('confirm_delete_group', { name }))) return;

    const res = await fetch('/api/groups/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
    });

    if (res.ok) {
        loadGroups();
    } else {
        const error = await res.text();
        alert(i18n('error_delete_group') + ': ' + error);
    }
}

let currentActiveGroup = '';

async function openGroupMembersModal(groupName) {
    currentActiveGroup = groupName;
    const modal = document.getElementById('group-members-modal');
    const title = document.getElementById('group-members-title');
    if (modal) modal.style.display = 'block';
    if (title) title.innerText = groupName;

    // Загружаем список всех пользователей для выпадающего списка
    const usersRes = await fetch('/api/users');
    const allUsers = await usersRes.json();
    const select = document.getElementById('group-add-user-select');
    if (select) {
        select.innerHTML = `<option value="">${i18n('label_select_user')}</option>`;
        allUsers.forEach(u => {
            select.innerHTML += `<option value="${u.username}">${u.username} (${u.full_name || ''})</option>`;
        });
    }

    loadGroupMembers(groupName);
}

async function loadGroupMembers(groupName) {
    const res = await fetch('/api/groups');
    const groups = await res.json();
    const group = groups.find(g => g.name === groupName);
    const table = document.getElementById('group-members-table-body');
    if (!table || !group) return;

    table.innerHTML = '';
    if (group.members) {
        group.members.forEach(m => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${escapeHtml(m)}</strong></td>
                <td>
                    <button class="btn-action btn-outline js-rm-member" style="color: #ef4444; padding: 4px 8px;">
                        <i data-lucide="user-minus" style="width:14px"></i> ${escapeHtml(i18n('table_actions'))}
                    </button>
                </td>
            `;
            tr.querySelector('.js-rm-member').addEventListener('click', () => removeGroupMember(group.name, m));
            table.appendChild(tr);
        });
    }
    if (window.lucide) lucide.createIcons();
}

function closeGroupMembersModal() {
    const modal = document.getElementById('group-members-modal');
    if (modal) modal.style.display = 'none';
}

async function addGroupMember() {
    const select = document.getElementById('group-add-user-select');
    const username = select.value;
    if (!username) return;

    const res = await fetch('/api/groups/member', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group: currentActiveGroup, username, action: 'add' })
    });

    if (res.ok) {
        loadGroupMembers(currentActiveGroup);
        loadGroups();
    } else {
        const error = await res.text();
        alert(i18n('error') + ': ' + error);
    }
}

async function removeGroupMember(group, username) {
    if (!confirm(i18n('confirm_remove_member', { username, group }))) return;

    const res = await fetch('/api/groups/member', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group, username, action: 'remove' })
    });

    if (res.ok) {
        loadGroupMembers(group);
        loadGroups();
    } else {
        const error = await res.text();
        alert(i18n('error') + ': ' + error);
    }
}


async function loadPanelAdmins() {
    const res = await fetch('/api/panel/admins');
    const admins = await res.json();
    const table = document.getElementById('panel-admins-table-body');
    if (!table) return;

    table.innerHTML = '';
    admins.forEach(a => {
        const isSelf = a.username === localStorage.getItem('panel_user');
        const tr = document.createElement('tr');
        const deleteCell = (a.username !== 'admin' && !isSelf)
            ? `<button class="btn-action btn-outline js-del-admin" style="color: #ef4444; padding: 4px 8px;"><i data-lucide="trash-2" style="width:14px"></i></button>`
            : `<span style="color: var(--text-secondary); font-size: 0.7rem;">${escapeHtml(i18n('label_protected'))}</span>`;

        tr.innerHTML = `
            <td><strong>${escapeHtml(a.username)} ${isSelf ? `<span style="color: var(--accent-blue)">(${escapeHtml(i18n('label_you'))})</span>` : ''}</strong></td>
            <td><span class="badge" style="background: rgba(59, 130, 246, 0.1); color: var(--accent-blue); border:none;">${escapeHtml(a.role)}</span></td>
            <td>${deleteCell}</td>
        `;
        const btn = tr.querySelector('.js-del-admin');
        if (btn) btn.addEventListener('click', () => deletePanelAdmin(a.username));
        table.appendChild(tr);
    });
    if (window.lucide) lucide.createIcons();
}

async function changePanelPassword() {
    const oldPass = document.getElementById('admin-old-pass').value;
    const newPass = document.getElementById('admin-new-pass').value;
    if (!oldPass || !newPass) { alert(i18n('error_fill_both')); return; }

    const res = await fetch('/api/panel/admins/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: oldPass, new_password: newPass })
    });
    if (res.ok) {
        alert(i18n('password_changed_success'));
        document.getElementById('admin-old-pass').value = '';
        document.getElementById('admin-new-pass').value = '';
    } else {
        const err = await res.text();
        alert(i18n('error') + ': ' + err);
    }
}

function openAdminModal() { document.getElementById('admin-modal').style.display = 'block'; }
function closeAdminModal() { document.getElementById('admin-modal').style.display = 'none'; }

document.getElementById('admin-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('new-admin-user').value;
    const password = document.getElementById('new-admin-pass').value;
    const role = document.getElementById('new-admin-role').value;

    const res = await fetch('/api/panel/admins/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, role })
    });
    if (res.ok) {
        closeAdminModal();
        loadPanelAdmins();
    } else {
        const err = await res.text();
        alert(i18n('error') + ': ' + err);
    }
});

async function deletePanelAdmin(username) {
    if (!confirm(i18n('confirm_delete_admin', { username }))) return;
    const res = await fetch(`/api/panel/admins/delete?username=${username}`, { method: 'DELETE' });
    if (res.ok) loadPanelAdmins();
}

