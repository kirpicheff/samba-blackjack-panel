async function loadFileManager(path = null) {
    if (path !== null) currentFMPath = path;
    const container = document.getElementById('fm-table-body');
    const pathEl = document.getElementById('fm-current-path');
    if (!container || !pathEl) return;

    // Рендерим хлебные крошки
    pathEl.innerHTML = '';
    const parts = currentFMPath.split('/').filter(p => p);

    // Корень
    const rootSpan = document.createElement('span');
    rootSpan.innerHTML = '<i data-lucide="hard-drive" style="width:12px; height:12px; vertical-align:middle; margin-right:4px;"></i> /';
    rootSpan.className = 'breadcrumb-item';
    rootSpan.onclick = () => loadFileManager('/');
    pathEl.appendChild(rootSpan);

    let accumulatedPath = '';
    parts.forEach((part, index) => {
        accumulatedPath += '/' + part;
        const sep = document.createElement('span');
        sep.innerText = ' › ';
        sep.style.opacity = '0.4';
        sep.style.margin = '0 4px';
        pathEl.appendChild(sep);

        const partSpan = document.createElement('span');
        partSpan.innerText = part;
        partSpan.className = 'breadcrumb-item';
        if (index === parts.length - 1) {
            partSpan.classList.add('active');
        } else {
            const targetPath = accumulatedPath;
            partSpan.onclick = () => loadFileManager(targetPath);
        }
        pathEl.appendChild(partSpan);
    });
    if (window.lucide) lucide.createIcons();

    try {
        const res = await fetch(`/api/files/list?path=${encodeURIComponent(currentFMPath)}`);
        if (!res.ok) throw new Error(await res.text());
        const files = await res.json();

        container.innerHTML = '';
        if (!files || files.length === 0) {
            container.innerHTML = `<tr><td colspan="4" style="text-align:center; padding: 2rem; color: var(--text-secondary); opacity: 0.5;">${i18n('fs_acl_empty') || 'No files found'}</td></tr>`;
            return;
        }

        files.forEach(f => {
            const icon = f.is_dir ? 'folder' : 'file';
            const size = f.is_dir ? '-' : formatBytes(f.size);
            const fullPath = (currentFMPath === '/' ? '' : currentFMPath) + '/' + f.name;

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td class="js-fm-name" style="${f.is_dir ? 'cursor:pointer; color: var(--accent-blue); font-weight:600;' : ''}">
                    <i data-lucide="${icon}" style="width:16px; vertical-align: middle; margin-right: 8px; opacity: 0.7;"></i>
                    ${escapeHtml(f.name)}
                </td>
                <td class="mono" style="font-size: 0.8rem;">${escapeHtml(size)}</td>
                <td class="mono" style="font-size: 0.8rem; color: var(--text-secondary);">${escapeHtml(f.mod_time)}</td>
                <td>
                    <button class="btn-action btn-outline js-fm-rename"><i data-lucide="edit-3" style="width:14px"></i></button>
                    <button class="btn-action btn-outline js-fm-perm" title="${escapeHtml(i18n('modal_tab_permissions'))}"><i data-lucide="shield" style="width:14px"></i></button>
                    <button class="btn-action btn-outline js-fm-del" style="color: #ef4444;"><i data-lucide="trash-2" style="width:14px"></i></button>
                </td>
            `;
            if (f.is_dir) {
                tr.querySelector('.js-fm-name').addEventListener('click', () => loadFileManager(fullPath.replace(/\\/g, '/')));
            }
            tr.querySelector('.js-fm-rename').addEventListener('click', () => fmRename(f.name));
            tr.querySelector('.js-fm-perm').addEventListener('click', () => openPathPermissionsFM(f.name));
            tr.querySelector('.js-fm-del').addEventListener('click', () => fmDelete(f.name));
            container.appendChild(tr);
        });
        if (window.lucide) lucide.createIcons();
    } catch (e) {
        container.innerHTML = `<tr><td colspan="4" style="text-align:center; padding: 2rem; color: #ef4444;">${i18n('fm_error_load')}: ${e.message}</td></tr>`;
    }
}

function fmGoUp() {
    if (currentFMPath === '/' || currentFMPath === '') return;
    const parts = currentFMPath.split('/').filter(p => p);
    parts.pop();
    currentFMPath = '/' + parts.join('/');
    if (currentFMPath === '') currentFMPath = '/';
    loadFileManager();
}

async function fmNewFolder() {
    const name = prompt(i18n('fm_new_folder_prompt'));
    if (!name) return;

    try {
        const res = await fetch('/api/files/mkdir', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: currentFMPath, name })
        });
        if (res.ok) loadFileManager();
        else alert(i18n('fm_error_mkdir') + ': ' + await res.text());
    } catch (e) { console.error(e); }
}

async function fmRename(oldName) {
    const newName = prompt(i18n('fm_rename_prompt', { name: oldName }), oldName);
    if (!newName || newName === oldName) return;

    try {
        const res = await fetch('/api/files/rename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: currentFMPath, old_name: oldName, new_name: newName })
        });
        if (res.ok) loadFileManager();
        else alert(i18n('fm_error_rename') + ': ' + await res.text());
    } catch (e) { console.error(e); }
}

async function fmDelete(name) {
    if (!confirm(i18n('fm_delete_confirm', { name }))) return;

    try {
        const res = await fetch('/api/files/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: currentFMPath, name })
        });
        if (res.ok) loadFileManager();
        else alert(i18n('fm_error_delete') + ': ' + await res.text());
    } catch (e) { console.error(e); }
}

function openPathPermissionsFM(name) {
    const fullPath = (currentFMPath.endsWith('/') ? currentFMPath : currentFMPath + '/') + name;
    openShareModal({ name: name, path: fullPath, params: {} });
    showModalTab('permissions');
}

