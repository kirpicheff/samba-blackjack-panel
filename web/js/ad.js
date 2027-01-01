async function loadDiscoveryStatus() {
    try {
        const res = await fetch('/api/discovery/status');
        const services = await res.json();
        const container = document.getElementById('discovery-status-list');
        if (!container) return;

        container.innerHTML = '';
        services.forEach(s => {
            const statusClass = s.active ? 'online' : 'offline';
            const statusText = s.active ? i18n('status_active') : i18n('status_stopped');
            const label = s.name === 'wsdd2' ? 'Windows (WSDD)' : 'macOS/Linux (Avahi)';

            container.innerHTML += `
                <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.8rem;">
                    <span style="color: var(--text-secondary);">${label}</span>
                    <span class="badge ${statusClass}" style="font-size: 0.65rem; padding: 2px 8px;">${statusText}</span>
                </div>
            `;
        });
    } catch (e) { console.error(e); }
}

async function loadDiscoveryManagement() {
    try {
        const res = await fetch('/api/discovery/status');
        const services = await res.json();
        const container = document.getElementById('discovery-management-container');
        if (!container) return;

        container.innerHTML = '';
        services.forEach(s => {
            const label = s.name === 'wsdd2' ? i18n('label_wsdd') : i18n('label_avahi');
            const desc = s.name === 'wsdd2' ? i18n('desc_wsdd') : i18n('desc_avahi');
            const statusText = s.active ? i18n('status_running') : i18n('status_stopped');
            const btnAction = s.active ? 'stop' : 'start';
            const btnText = s.active ? i18n('btn_stop') : i18n('btn_start');
            const btnClass = s.active ? 'btn-outline' : 'btn-primary';

            container.innerHTML += `
                <div class="stat-card" style="margin-bottom: 1rem; border: 1px solid var(--border-color);">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                        <div>
                            <h3 style="font-size: 0.95rem; font-weight: 700; margin-bottom: 4px;">${label}</h3>
                            <p style="font-size: 0.8rem; color: var(--text-secondary);">${desc}</p>
                            <div style="margin-top: 1rem; display: flex; align-items: center; gap: 8px;">
                                <span class="badge ${s.active ? 'online' : 'offline'}">${statusText}</span>
                                ${!s.installed ? `<span class="badge" style="background: #fee2e2; color: #ef4444; border:none;">${i18n('label_not_installed')}</span>` : ''}
                            </div>
                        </div>
                        <div style="display: flex; flex-direction: column; gap: 8px;">
                            <button type="button" class="btn-action ${btnClass}" onclick="controlDiscoveryService('${s.name}', '${btnAction}')" ${!s.installed ? 'disabled' : ''}>
                                ${btnText}
                            </button>
                            ${s.installed ? `
                                <button type="button" class="btn-action btn-outline" style="font-size: 0.75rem; padding: 4px;" onclick="controlDiscoveryService('${s.name}', 'restart')">
                                    ${i18n('btn_restart')}
                                </button>
                            ` : ''}
                        </div>
                    </div>
                </div>
            `;
        });
    } catch (e) { console.error(e); }
}

async function controlDiscoveryService(service, action) {
    try {
        const res = await fetch('/api/discovery/control', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ service, action })
        });
        if (res.ok) {
            loadDiscoveryManagement();
            loadDiscoveryStatus();
        } else {
            const err = await res.text();
            alert(i18n('error') + ': ' + err);
        }
    } catch (e) { console.error(e); }
}

async function checkADStatus() {
    try {
        const res = await fetch('/api/ad/status');
        const data = await res.json();
        const badge = document.getElementById('ad-status-badge');
        const infoBox = document.getElementById('ad-info-box');
        const reqBox = document.getElementById('ad-requirements-box');

        if (badge) {
            if (data.joined) {
                badge.innerText = i18n('label_joined');
                badge.className = 'badge online';
                badge.style.background = '';
                badge.style.color = '';
                if (reqBox) reqBox.style.display = 'none';
                runADHealthCheck(); // Автозапуск при входе в раздел
            } else {
                badge.innerText = i18n('label_not_joined');
                badge.className = 'badge offline';
                badge.style.background = '';
                badge.style.color = '';
                if (reqBox) reqBox.style.display = 'flex';
            }
        }

        const healthSec = document.getElementById('ad-health-section');
        if (healthSec) healthSec.style.display = 'block';

        if (infoBox) {
            // Показываем подробности (info) только если сервер В ДОМЕНЕ (чтобы видеть ошибки связи)
            // Или если это не стандартная ошибка отсутствия подключения
            if (data.joined && data.info) {
                infoBox.innerText = data.info;
                infoBox.style.display = 'block';
                infoBox.style.background = 'rgba(16, 185, 129, 0.05)';
                infoBox.style.color = '#065f46';
                infoBox.style.border = '1px solid rgba(16, 185, 129, 0.2)';
            } else if (!data.joined && data.info && data.info.includes('Join to domain is not valid')) {
                // Если просто не в домене — не показываем технический мусор
                infoBox.style.display = 'none';
            } else if (data.info) {
                // Если какая-то другая ошибка — показываем
                infoBox.innerText = data.info;
                infoBox.style.display = 'block';
                infoBox.style.background = 'rgba(239, 68, 68, 0.05)';
                infoBox.style.color = '#991b1b';
                infoBox.style.border = '1px solid rgba(239, 68, 68, 0.2)';
            } else {
                infoBox.style.display = 'none';
            }
        }
    } catch (e) { console.error(e); }
}

async function joinAD() {
    const realm = document.getElementById('ad-realm').value;
    const admin = document.getElementById('ad-admin-user').value;
    const pass = document.getElementById('ad-admin-pass').value;

    if (!realm || !admin || !pass) {
        alert(i18n('error_fill_all'));
        return;
    }

    if (!confirm(i18n('confirm_ad_join', { realm }))) return;

    const btn = event.target.closest('button');
    const originalContent = btn.innerHTML;
    btn.innerHTML = `<i data-lucide="loader-2" style="width:16px; animation: spin 1s linear infinite;"></i> ${i18n('label_executing')}`;
    btn.disabled = true;

    try {
        const res = await fetch('/api/ad/join', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ realm, admin, password: pass })
        });

        if (res.ok) {
            alert(i18n('msg_ad_join_success'));
            checkADStatus();
        } else {
            const error = await res.text();
            alert(i18n('error') + ': ' + error);
        }
    } catch (e) {
        alert(i18n('error_server_connection') + ': ' + e.message);
    } finally {
        btn.innerHTML = originalContent;
        btn.disabled = false;
        if (window.lucide) lucide.createIcons();
    }
}

async function runADHealthCheck() {
    const container = document.getElementById('ad-health-results');
    const lastUpdateEl = document.getElementById('ad-health-last-update');
    if (!container) return;

    // Временная индикация загрузки
    const btn = event?.target?.closest('button');
    if (btn) btn.classList.add('loading-spin');

    try {
        const res = await fetch('/api/ad/health');
        const data = await res.json();

        container.innerHTML = '';
        data.checks.forEach(check => {
            const colors = {
                'ok': { bg: 'rgba(16, 185, 129, 0.05)', text: '#065f46', border: 'rgba(16, 185, 129, 0.2)', icon: 'check-circle' },
                'warning': { bg: 'rgba(245, 158, 11, 0.05)', text: '#b45309', border: 'rgba(245, 158, 11, 0.2)', icon: 'alert-triangle' },
                'error': { bg: 'rgba(239, 68, 68, 0.05)', text: '#991b1b', border: 'rgba(239, 68, 68, 0.2)', icon: 'x-circle' }
            };
            const c = colors[check.status] || colors['error'];

            // Маппинг заголовков и сообщений с бэкенда
            const nameMap = {
                'Связь с контроллером': i18n('ad_check_conn'),
                'Синхронизация времени': i18n('ad_check_time'),
                'Доверительные отношения': i18n('ad_check_trust'),
                'Winbind RPC': i18n('ad_check_rpc'),
                'Kerberos Keytab': i18n('ad_check_keytab')
            };
            const msgMap = {
                'Время сервера совпадает с DC': i18n('ad_msg_time_ok'),
                'Не удалось проверить время через net ads': i18n('ad_msg_time_warn'),
                'Keytab файл присутствует и валиден': i18n('ad_msg_keytab_ok'),
                'Keytab не найден или не читается': i18n('ad_msg_keytab_err')
            };

            const localizedName = nameMap[check.name] || check.name;
            const localizedMsg = msgMap[check.message] || check.message;

            container.innerHTML += `
                <div style="padding: 1rem; background: ${c.bg}; border: 1px solid ${c.border}; border-radius: 12px; display: flex; align-items: flex-start; gap: 0.75rem;">
                    <i data-lucide="${c.icon}" style="color: ${c.text}; width: 18px; height: 18px; flex-shrink: 0; margin-top: 2px;"></i>
                    <div style="flex-grow: 1;">
                        <div style="display: flex; justify-content: space-between;">
                            <span style="font-weight: 700; font-size: 0.85rem; color: ${c.text};">${localizedName}</span>
                            <span style="font-size: 0.7rem; font-weight: 800; text-transform: uppercase; color: ${c.text}; opacity: 0.7;">${check.status}</span>
                        </div>
                        <p style="font-size: 0.75rem; color: ${c.text}; margin-top: 4px; opacity: 0.9; font-family: 'JetBrains Mono', monospace;">${localizedMsg}</p>
                    </div>
                </div>
            `;
        });

        if (lastUpdateEl) lastUpdateEl.innerText = i18n('label_last_check') + ': ' + data.last_update;
        if (window.lucide) lucide.createIcons();
    } catch (e) {
        console.error(e);
    } finally {
        if (btn) btn.classList.remove('loading-spin');
    }
}

