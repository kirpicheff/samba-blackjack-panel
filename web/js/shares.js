async function loadShares() {
    try {
        const response = await fetch('/api/shares');
        if (response.status === 401) return;
        const data = await response.json();
        const table = document.getElementById('shares-table-body');
        if (!table) return;
        table.innerHTML = '';

        data.forEach(share => {
            const recycleStatus = share.is_recycle ?
                `<span class="badge online" style="font-size:0.6rem">${i18n('recycle_active')}</span>` :
                `<span class="badge" style="color:#64748b; font-size:0.6rem">${i18n('recycle_off')}</span>`;

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${escapeHtml(share.name)}</strong></td>
                <td><span class="mono">${escapeHtml(share.path)}</span></td>
                <td>${recycleStatus}</td>
                <td>
                    <button class="btn-action btn-outline js-edit-share"><i data-lucide="edit-3" style="width:14px"></i></button>
                    <button class="btn-action btn-outline js-delete-share" style="color: #ef4444;"><i data-lucide="trash-2" style="width:14px"></i></button>
                </td>
            `;
            tr.querySelector('.js-edit-share').addEventListener('click', () => openShareModal(share));
            tr.querySelector('.js-delete-share').addEventListener('click', () => deleteShare(share.name));
            table.appendChild(tr);
        });
        if (window.lucide) lucide.createIcons();
    } catch (e) { console.error(e); }
}

function openShareModal(share = null) {
    const modal = document.getElementById('share-modal');
    if (!modal) return;

    const title = document.getElementById('modal-title');
    if (title) title.innerText = share ? i18n('modal_share_title_edit') : i18n('modal_share_title_new');

    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    const setCheck = (id, val) => { const el = document.getElementById(id); if (el) el.checked = val; };

    setVal('share-name', share ? share.name : '');
    const nameEl = document.getElementById('share-name');
    if (nameEl) nameEl.readOnly = !!share;

    setVal('share-path', share ? share.path : '');
    setVal('share-comment', share ? (share.params.comment || '') : '');
    setCheck('share-recycle', share ? share.is_recycle : false);
    setCheck('share-audit', share ? share.is_audit : false);
    setCheck('share-shadow', share ? share.is_shadow_copy : false);
    setCheck('share-readonly', share ? (share.params['read only'] !== 'no') : false);
    setCheck('share-guest', share ? (share.params['guest ok'] !== 'no') : true);
    setCheck('share-browseable', share ? (share.params['browseable'] !== 'no') : true);

    // Recycle fields
    setVal('share-recycle-repo', share ? (share.params['recycle:repository'] || '') : '');
    setVal('share-recycle-exclude', share ? (share.params['recycle:exclude'] || '') : '');
    setVal('share-recycle-exclude-dir', share ? (share.params['recycle:exclude_dir'] || '') : '');

    // Audit fields
    if (share && share.is_audit) {
        const success = share.params['full_audit:success'] || '';
        setCheck('audit-unlink', success.includes('unlink'));
        setCheck('audit-rename', success.includes('rename'));
        setCheck('audit-mkdir', success.includes('mkdir'));
        setCheck('audit-open', success.includes('open'));
    } else {
        setCheck('audit-unlink', true);
        setCheck('audit-rename', true);
        setCheck('audit-mkdir', true);
        setCheck('audit-open', false);
    }

    // Advanced fields
    setVal('share-create-mask', share ? (share.params['create mask'] || '0664') : '0664');
    setVal('share-dir-mask', share ? (share.params['directory mask'] || '0775') : '0775');
    setCheck('share-inherit-acls', share ? (share.params['inherit acls'] !== 'no') : true);
    setCheck('share-guest-only', share ? (share.params['guest only'] === 'yes') : false);
    setVal('share-hosts-allow', share ? (share.params['hosts allow'] || '') : '');
    setVal('share-hosts-deny', share ? (share.params['hosts deny'] || '') : '');

    // Reset FS permissions tab fields
    setVal('fs-owner', '');
    setVal('fs-group', '');
    setVal('fs-mode', '');
    setCheck('fs-recursive', false);
    const aclOut = document.getElementById('fs-acl-output');
    if (aclOut) aclOut.innerText = '';

    toggleRecycleInfo();
    toggleAuditInfo();
    showModalTab('general');
    modal.style.display = 'block';
    if (window.lucide) lucide.createIcons();
}

function showModalTab(tabId) {
    document.querySelectorAll('.modal-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.m-tab-content').forEach(c => c.style.display = 'none');

    const tabs = document.querySelectorAll('.modal-tab');
    if (tabId === 'general') { if (tabs[0]) tabs[0].classList.add('active'); const el = document.getElementById('m-tab-general'); if (el) el.style.display = 'block'; }
    if (tabId === 'access') { if (tabs[1]) tabs[1].classList.add('active'); const el = document.getElementById('m-tab-access'); if (el) el.style.display = 'block'; }
    if (tabId === 'automation-tab') { if (tabs[2]) tabs[2].classList.add('active'); const el = document.getElementById('m-tab-automation-tab'); if (el) el.style.display = 'block'; }
    if (tabId === 'permissions') {
        if (tabs[3]) tabs[3].classList.add('active');
        const el = document.getElementById('m-tab-permissions');
        if (el) el.style.display = 'block';
        const path = document.getElementById('share-path').value;
        if (path) {
            fillUserGroupSelects().then(() => loadPathPermissions(path));
        }
    }
}

async function fillUserGroupSelects() {
    try {
        const [uRes, gRes] = await Promise.all([
            fetch('/api/users'),
            fetch('/api/groups')
        ]);
        const users = await uRes.json();
        const groups = await gRes.json();

        const uSelect = document.getElementById('fs-owner');
        const gSelect = document.getElementById('fs-group');
        if (!uSelect || !gSelect) return;

        uSelect.innerHTML = '';
        gSelect.innerHTML = '';

        users.forEach(u => {
            const opt = document.createElement('option');
            opt.value = u.username;
            opt.innerText = u.username;
            uSelect.appendChild(opt);
        });

        groups.forEach(g => {
            const opt = document.createElement('option');
            opt.value = g.name;
            opt.innerText = g.name;
            gSelect.appendChild(opt);
        });
    } catch (e) { console.error(e); }
}

async function loadPathPermissions(path) {
    const aclOutput = document.getElementById('fs-acl-output');
    if (aclOutput) aclOutput.innerText = i18n('fs_perm_applying');

    try {
        const res = await fetch(`/api/fs/permissions?path=${encodeURIComponent(path)}`);
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();

        const setSelectVal = (id, val) => {
            const el = document.getElementById(id);
            if (!el) return;
            // Проверяем, есть ли такое значение в списке, если нет - добавляем (для системных юзеров типа root)
            let exists = Array.from(el.options).some(opt => opt.value === val);
            if (!exists && val) {
                const opt = document.createElement('option');
                opt.value = val;
                opt.innerText = val;
                el.appendChild(opt);
            }
            el.value = val;
        };

        setSelectVal('fs-owner', data.owner);
        setSelectVal('fs-group', data.group);

        const modeEl = document.getElementById('fs-mode');
        if (modeEl) modeEl.value = data.mode;
        updatePermChecks(data.mode);

        if (aclOutput) aclOutput.innerText = data.acls || i18n('fs_acl_empty');
    } catch (e) {
        if (aclOutput) aclOutput.innerText = i18n('fs_acl_error') + ': ' + e.message;
    }
}

function updatePermChecks(mode) {
    if (!mode) return;
    // Remove leading 0 if present, take last 3 digits
    const m = mode.length > 3 ? mode.slice(-3) : mode.padStart(3, '0');
    const u = parseInt(m[0]);
    const g = parseInt(m[1]);
    const o = parseInt(m[2]);

    document.querySelectorAll('.perm-check').forEach(cb => {
        const type = cb.dataset.type;
        const bit = parseInt(cb.dataset.bit);
        let val = 0;
        if (type === 'u') val = u;
        else if (type === 'g') val = g;
        else if (type === 'o') val = o;

        cb.checked = (val & bit) !== 0;
    });
}

function updateOctalFromChecks() {
    let u = 0, g = 0, o = 0;
    document.querySelectorAll('.perm-check').forEach(cb => {
        if (!cb.checked) return;
        const bit = parseInt(cb.dataset.bit);
        if (cb.dataset.type === 'u') u += bit;
        else if (cb.dataset.type === 'g') g += bit;
        else if (cb.dataset.type === 'o') o += bit;
    });
    const mode = `0${u}${g}${o}`;
    const modeInput = document.getElementById('fs-mode');
    if (modeInput) modeInput.value = mode;
}

async function savePathPermissions() {
    const path = document.getElementById('share-path').value;
    if (!path) { alert(i18n('fs_perm_error_path')); return; }

    const req = {
        path: path,
        owner: document.getElementById('fs-owner').value,
        group: document.getElementById('fs-group').value,
        mode: document.getElementById('fs-mode').value,
        recursive: document.getElementById('fs-recursive').checked
    };

    const btn = event.target;
    const originalText = btn.innerText;
    btn.innerText = i18n('fs_perm_applying');
    btn.disabled = true;

    try {
        const res = await fetch('/api/fs/permissions/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(req)
        });

        if (res.ok) {
            alert(i18n('fs_perm_success'));
            loadPathPermissions(path);
        } else {
            const err = await res.text();
            alert(i18n('error') + ': ' + err);
        }
    } catch (e) {
        alert(i18n('error_server_connection'));
    } finally {
        btn.innerText = originalText;
        btn.disabled = false;
    }
}

function toggleRecycleInfo() {
    const recycleEl = document.getElementById('share-recycle');
    if (!recycleEl) return;

    const isChecked = recycleEl.checked;
    const guestEl = document.getElementById('share-guest');
    const isGuest = guestEl ? guestEl.checked : false;
    const info = document.getElementById('recycle-info');
    if (info) info.style.display = isChecked ? 'block' : 'none';

    if (isChecked) {
        const repo = document.getElementById('share-recycle-repo');
        const exclude = document.getElementById('share-recycle-exclude');
        const excludeDir = document.getElementById('share-recycle-exclude-dir');

        if (repo && !repo.value) repo.value = isGuest ? '.recycle/guest' : '.recycle/%U';
        if (exclude && !exclude.value) exclude.value = '*.tmp *.temp ~$* *.bak Thumbs.db';
        if (excludeDir && !excludeDir.value) excludeDir.value = '/tmp /cache .recycle';
    }
}

function toggleAuditInfo() {
    const el = document.getElementById('share-audit');
    const info = document.getElementById('audit-info');
    if (el && info) info.style.display = el.checked ? 'block' : 'none';
}


function closeShareModal() {
    const modal = document.getElementById('share-modal');
    if (modal) modal.style.display = 'none';
}

async function deleteShare(name) {
    if (!confirm(i18n('confirm_delete_share', { name }))) return;

    const res = await fetch('/api/shares/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
    });

    if (res.ok) loadShares();
}

