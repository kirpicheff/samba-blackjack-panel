function showTab(tabName, element) {
    document.querySelectorAll('.tab-content').forEach(tab => tab.style.display = 'none');
    document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active'));

    const tab = document.getElementById(`tab-${tabName}`);
    if (tab) tab.style.display = 'block';
    if (element) element.classList.add('active');

    // Update header title
    const titles = {
        'dashboard': i18n('nav_dashboard'),
        'shares': i18n('nav_shares'),
        'files': i18n('nav_files'),
        'users': i18n('nav_users'),
        'groups': i18n('nav_groups'),
        'global': i18n('nav_global'),
        'logs': i18n('nav_logs'),
        'audit': i18n('nav_audit'),
        'automation': i18n('nav_automation'),
        'quotas': i18n('nav_quotas'),
        'openfiles': i18n('nav_openfiles')
    };
    const pageTitle = document.getElementById('page-title');
    if (pageTitle) pageTitle.innerText = titles[tabName] || 'Samba Panel';

    const pageSubtitle = document.getElementById('page-subtitle');
    if (pageSubtitle && tabName === 'dashboard') {
        pageSubtitle.innerText = i18n('page_dashboard_subtitle');
    }

    // Show apply button only on config tabs
    const applyBtn = document.getElementById('btn-apply');
    if (applyBtn) {
        const configTabs = ['shares', 'global'];
        applyBtn.style.display = configTabs.includes(tabName) ? 'block' : 'none';
        applyBtn.innerText = i18n('btn_apply');
    }

    if (tabName === 'shares') loadShares();
    if (tabName === 'users') loadUsers();
    if (tabName === 'groups') loadGroups();
    if (tabName === 'global') loadGlobalConfig();
    if (tabName === 'logs') loadLogs();
    if (tabName === 'audit') loadAuditLogs();
    if (tabName === 'automation') loadAutomationSettings();
    if (tabName === 'files') loadFileManager();
    if (tabName === 'quotas') loadQuotas();
    if (tabName === 'openfiles') loadOpenFiles();
}

async function updateStatus() {
    try {
        const response = await fetch('/api/status');
        if (response.status === 401) {
            window.location.href = '/login.html';
            return;
        }
        const data = await response.json();

        // Максимально безопасное извлечение данных
        let sessions = [];
        try {
            if (data.sessions) {
                sessions = Array.isArray(data.sessions) ? data.sessions : Object.values(data.sessions);
            } else if (data.processes && data.processes.session) {
                sessions = Array.isArray(data.processes.session) ? data.processes.session : [data.processes.session];
            }
        } catch (e) { console.warn('Sessions parse error:', e); }

        let openFilesCount = 0;
        try {
            if (data.open_files && !Array.isArray(data.open_files)) {
                Object.values(data.open_files).forEach(f => {
                    if (f.opens) openFilesCount += Object.keys(f.opens).length;
                });
            } else if (data.open_files) {
                openFilesCount = Array.isArray(data.open_files) ? data.open_files.length : Object.keys(data.open_files).length;
            } else if (data.locks && data.locks.sharemode) {
                const sharemode = data.locks.sharemode;
                openFilesCount = Array.isArray(sharemode) ? sharemode.length : 1;
            }
        } catch (e) { console.warn('Open files count error:', e); }

        const version = data.version || (data.processes && data.processes.Samba_version) || 'Samba Server';

        const sessionEl = document.getElementById('session-count');
        const fileEl = document.getElementById('file-count');
        const versionEl = document.getElementById('samba-version');

        if (sessionEl) sessionEl.innerText = sessions.length;
        if (fileEl) fileEl.innerText = openFilesCount;
        if (versionEl) versionEl.innerText = version;

        allSessions = sessions;
        renderSessions();

        updateServiceStatus();
        loadDiskUsage();
        loadDiscoveryStatus();
    } catch (e) { console.error('Update status error:', e); }
}

function filterSessions() {
    renderSessions();
}

function renderSessions() {
    const sessionTable = document.getElementById('sessions-table-body');
    if (!sessionTable) return;

    const query = (document.getElementById('sessions-search')?.value || '').toLowerCase();
    
    const filtered = allSessions.filter(s => {
        const user = String(s.Username || s.user || s.username || '').toLowerCase();
        const machine = String(s.Machine || s.remote_machine || s.machine || s.hostname || '').toLowerCase();
        return user.includes(query) || machine.includes(query);
    });

    sessionTable.innerHTML = '';
    filtered.forEach(s => {
        try {
            const user = s.Username || s.user || s.username || 'nobody';
            const machine = s.Machine || s.remote_machine || s.machine || s.hostname || '-';
            const protocol = s.Protocol || s.protocol_version || s.protocol || '-';

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${escapeHtml(user)}</strong></td>
                <td class="mono" style="font-size: 0.8rem;">${escapeHtml(machine)}</td>
                <td><span class="badge" style="background: rgba(59, 130, 246, 0.1); color: var(--accent-blue); border:none;">${escapeHtml(protocol)}</span></td>
            `;
            sessionTable.appendChild(tr);
        } catch (err) { console.error('Render session row error:', err); }
    });

    if (filtered.length === 0 && allSessions.length > 0) {
        sessionTable.innerHTML = `<tr><td colspan="3" style="text-align:center; padding: 2rem; opacity: 0.5;">Ничего не найдено</td></tr>`;
    } else if (allSessions.length === 0) {
        sessionTable.innerHTML = `<tr><td colspan="3" style="text-align:center; padding: 2rem; opacity: 0.5;">${i18n('label_no_sessions') || 'No active sessions'}</td></tr>`;
    }
}

async function updateServiceStatus() {
    try {
        const res = await fetch('/api/service/status');
        const status = await res.text();
        const topBadge = document.getElementById('samba-status-badge');

        if (topBadge) {
            if (status === 'active') {
                topBadge.innerHTML = `<span style="width: 8px; height: 8px; background: currentColor; border-radius: 50%;"></span> ${i18n('smb_online')}`;
                topBadge.className = 'badge online';
            } else {
                topBadge.innerHTML = `<span style="width: 8px; height: 8px; background: currentColor; border-radius: 50%;"></span> ${i18n('smb_offline')}`;
                topBadge.className = 'badge offline';
            }
        }
    } catch (e) { console.error(e); }
}

async function controlService(action) {
    if (!confirm(i18n('confirm_service_action', { action }))) return;

    try {
        const res = await fetch('/api/service/control', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action })
        });
        if (res.ok) {
            updateServiceStatus();
        } else {
            const error = await res.text();
            alert(i18n('error_service_control') + error);
        }
    } catch (e) { console.error(e); }
}


const initEvents = () => {
    const bind = (id, event, fn) => {
        const el = document.getElementById(id);
        if (el) el[event] = fn;
    };

    bind('share-recycle', 'onchange', () => {
        toggleRecycleInfo();
        const shadowInfo = document.getElementById('shadow-info');
        if (shadowInfo && document.getElementById('share-recycle').checked) {
            shadowInfo.style.display = 'none';
        }
    });

    bind('share-shadow', 'onchange', () => {
        const shadowInfo = document.getElementById('shadow-info');
        const shadowCheck = document.getElementById('share-shadow');
        if (shadowInfo && shadowCheck) {
            shadowInfo.style.display = shadowCheck.checked ? 'block' : 'none';
        }
    });

    bind('share-guest', 'onchange', toggleRecycleInfo);
    bind('share-audit', 'onchange', toggleAuditInfo);
    bind('share-form', 'onsubmit', async (e) => {
        e.preventDefault();
        const getVal = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
        const getCheck = (id) => { const el = document.getElementById(id); return el ? el.checked : false; };

        const share = {
            name: getVal('share-name'),
            path: getVal('share-path'),
            comment: getVal('share-comment'),
            is_recycle: getCheck('share-recycle'),
            is_audit: getCheck('share-audit'),
            is_shadow_copy: getCheck('share-shadow'),
            audit_open: getCheck('audit-open'),
            params: {
                'read only': getCheck('share-readonly') ? 'yes' : 'no',
                'guest ok': getCheck('share-guest') ? 'yes' : 'no',
                'browseable': getCheck('share-browseable') ? 'yes' : 'no',
                'create mask': getVal('share-create-mask'),
                'directory mask': getVal('share-dir-mask'),
                'force create mode': getVal('share-create-mask'),
                'force directory mode': getVal('share-dir-mask'),
                'inherit acls': getCheck('share-inherit-acls') ? 'yes' : 'no',
                'guest only': getCheck('share-guest-only') ? 'yes' : 'no',
                'recycle:repository': getVal('share-recycle-repo'),
                'recycle:exclude': getVal('share-recycle-exclude'),
                'recycle:exclude_dir': getVal('share-recycle-exclude-dir'),
                'hosts allow': getVal('share-hosts-allow'),
                'hosts deny': getVal('share-hosts-deny')
            }
        };

        const res = await fetch('/api/shares/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(share)
        });

        if (res.ok) {
            closeShareModal();
            loadShares();
        } else {
            alert(i18n('error_save_share'));
        }
    });

    bind('user-form', 'onsubmit', async (e) => {
        e.preventDefault();
        const username = document.getElementById('user-username').value;
        const password = document.getElementById('user-password').value;

        const res = await fetch('/api/users/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });

        if (res.ok) {
            closeUserModal();
            loadUsers();
        } else {
            const error = await res.text();
            alert(i18n('error_save_user') + ': ' + error);
        }
    });

    bind('group-form', 'onsubmit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('group-name').value;

        const res = await fetch('/api/groups/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
        });

        if (res.ok) {
            closeGroupModal();
            loadGroups();
        } else {
            const error = await res.text();
            alert(i18n('error_create_group') + ': ' + error);
        }
    });

    bind('password-form', 'onsubmit', async (e) => {
        e.preventDefault();
        const username = document.getElementById('pass-username').value;
        const password = document.getElementById('new-password').value;

        const res = await fetch('/api/users/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });

        if (res.ok) {
            alert(i18n('password_changed_success'));
            closePasswordModal();
        } else {
            const error = await res.text();
            alert(i18n('error_change_password') + ': ' + error);
        }
    });

    bind('global-form', 'onsubmit', async (e) => {
        e.preventDefault();
        const formData = new FormData(e.target);
        const params = {};
        formData.forEach((value, key) => params[key] = value);

        const res = await fetch('/api/global/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ params })
        });

        if (res.ok) alert(i18n('save_success'));
    });

    setLanguage(currentLang);
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initEvents);
} else {
    initEvents();
}


async function loadGlobalConfig() {
    const res = await fetch('/api/global');
    if (res.status === 401) return;
    const data = await res.json();
    const form = document.getElementById('global-form');
    if (!form) return;
    for (const key in data.params) {
        const input = form.querySelector(`[name="${key}"]`);
        if (input) input.value = data.params[key];
    }
}

async function applyChanges() {
    const btn = document.getElementById('btn-apply');
    if (!btn) return;

    const originalText = btn.innerText;
    btn.innerText = i18n('btn_applying');
    btn.disabled = true;
    btn.style.opacity = '0.7';

    try {
        const res = await fetch('/api/service/apply', { method: 'POST' });
        if (res.ok) {
            alert(i18n('apply_success'));
        } else {
            const error = await res.text();
            alert(i18n('error_config_validation') + ':\n' + error);
        }
    } catch (e) {
        alert(i18n('error_server_connection'));
    } finally {
        btn.innerText = originalText;
        btn.disabled = false;
        btn.style.opacity = '1';
    }
}


async function loadDiskUsage() {
    const container = document.getElementById('disk-usage-container');
    if (!container) return;

    try {
        const res = await fetch('/api/disk/usage');
        const data = await res.json();

        container.innerHTML = '';
        data.forEach(disk => {
            const color = disk.percent > 90 ? 'var(--status-offline)' : (disk.percent > 75 ? '#f59e0b' : 'var(--status-online)');
            const sharesList = disk.shares && disk.shares.length > 0 ?
                `<div style="font-size: 0.7rem; color: #64748b; margin-top: 0.8rem; border-top: 1px dashed var(--border-color); padding-top: 0.5rem;">
                    <strong>${i18n('disk_resources')}:</strong> ${disk.shares.join(', ')}
                 </div>` : '';

            container.innerHTML += `
                <div class="stat-card" style="padding: 1.5rem; border-radius: 20px;">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 0.75rem; align-items: center;">
                        <span style="font-weight: 700; font-size: 0.9rem; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 200px;" title="${disk.mount_point}">${disk.mount_point}</span>
                        <span style="font-size: 0.8rem; font-weight: 800; color: ${color};">${disk.percent}%</span>
                    </div>
                    <div style="height: 10px; background: rgba(0,0,0,0.05); border-radius: 10px; overflow: hidden; margin-bottom: 1rem; border: 1px solid rgba(0,0,0,0.02);">
                        <div style="width: ${disk.percent}%; height: 100%; background: ${color}; border-radius: 10px; box-shadow: 0 0 10px ${color}44;"></div>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: 0.75rem; color: var(--text-secondary); font-weight: 500;">
                        <span>${i18n('disk_used')}: <strong>${disk.used}</strong></span>
                        <span>${i18n('disk_total')}: ${disk.total}</span>
                    </div>
                    ${sharesList}
                </div>
            `;
        });
    } catch (e) { console.error(e); }
}

let logSocket = null;

async function loadLogs() {
    const output = document.getElementById('log-output');
    if (!output) return;

    if (logSocket && logSocket.readyState === WebSocket.OPEN) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/ws/logs`;

    if (logSocket) logSocket.close();

    logSocket = new WebSocket(wsUrl);

    // При первом подключении загружаем текущий хвост лога
    try {
        const initialRes = await fetch('/api/logs');
        output.innerText = await initialRes.text();
        output.scrollTop = output.scrollHeight;
    } catch (e) { console.error(e); }

    logSocket.onmessage = (event) => {
        output.innerText += event.data;
        output.scrollTop = output.scrollHeight;

        // Ограничиваем количество строк (например, последние 1000)
        const lines = output.innerText.split('\n');
        if (lines.length > 1000) {
            output.innerText = lines.slice(lines.length - 1000).join('\n');
        }
    };

    logSocket.onclose = () => {
        console.log('Log WebSocket closed');
        logSocket = null;
    };

    logSocket.onerror = (err) => {
        console.error('Log WebSocket error', err);
        logSocket = null;
    };
}

async function loadAuditLogs() {
    const table = document.getElementById('audit-table-body');
    if (!table) return;

    try {
        const res = await fetch('/api/audit');
        const data = await res.json();

        table.innerHTML = '';
        data.forEach(entry => {
            let actionColor = 'var(--text-primary)';
            if (entry.action === 'unlink') actionColor = 'var(--status-offline)';
            if (entry.action === 'rename') actionColor = '#f59e0b';
            if (entry.action === 'mkdir') actionColor = 'var(--status-online)';

            const safeFile = escapeHtml(entry.file);
            table.innerHTML += `
                <tr>
                    <td style="font-size: 0.75rem; color: var(--text-secondary);">${escapeHtml(entry.timestamp)}</td>
                    <td><strong>${escapeHtml(entry.user)}</strong></td>
                    <td class="mono" style="font-size: 0.75rem;">${escapeHtml(entry.ip)}</td>
                    <td><span class="badge" style="background: ${actionColor}; color: white; border: none; padding: 2px 8px;">${escapeHtml((entry.action || '').toUpperCase())}</span></td>
                    <td style="font-size: 0.8rem; max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${safeFile}">${safeFile}</td>
                </tr>
            `;
        });
        if (window.lucide) lucide.createIcons();
    } catch (e) { console.error(e); }
}

// Автообновление данных каждые 5 секунд
setInterval(() => {
    // Логи теперь через WebSocket, поэтому их не обновляем здесь
    const auditTab = document.getElementById('tab-audit');
    if (auditTab && auditTab.style.display === 'block') loadAuditLogs();
}, 5000);

async function clearRecycleBins() {
    if (!confirm(i18n('confirm_clear_recycle'))) return;

    try {
        const res = await fetch('/api/maintenance/clear-recycle', { method: 'POST' });
        const results = await res.json();

        const successCount = results.filter(r => !r.error).length;
        const failCount = results.filter(r => r.error).length;

        let message = i18n('msg_clear_recycle_success', { count: successCount });
        if (failCount > 0) message += `\n${i18n('msg_errors')}: ${failCount}`;

        alert(message);
        loadDiskUsage();
    } catch (e) {
        alert(i18n('error_clear_recycle') + ': ' + e.message);
    }
}

async function logout() {
    await fetch('/api/logout', { method: 'POST' });
    window.location.href = '/login.html';
}

async function loadAutomationSettings() {
    try {
        const res = await fetch('/api/automation');
        const s = await res.json();
        const rDays = document.getElementById('auto-recycle-days');
        const sInt = document.getElementById('auto-snap-interval');
        const sKeep = document.getElementById('auto-snap-keep');
        if (rDays) rDays.value = s.recycle_days;
        if (sInt) sInt.value = s.snapshot_interval;
        if (sKeep) sKeep.value = s.snapshot_keep;
    } catch (e) { console.error(e); }
}

async function saveAutomationSettings() {
    const rDays = document.getElementById('auto-recycle-days');
    const sInt = document.getElementById('auto-snap-interval');
    const sKeep = document.getElementById('auto-snap-keep');

    const s = {
        recycle_days: rDays ? parseInt(rDays.value) : 0,
        snapshot_interval: sInt ? sInt.value : 'none',
        snapshot_keep: sKeep ? parseInt(sKeep.value) : 0
    };
    try {
        await fetch('/api/automation/save', {
            method: 'POST',
            body: JSON.stringify(s)
        });
        alert(i18n('automation_save_success'));
    } catch (e) { alert(i18n('error') + ': ' + e.message); }
}

function showSettingsSection(sectionId, element) {
    document.querySelectorAll('.settings-section').forEach(s => s.style.display = 'none');
    document.querySelectorAll('.settings-nav-item').forEach(i => i.classList.remove('active'));

    const section = document.getElementById(`sec-${sectionId}`);
    if (section) section.style.display = 'block';
    if (element) element.classList.add('active');

    if (sectionId === 'ad') checkADStatus();
    if (sectionId === 'discovery') loadDiscoveryManagement();
    if (sectionId === 'panel-admins') loadPanelAdmins();
    if (window.lucide) lucide.createIcons();
}



initI18n();
setInterval(() => {
    const dashboardTab = document.getElementById('tab-dashboard');
    if (!document.hidden && dashboardTab && dashboardTab.style.display !== 'none') {
        updateStatus();
    }
}, 5000);

async function loadQuotas() {
    const container = document.getElementById('quota-table-body');
    if (!container) return;

    try {
        const res = await fetch('/api/quotas/list');
        const data = await res.json();

        container.innerHTML = '';
        data.forEach(q => {
            const softMB = Math.round(q.soft_limit / 1024);
            const hardMB = Math.round(q.hard_limit / 1024);
            const usedMB = Math.round(q.used / 1024);

            let barColor = 'var(--accent-blue)';
            if (q.usage_pct > 80) barColor = '#f59e0b';
            if (q.usage_pct > 95) barColor = '#ef4444';

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${escapeHtml(q.user)}</strong></td>
                <td style="width: 300px;">
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <div style="flex-grow: 1; background: #eee; height: 8px; border-radius: 4px; overflow: hidden;">
                            <div style="width: ${Math.min(q.usage_pct, 100)}%; background: ${barColor}; height: 100%; transition: width 0.5s;"></div>
                        </div>
                        <span style="font-size: 0.75rem; color: var(--text-secondary); width: 80px;">${escapeHtml(q.usage_pct)}% (${usedMB.toFixed(1)} MB)</span>
                    </div>
                </td>
                <td class="mono">${softMB > 0 ? softMB + ' MB' : '-'}</td>
                <td class="mono">${hardMB > 0 ? hardMB + ' MB' : '-'}</td>
                <td style="text-align: right;">
                    <button class="btn-action btn-outline js-edit-quota">
                        <i data-lucide="edit-3" style="width: 14px;"></i>
                    </button>
                </td>
            `;
            tr.querySelector('.js-edit-quota').addEventListener('click', () => editQuota(q.user, softMB, hardMB));
            container.appendChild(tr);
        });
        if (window.lucide) lucide.createIcons();
    } catch (e) { console.error(e); }
}

function editQuota(user, soft, hard) {
    document.getElementById('quota-user').value = user;
    document.getElementById('quota-soft').value = soft;
    document.getElementById('quota-hard').value = hard;
    document.getElementById('quota-modal-title').innerText = i18n('modal_quota_title').replace('{name}', user);
    document.getElementById('quota-modal').style.display = 'block';
}

async function saveQuota() {
    const user = document.getElementById('quota-user').value;
    const soft = parseInt(document.getElementById('quota-soft').value) || 0;
    const hard = parseInt(document.getElementById('quota-hard').value) || 0;

    try {
        const res = await fetch('/api/quotas/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user, soft_limit: soft, hard_limit: hard })
        });
        if (res.ok) {
            closeModal('quota-modal');
            loadQuotas();
            showToast(i18n('quota_save_success'));
        } else {
            alert(await res.text());
        }
    } catch (e) { console.error(e); }
}

async function loadOpenFiles() {
    const container = document.getElementById('openfiles-table-body');
    if (!container) return;

    try {
        const res = await fetch('/api/openfiles');
        const data = await res.json();
        console.log('Open files raw data:', data);

        // Поддержка разных версий Samba: данные могут быть в .open_files (объект в новых версиях) или .locks.sharemode (массив)
        let files = [];
        if (data.open_files && !Array.isArray(data.open_files)) {
            // Новая структура: { "путь": { "opens": { "id": { ... } } } }
            Object.keys(data.open_files).forEach(pathKey => {
                const fileInfo = data.open_files[pathKey];
                if (fileInfo.opens) {
                    Object.values(fileInfo.opens).forEach(open => {
                        files.push({
                            ...open,
                            servicepath: fileInfo.service_path,
                            filename: fileInfo.filename,
                            // Маппинг для вложенных структур
                            Pid: open.server_id ? open.server_id.pid : open.pid,
                            Access: open.access_mask ? (open.access_mask.text || open.access_mask.hex) : open.access_mask
                        });
                    });
                }
            });
        } else if (data.open_files) {
            files = Array.isArray(data.open_files) ? data.open_files : Object.values(data.open_files);
        } else if (data.locks && data.locks.sharemode) {
            files = Array.isArray(data.locks.sharemode) ? data.locks.sharemode : [data.locks.sharemode];
        } else if (Array.isArray(data)) {
            files = data;
        }

        allOpenFiles = files;
        renderOpenFiles(allOpenFiles);
    } catch (e) {
        console.error('Error loading open files:', e);
    }
}

function renderOpenFiles(files) {
    const container = document.getElementById('openfiles-table-body');
    if (!container) return;

    container.innerHTML = '';

    files.forEach(f => {
        const path = f.SharePath || f.servicepath || f.Path || f.path || '-';
        const name = f.Name || f.filename || f.name || '';
        const fullPath = (name && name !== '.') ? (path + '/' + name) : path;
        const user = f.User || f.user || f.username || f.uid || f['User(ID)'] || '-';
        const pid = f.Pid || f.pid || f.PID || '-';
        const access = f.Access || f.access || f.RW || f.rw || f.access_mask || '-';

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>
                <div style="display: flex; flex-direction: column;">
                    <span style="font-weight: 600; font-size: 0.85rem;">${escapeHtml(name === '.' ? path : name)}</span>
                    <span style="font-size: 0.7rem; opacity: 0.6; font-family: 'JetBrains Mono', monospace;">${escapeHtml(fullPath)}</span>
                </div>
            </td>
            <td><strong>${escapeHtml(user)}</strong></td>
            <td><span class="badge" style="background: #f1f5f9; color: #64748b; font-family: 'JetBrains Mono', monospace;">${escapeHtml(pid)}</span></td>
            <td><span class="mono">${escapeHtml(access)}</span></td>
            <td style="text-align: right;">
                <button class="btn-action btn-outline js-unlock-file" style="color: #ef4444;">
                    <i data-lucide="unlock" style="width: 14px;"></i> <span data-i18n="btn_unlock">Разблокировать</span>
                </button>
            </td>
        `;
        tr.querySelector('.js-unlock-file').addEventListener('click', () => unlockFile(pid));
        container.appendChild(tr);
    });

    if (files.length === 0) {
        container.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 3rem; opacity: 0.5;">${i18n('label_no_open_files') || 'Нет открытых файлов'}</td></tr>`;
    }

    if (window.lucide) lucide.createIcons();
}

function filterOpenFiles() {
    const query = document.getElementById('openfiles-search').value.toLowerCase();
    const filtered = allOpenFiles.filter(f => {
        const path = f.SharePath || f.service_path || f.servicepath || f.Path || f.path || '';
        const name = f.Name || f.filename || f.name || '';
        const fullPath = (path + '/' + name).toLowerCase();
        const user = String(f.User || f.user || f.username || f.uid || f['User(ID)'] || '').toLowerCase();
        return fullPath.includes(query) || user.includes(query);
    });
    renderOpenFiles(filtered);
}

async function unlockFile(pid) {
    if (!confirm(i18n('confirm_unlock_file') || `Вы уверены, что хотите принудительно закрыть доступ для процесса PID ${pid}?`)) return;

    try {
        const res = await fetch('/api/openfiles/close', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pid })
        });

        if (res.ok) {
            loadOpenFiles();
        } else {
            const err = await res.text();
            alert(i18n('error') + ': ' + err);
        }
    } catch (e) {
        alert(i18n('error') + ': ' + e);
    }
}
