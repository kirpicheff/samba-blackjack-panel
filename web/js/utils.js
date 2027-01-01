// Глобальный перехватчик fetch для защиты от CSRF (Double Submit Cookie)
const originalFetch = window.fetch;
window.fetch = function () {
    let [resource, config] = arguments;
    if (typeof resource === 'string' && resource.startsWith('/api/')) {
        config = config || {};
        config.headers = config.headers || {};

        const csrfToken = document.cookie.split('; ')
            .find(row => row.startsWith('csrf_token='))
            ?.split('=')[1];

        if (csrfToken) {
            if (config.headers instanceof Headers) {
                config.headers.set('X-CSRF-Token', csrfToken);
            } else {
                config.headers['X-CSRF-Token'] = csrfToken;
            }
        }
    }
    return originalFetch(resource, config);
};

let i18n_data = {};
let currentLang = localStorage.getItem('panel_lang') || 'ru';
let currentFMPath = '/';
let allSessions = [];
let allOpenFiles = [];

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function showToast(message) {
    const existing = document.getElementById('panel-toast');
    if (existing) existing.remove();
    const toast = document.createElement('div');
    toast.id = 'panel-toast';
    toast.innerText = String(message ?? '');
    toast.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:9999;background:#0f172a;color:#fff;padding:12px 18px;border-radius:12px;font-size:0.875rem;box-shadow:0 10px 25px rgba(0,0,0,0.25);';
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}

async function loadLanguage(lang) {
    if (i18n_data[lang]) return;
    try {
        const res = await fetch(`/locales/${lang}.json`);
        i18n_data[lang] = await res.json();
    } catch (e) {
        console.error(`Failed to load language: ${lang}`, e);
        i18n_data[lang] = i18n_data[lang] || {};
    }
}

function i18n(key, params = {}) {
    if (!i18n_data[currentLang]) return key;
    let text = i18n_data[currentLang][key] || key;
    for (const p in params) {
        text = text.replace(`{${p}}`, params[p]);
    }
    return text;
}

async function setLanguage(lang) {
    await loadLanguage(lang);
    currentLang = lang;
    localStorage.setItem('panel_lang', lang);
    updateStaticTranslations();

    // Подсветка кнопок переключения языка
    document.querySelectorAll('.lang-btn').forEach(btn => {
        const isMatch = btn.getAttribute('onclick').includes(`'${lang}'`);
        btn.style.background = isMatch ? 'rgba(255,255,255,0.2)' : 'transparent';
    });

    // Update titles and other dynamic parts
    const activeNav = document.querySelector('.nav-item.active');
    if (activeNav) {
        const tabMatch = activeNav.getAttribute('onclick').match(/'([^']+)'/);
        if (tabMatch) showTab(tabMatch[1], activeNav);
    }
    updateServiceStatus();
}

function updateStaticTranslations() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        el.innerText = i18n(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
        const key = el.getAttribute('data-i18n-placeholder');
        el.placeholder = i18n(key);
    });
    if (window.lucide) {
        lucide.createIcons();
    }
}

async function initI18n() {
    await loadLanguage(currentLang);
    updateStaticTranslations();
    // After loading i18n, we can initialize the rest
    updateStatus();
}


function formatBytes(bytes, decimals = 2) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

function closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.style.display = 'none';
}
