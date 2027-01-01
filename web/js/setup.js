// Мастер первоначальной настройки Samba Blackjack Panel
let wizardStep = 1;
const WIZARD_TOTAL_STEPS = 4;
let wizardStatus = { default_password: false, server_ip: 'localhost', hostname: '' };

async function checkInitialSetup() {
    try {
        const res = await fetch('/api/setup/status');
        if (!res.ok) return;
        const data = await res.json();
        wizardStatus = data;
        if (!data.completed) {
            openSetupWizard(false);
        }
    } catch (e) {
        console.warn('Не удалось проверить статус мастера настройки:', e);
    }
}

async function openSetupWizard(forceRefresh = true) {
    const modal = document.getElementById('setup-wizard-modal');
    if (!modal) return;

    if (forceRefresh) {
        try {
            const res = await fetch('/api/setup/status');
            if (res.ok) wizardStatus = await res.json();
        } catch (e) { /* ignore */ }
    }

    const hint = document.getElementById('wizard-default-pass-hint');
    if (hint) {
        hint.style.display = wizardStatus.default_password ? 'block' : 'none';
    }

    const nbInput = document.getElementById('wizard-netbios');
    if (nbInput && !nbInput.value && wizardStatus.hostname) {
        nbInput.value = wizardStatus.hostname.toUpperCase();
    }

    wizardStep = 1;
    updateWizardStepUI();
    onWizardPresetChange();
    const resultBox = document.getElementById('wizard-result-box');
    if (resultBox) resultBox.style.display = 'none';
    const summaryBox = document.getElementById('wizard-summary-box');
    if (summaryBox) summaryBox.style.display = 'block';
    const footer = document.getElementById('wizard-footer');
    if (footer) footer.style.display = 'flex';
    const doneBtn = document.getElementById('wizard-done-btn');
    if (doneBtn) doneBtn.style.display = 'none';

    modal.style.display = 'block';
    if (window.lucide) lucide.createIcons();
}

function closeSetupWizard() {
    const modal = document.getElementById('setup-wizard-modal');
    if (modal) modal.style.display = 'none';
}

function updateWizardStepUI() {
    for (let i = 1; i <= WIZARD_TOTAL_STEPS; i++) {
        const panel = document.getElementById(`wizard-step-${i}`);
        if (panel) panel.style.display = i === wizardStep ? 'block' : 'none';
        const dot = document.getElementById(`wizard-dot-${i}`);
        if (dot) {
            dot.style.background = i <= wizardStep ? 'var(--accent-blue)' : 'var(--border-color)';
            dot.style.color = i <= wizardStep ? '#fff' : 'var(--text-secondary)';
        }
    }

    const prevBtn = document.getElementById('wizard-prev-btn');
    const nextBtn = document.getElementById('wizard-next-btn');
    const applyBtn = document.getElementById('wizard-apply-btn');

    if (prevBtn) prevBtn.style.visibility = wizardStep > 1 ? 'visible' : 'hidden';
    if (nextBtn) nextBtn.style.display = wizardStep < WIZARD_TOTAL_STEPS ? 'inline-flex' : 'none';
    if (applyBtn) applyBtn.style.display = wizardStep === WIZARD_TOTAL_STEPS ? 'inline-flex' : 'none';

    if (wizardStep === WIZARD_TOTAL_STEPS) {
        renderWizardSummary();
    }
}

function onWizardPresetChange() {
    const createEnabled = document.getElementById('wizard-create-share')?.checked ?? true;
    const shareFields = document.getElementById('wizard-share-fields');
    if (shareFields) shareFields.style.display = createEnabled ? 'block' : 'none';

    const preset = document.getElementById('wizard-preset')?.value || 'guest';
    const privBox = document.getElementById('wizard-private-user-fields');
    const roGuestBox = document.getElementById('wizard-ro-guest-field');
    const guestWarn = document.getElementById('wizard-guest-warning');

    if (privBox) privBox.style.display = preset === 'private' ? 'grid' : 'none';
    if (roGuestBox) roGuestBox.style.display = preset === 'readonly' ? 'block' : 'none';
    if (guestWarn) guestWarn.style.display = preset === 'guest' ? 'block' : 'none';
}

function wizardNextStep() {
    if (wizardStep === 1) {
        const pass = document.getElementById('wizard-admin-pass')?.value || '';
        const pass2 = document.getElementById('wizard-admin-pass-confirm')?.value || '';
        if (pass && pass.length < 6) {
            alert(i18n('wizard_err_pass_len'));
            return;
        }
        if (pass && pass !== pass2) {
            alert(i18n('wizard_err_pass_mismatch'));
            return;
        }
    }
    if (wizardStep === 3) {
        const createEnabled = document.getElementById('wizard-create-share')?.checked ?? true;
        if (createEnabled) {
            const name = (document.getElementById('wizard-share-name')?.value || '').trim();
            const path = (document.getElementById('wizard-share-path')?.value || '').trim();
            const preset = document.getElementById('wizard-preset')?.value || 'guest';
            if (!name || !path) {
                alert(i18n('wizard_err_share_fields'));
                return;
            }
            if (preset === 'private') {
                const u = (document.getElementById('wizard-samba-user')?.value || '').trim();
                const p = document.getElementById('wizard-samba-pass')?.value || '';
                if (!u || p.length < 6) {
                    alert(i18n('wizard_err_private_user'));
                    return;
                }
            }
        }
    }
    if (wizardStep < WIZARD_TOTAL_STEPS) {
        wizardStep++;
        updateWizardStepUI();
    }
}

function wizardPrevStep() {
    if (wizardStep > 1) {
        wizardStep--;
        updateWizardStepUI();
    }
}

function renderWizardSummary() {
    const box = document.getElementById('wizard-summary-box');
    if (!box) return;

    const passChanged = (document.getElementById('wizard-admin-pass')?.value || '').length > 0;
    const wg = (document.getElementById('wizard-workgroup')?.value || 'WORKGROUP').trim().toUpperCase();
    const nb = (document.getElementById('wizard-netbios')?.value || '').trim().toUpperCase();
    const wsdd = document.getElementById('wizard-wsdd')?.checked;
    const avahi = document.getElementById('wizard-avahi')?.checked;
    const createShare = document.getElementById('wizard-create-share')?.checked ?? true;
    const preset = document.getElementById('wizard-preset')?.value || 'guest';
    const shareName = (document.getElementById('wizard-share-name')?.value || '').trim();
    const sharePath = (document.getElementById('wizard-share-path')?.value || '').trim();
    const recycle = document.getElementById('wizard-recycle')?.checked;
    const sambaUser = (document.getElementById('wizard-samba-user')?.value || '').trim();

    const presetLabels = {
        guest: i18n('wizard_preset_sum_guest'),
        private: i18n('wizard_preset_sum_private', { user: sambaUser }),
        readonly: i18n('wizard_preset_sum_readonly')
    };

    const rows = [
        `<li>${escapeHtml(i18n('wizard_sum_pass'))}: <strong>${escapeHtml(passChanged ? i18n('wizard_sum_pass_changed') : i18n('wizard_sum_pass_unchanged'))}</strong></li>`,
        `<li>${escapeHtml(i18n('wizard_sum_wg'))}: <strong>${escapeHtml(wg)}</strong>${nb ? `, ${escapeHtml(i18n('wizard_sum_nb'))}: <strong>${escapeHtml(nb)}</strong>` : ''}</li>`,
        `<li>${escapeHtml(i18n('wizard_sum_discovery'))}: <strong>${escapeHtml([wsdd ? 'WSDD (Windows)' : '', avahi ? 'Avahi (macOS/Linux)' : ''].filter(Boolean).join(', ') || i18n('wizard_sum_discovery_off'))}</strong></li>`
    ];
    if (createShare) {
        rows.push(`<li>${escapeHtml(i18n('wizard_sum_share'))}: <strong>${escapeHtml(shareName)}</strong> (${escapeHtml(sharePath)})</li>`);
        rows.push(`<li>${escapeHtml(i18n('wizard_sum_mode'))}: <strong>${escapeHtml(presetLabels[preset] || preset)}</strong>${recycle ? `, ${escapeHtml(i18n('wizard_sum_recycle'))}` : ''}</li>`);
    } else {
        rows.push(`<li>${escapeHtml(i18n('wizard_sum_share'))}: <strong>${escapeHtml(i18n('wizard_sum_share_none'))}</strong></li>`);
    }
    box.innerHTML = `<ul style="margin:0; padding-left:1.25rem; line-height:1.9; font-size:0.9rem;">${rows.join('')}</ul>`;
}

async function skipSetupWizard() {
    try {
        await fetch('/api/setup/skip', { method: 'POST' });
    } catch (e) {
        console.warn('skipSetupWizard error:', e);
    }
    closeSetupWizard();
}

async function submitSetupWizard() {
    const applyBtn = document.getElementById('wizard-apply-btn');
    if (applyBtn) {
        applyBtn.disabled = true;
        applyBtn.innerText = i18n('wizard_btn_applying');
    }

    const payload = {
        new_admin_password: document.getElementById('wizard-admin-pass')?.value || '',
        workgroup: (document.getElementById('wizard-workgroup')?.value || '').trim(),
        netbios_name: (document.getElementById('wizard-netbios')?.value || '').trim(),
        enable_wsdd: !!document.getElementById('wizard-wsdd')?.checked,
        enable_avahi: !!document.getElementById('wizard-avahi')?.checked,
        share: {
            create: !!document.getElementById('wizard-create-share')?.checked,
            preset: document.getElementById('wizard-preset')?.value || 'guest',
            name: (document.getElementById('wizard-share-name')?.value || '').trim(),
            path: (document.getElementById('wizard-share-path')?.value || '').trim(),
            comment: (document.getElementById('wizard-share-comment')?.value || '').trim(),
            enable_recycle: !!document.getElementById('wizard-recycle')?.checked,
            readonly_guest: !!document.getElementById('wizard-ro-guest')?.checked
        },
        user: {
            username: (document.getElementById('wizard-samba-user')?.value || '').trim(),
            password: document.getElementById('wizard-samba-pass')?.value || ''
        }
    };

    try {
        const res = await fetch('/api/setup/complete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!res.ok) {
            const err = await res.text();
            alert(i18n('wizard_err_apply') + ': ' + err);
            return;
        }
        const data = await res.json();
        const summaryBox = document.getElementById('wizard-summary-box');
        const resultBox = document.getElementById('wizard-result-box');
        const footer = document.getElementById('wizard-footer');
        const doneBtn = document.getElementById('wizard-done-btn');

        if (summaryBox) summaryBox.style.display = 'none';
        if (footer) footer.style.display = 'none';
        if (doneBtn) doneBtn.style.display = 'inline-flex';
        if (resultBox) {
            const warnHtml = (data.warnings && data.warnings.length > 0)
                ? `<div style="margin-top:0.75rem; padding:0.75rem; border-radius:10px; background:rgba(245,158,11,0.12); color:#b45309; font-size:0.8rem;">
                    <strong>${escapeHtml(i18n('wizard_warnings_title'))}</strong><br>${data.warnings.map(w => escapeHtml(w)).join('<br>')}
                   </div>`
                : '';
            const linksHtml = data.windows_url
                ? `<div style="margin-top:0.75rem; font-size:0.85rem;">
                    <div>Windows: <code class="mono">${escapeHtml(data.windows_url)}</code></div>
                    <div style="margin-top:4px;">macOS / Linux: <code class="mono">${escapeHtml(data.macos_url)}</code></div>
                   </div>`
                : '';
            resultBox.innerHTML = `
                <div style="padding:1rem; border-radius:12px; background:rgba(16,185,129,0.1); color:#047857; font-size:0.9rem;">
                    <strong>${escapeHtml(i18n('wizard_done_title'))}</strong> ${escapeHtml(i18n('wizard_done_desc'))}
                    ${linksHtml}
                </div>
                ${warnHtml}
            `;
            resultBox.style.display = 'block';
        }
        loadShares();
        updateStatus();
    } catch (e) {
        alert(i18n('wizard_err_conn') + ': ' + e.message);
    } finally {
        if (applyBtn) {
            applyBtn.disabled = false;
            applyBtn.innerText = i18n('wizard_btn_apply');
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    setTimeout(checkInitialSetup, 400);
});

