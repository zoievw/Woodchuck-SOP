// Private HR documents section (HR tab). The passcode is checked on the server (api/hr-docs.js).
let _hrPass = '';

function renderHrPrivate() {
  const box = document.getElementById('hr-private');
  if (box) box.style.display = activeRole === 'HR' ? '' : 'none';
}

function hrEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function hrShow(unlocked) {
  document.getElementById('hr-gate').style.display = unlocked ? 'none' : '';
  document.getElementById('hr-docs').style.display = unlocked ? '' : 'none';
  document.getElementById('hr-lock').style.display = unlocked ? '' : 'none';
}

function hrLock(message) {
  _hrPass = '';
  document.getElementById('hr-pass').value = '';
  document.getElementById('hr-list').innerHTML = '';
  document.getElementById('hr-msg').textContent = message || '';
  document.getElementById('hr-status').textContent = '';
  hrShow(false);
}

async function hrFetch(query, options) {
  const o = options || {};
  const r = await fetch('/api/hr-docs' + (query || ''), Object.assign({ cache: 'no-store' }, o, {
    headers: Object.assign({ 'X-Passcode': _hrPass }, o.headers || {})
  }));
  if (r.status === 401 || r.status === 429) {
    const d = await r.json().catch(() => ({}));
    hrLock(d.error || 'Incorrect passcode.');
    return null;
  }
  return r;
}

async function hrError(r) {
  const d = await r.json().catch(() => ({}));
  return d.error || ('Something went wrong (' + r.status + ').');
}

async function hrUnlock() {
  const pass = document.getElementById('hr-pass').value;
  const msg = document.getElementById('hr-msg');
  if (!pass) { msg.textContent = 'Enter the passcode.'; return; }
  msg.textContent = 'Checking…';
  _hrPass = pass;
  try {
    if (await hrLoad()) { msg.textContent = ''; hrShow(true); }
  } catch (e) {
    _hrPass = '';
    msg.textContent = 'Could not reach the server.';
  }
}

async function hrLoad() {
  const r = await hrFetch('');
  if (!r) return false;
  if (!r.ok) { const m = await hrError(r); hrLock(m); return false; }
  const { docs } = await r.json();
  const list = document.getElementById('hr-list');
  if (!docs.length) {
    list.innerHTML = '<div class="hr-empty">No documents yet. Use Upload document to add one.</div>';
    return true;
  }
  list.innerHTML = docs.map(d => {
    const kb = d.size >= 1048576 ? (d.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(d.size / 1024)) + ' KB';
    const when = d.uploaded ? new Date(d.uploaded).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    return `<div class="hr-row"><div class="hr-file"><div class="hr-name">📄 ${hrEsc(d.name)}</div><div class="hr-meta">${kb}${when ? ' · ' + when : ''}</div></div>
      <button class="admin-btn ghost" data-name="${hrEsc(d.name)}" onclick="hrDownload(this.dataset.name)">⬇ Download</button>
      <button class="admin-btn danger" data-name="${hrEsc(d.name)}" onclick="hrDelete(this.dataset.name)">Delete</button></div>`;
  }).join('');
  return true;
}

async function hrDownload(name) {
  const status = document.getElementById('hr-status');
  status.textContent = '';
  try {
    const r = await hrFetch('?file=' + encodeURIComponent(name));
    if (!r) return;
    if (!r.ok) { status.textContent = await hrError(r); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await r.blob());
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (e) { status.textContent = 'Could not reach the server.'; }
}

async function hrUpload(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  const status = document.getElementById('hr-status');
  if (file.size > 4 * 1024 * 1024) { status.textContent = 'That file is larger than 4 MB.'; return; }
  status.textContent = 'Uploading ' + file.name + '…';
  try {
    const r = await hrFetch('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
      body: file
    });
    if (!r) return;
    if (!r.ok) { status.textContent = await hrError(r); return; }
    status.textContent = '';
    await hrLoad();
  } catch (e) { status.textContent = 'Could not reach the server.'; }
}

async function hrDelete(name) {
  if (!confirm('Delete "' + name + '"? This cannot be undone.')) return;
  const status = document.getElementById('hr-status');
  try {
    const r = await hrFetch('?file=' + encodeURIComponent(name), { method: 'DELETE' });
    if (!r) return;
    if (!r.ok) { status.textContent = await hrError(r); return; }
    status.textContent = '';
    await hrLoad();
  } catch (e) { status.textContent = 'Could not reach the server.'; }
}

renderHrPrivate();
