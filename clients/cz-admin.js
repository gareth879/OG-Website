// ============================================================
// OmniGrowth Client Zone — operator/admin console
// ============================================================
import {
  sb, $, $$, esc, toast, money, fmtDate, fmtWhen, fmtNum,
  INVOICE_PILL, TODO_PILL, TODO_LABEL, RESOURCE_META,
  requireSession, loadProfile, signOut, invoiceUrl,
} from './cz-lib.js?v=9';
import {
  loadBillingSettings, loadTemplate, saveTemplate, describePeriod,
  generateInvoice, generateMonthlyBatch, downloadPdfLocally, invoicesCsv, downloadCsv,
} from './cz-billing.js?v=9';
import { icon } from './cz-icons.js?v=9';
import { logo } from './cz-logos.js?v=9';

const state = {
  profile: null,
  clients: [],
  clientId: null,
  settings: null,
  resources: [],
  todos: [],
  invoices: [],
  metrics: [],
  threads: [],
  activeThread: null,
  messages: [],
  users: [],
  billing: null,
  template: null,
  integration: null,
  syncRuns: [],
};

const LS_KEY = 'cz-admin-client';

/* ============================================================
   BOOT
   ============================================================ */
(async function boot() {
  const session = await requireSession();
  if (!session) return;

  state.profile = await loadProfile();
  if (!state.profile || state.profile.role !== 'operator') {
    $('#boot').innerHTML =
      `<div class="empty"><div class="big">Operators only</div>
       <p>This console is restricted. <a href="index.html" style="color:var(--blue)">Go to the client zone →</a></p></div>`;
    return;
  }

  const { data: clients, error } = await sb.from('clients')
    .select('id,name,slug,status').order('name');
  if (error) { $('#boot').textContent = error.message; return; }
  state.clients = clients || [];

  if (!state.clients.length) {
    $('#boot').innerHTML = `<div class="empty"><div class="big">No clients yet</div>
      <p>Use the “+ Client” button above to create your first one.</p></div>`;
  }

  try { state.billing = await loadBillingSettings(); }
  catch (e) { toast('Could not load invoice details: ' + e.message); }

  renderClientPicker();
  wireUI();
  wireBilling();

  const saved = localStorage.getItem(LS_KEY);
  const first = state.clients.find((c) => c.id === saved) || state.clients[0];
  if (first) await selectClient(first.id);
  $('#boot').remove();
  $('#view-links').classList.add('active');
  subscribeRealtime();
})();

/* ============================================================
   CLIENT SELECTION
   ============================================================ */
function renderClientPicker() {
  $('#client-picker').innerHTML = state.clients.map((c) =>
    `<option value="${c.id}" ${c.id === state.clientId ? 'selected' : ''}>${esc(c.name)}${c.status !== 'active' ? ' (' + c.status + ')' : ''}</option>`).join('');
}

async function selectClient(id) {
  state.clientId = id;
  localStorage.setItem(LS_KEY, id);
  renderClientPicker();
  $('#link-preview').href = 'index.html?client=' + encodeURIComponent(id);
  await loadClientData();
  renderAll();
}

async function loadClientData() {
  const cid = state.clientId;
  const [settings, resources, todos, invoices, metrics, threads, users,
         integration, syncRuns] = await Promise.all([
    sb.from('cz_client_settings').select('*').eq('client_id', cid).maybeSingle(),
    sb.from('cz_resources').select('*').eq('client_id', cid).order('kind').order('sort_order'),
    sb.from('cz_todos').select('*').eq('client_id', cid).order('status').order('created_at'),
    sb.from('cz_invoices').select('*').eq('client_id', cid).order('issue_date', { ascending: false }),
    sb.from('cz_metrics').select('*').eq('client_id', cid).order('period_end', { ascending: false }).order('sort_order'),
    sb.from('cz_threads').select('*').eq('client_id', cid).order('last_message_at', { ascending: false }),
    sb.from('profiles').select('id,email,role,client_id').order('email'),
    sb.from('cz_integrations').select('*').eq('client_id', cid).maybeSingle(),
    sb.from('cz_sync_runs').select('*').eq('client_id', cid)
      .order('started_at', { ascending: false }).limit(8),
  ]);

  state.settings = settings.data;
  state.resources = resources.data || [];
  state.todos = todos.data || [];
  state.invoices = invoices.data || [];
  state.metrics = metrics.data || [];
  state.threads = threads.data || [];
  state.users = users.data || [];
  state.integration = integration.data;
  state.syncRuns = syncRuns.data || [];
  state.template = await loadTemplate(cid);
  state.activeThread = null;
  state.messages = [];
  if (state.threads.length) await openThread(state.threads[0].id, false);
}

function renderAll() {
  renderResources(); renderTodos(); renderInvoices(); renderMetrics();
  renderThreadList(); renderMessages(); renderSettings(); renderUsers(); renderBadges();
  renderGenForm(); renderBillingForm(); renderIntegrations(); renderGlance();
  hydrateIcons();
}

/* Any element carrying data-ico gets its glyph injected once. Re-rendered
   lists call this again; the svg check keeps it idempotent. */
function hydrateIcons(root = document) {
  root.querySelectorAll('[data-ico]').forEach((n) => {
    if (n.querySelector('svg')) return;
    const size = n.classList.contains('card-head') ? 20 : n.classList.contains('sm') ? 15 : 16;
    n.insertAdjacentHTML('afterbegin', icon(n.dataset.ico, size));
  });
}

/* What needs your attention on this client, before you go looking for it. */
function renderGlance() {
  const box = $('#glance');
  if (!state.clientId) { box.hidden = true; return; }

  const openTasks = state.todos.filter((t) => t.status !== 'done');
  const waiting = openTasks.filter((t) => t.owner === 'client').length;
  const drafts = state.invoices.filter((i) => i.status === 'draft').length;
  const unpaid = state.invoices.filter((i) => i.status === 'sent' || i.status === 'overdue');
  const overdue = state.invoices.filter((i) => i.status === 'overdue').length;
  const unpaidTotal = unpaid.reduce((n, i) => n + Number(i.amount_cents || 0), 0);
  const cur = unpaid[0]?.currency || 'USD';
  const period = state.metrics[0]?.period_end;

  const cell = (ico, tone, value, label, note, view) => `
    <button class="glance-cell" data-goto="${view}">
      <span class="glance-ico ${tone}" data-ico="${ico}"></span>
      <span class="glance-txt">
        <span class="glance-v">${esc(String(value))}</span>
        <span class="glance-k">${esc(label)}</span>
        <span class="glance-n">${esc(note)}</span>
      </span>
    </button>`;

  box.hidden = false;
  box.innerHTML =
    cell('tasks', 'amber', openTasks.length, 'Open tasks',
         waiting ? `${waiting} with the client` : 'none with the client', 'tasks') +
    cell('invoices', overdue ? 'red' : 'green', money(unpaidTotal, cur), 'Outstanding',
         overdue ? `${overdue} overdue` : `${unpaid.length} unpaid`, 'invoices') +
    cell('upload', drafts ? 'blue' : 'grey', drafts, 'Draft invoices',
         drafts ? 'not visible to client yet' : 'nothing pending', 'invoices') +
    cell('dashboard', period ? 'violet' : 'grey', state.metrics.length, 'Metrics on file',
         period ? `to ${fmtDate(period)}` : 'no reporting period yet', 'metrics');

  $$('#glance [data-goto]').forEach((b) => b.onclick = () => showView(b.dataset.goto));
  hydrateIcons(box);
}

/* ============================================================
   LINKS
   ============================================================ */
/* the same mark the client will see on their tile, so what you pick here is
   what they get — no guessing from the admin side */
function resGlyph(r) {
  const brand = r.kind === 'drive' ? 'drive' : r.kind === 'ghl' ? 'ghl' : null;
  if (brand) return `<span class="res-ico sm brand">${logo(brand)}</span>`;
  return `<span class="res-ico sm">${icon(RESOURCE_META[r.kind].icon, 18)}</span>`;
}

function renderResources() {
  const box = $('#res-list');
  if (!state.resources.length) {
    box.innerHTML = `<div class="empty" style="padding:36px"><p>No links added yet.</p></div>`;
    return;
  }
  box.innerHTML = state.resources.map((r) => `
    <div class="todo">
      <div class="todo-body">
        <div class="todo-title">${resGlyph(r)}${esc(r.label)}<span class="pill blue" style="margin-left:8px">${esc(RESOURCE_META[r.kind].title)}</span></div>
        <div class="todo-detail"><a href="${esc(r.url)}" target="_blank" rel="noopener" style="color:var(--blue)">${esc(r.url.slice(0, 60))}${r.url.length > 60 ? '…' : ''}</a></div>
        ${r.description ? `<div class="todo-detail">${esc(r.description)}</div>` : ''}
        <div class="todo-meta">
          <span class="pill ${r.is_active ? 'blue' : 'grey'}">${r.is_active ? 'Visible' : 'Hidden'}</span>
          <button class="btn ghost sm" data-ico="${r.is_active ? 'eyeoff' : 'eye'}" data-res-toggle="${r.id}">${r.is_active ? 'Hide' : 'Show'}</button>
          <button class="btn ghost sm del" data-ico="trash" data-res-del="${r.id}">Delete</button>
        </div>
      </div>
    </div>`).join('');

  $$('#res-list [data-res-toggle]').forEach((b) => b.onclick = async () => {
    const r = state.resources.find((x) => x.id === b.dataset.resToggle);
    const { error } = await sb.from('cz_resources').update({ is_active: !r.is_active }).eq('id', r.id);
    if (error) return toast(error.message);
    r.is_active = !r.is_active; renderResources();
  });
  $$('#res-list [data-res-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this link?')) return;
    const { error } = await sb.from('cz_resources').delete().eq('id', b.dataset.resDel);
    if (error) return toast(error.message);
    state.resources = state.resources.filter((x) => x.id !== b.dataset.resDel);
    renderResources(); toast('Link deleted');
  });
}

/* ============================================================
   TASKS
   ============================================================ */
function renderTodos() {
  const box = $('#todo-list');
  if (!state.todos.length) {
    box.innerHTML = `<div class="empty" style="padding:36px"><p>No tasks yet.</p></div>`;
    return;
  }
  box.innerHTML = state.todos.map((t) => `
    <div class="todo ${t.status === 'done' ? 'done' : ''}">
      <div class="todo-body">
        <div class="todo-title">${esc(t.title)}</div>
        ${t.detail ? `<div class="todo-detail">${esc(t.detail)}</div>` : ''}
        <div class="todo-meta">
          <span class="pill ${t.owner === 'client' ? 'amber' : 'blue'}">${t.owner === 'client' ? 'Client' : 'OmniGrowth'}</span>
          ${t.due_date ? `<span class="pill grey">Due ${fmtDate(t.due_date)}</span>` : ''}
          <select data-todo-status="${t.id}" class="mini-select" style="width:auto">
            ${Object.keys(TODO_LABEL).map((s) => `<option value="${s}" ${t.status === s ? 'selected' : ''}>${TODO_LABEL[s]}</option>`).join('')}
          </select>
          <button class="btn ghost sm del" data-ico="trash" data-todo-del="${t.id}">Delete</button>
        </div>
      </div>
    </div>`).join('');

  $$('#todo-list [data-todo-status]').forEach((s) => s.onchange = async () => {
    const id = s.dataset.todoStatus;
    const patch = { status: s.value, completed_at: s.value === 'done' ? new Date().toISOString() : null };
    const { error } = await sb.from('cz_todos').update(patch).eq('id', id);
    if (error) return toast(error.message);
    const t = state.todos.find((x) => x.id === id); Object.assign(t, patch);
    renderTodos();
  });
  $$('#todo-list [data-todo-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this task?')) return;
    const { error } = await sb.from('cz_todos').delete().eq('id', b.dataset.todoDel);
    if (error) return toast(error.message);
    state.todos = state.todos.filter((x) => x.id !== b.dataset.todoDel);
    renderTodos();
  });
}

/* ============================================================
   INVOICES
   ============================================================ */
function renderInvoices() {
  const box = $('#inv-list');
  if (!state.invoices.length) {
    box.innerHTML = `<div class="empty" style="padding:36px"><p>No invoices for this client yet.</p></div>`;
    return;
  }
  box.innerHTML = `
    <div class="table-wrap"><table><thead><tr>
      <th>Invoice</th><th>Issued</th><th>Due</th><th>Status</th><th class="num">Amount</th><th></th>
    </tr></thead><tbody>
      ${state.invoices.map((i) => `<tr>
        <td><strong>${esc(i.number)}</strong>${i.notes ? `<div class="todo-detail">${esc(i.notes)}</div>` : ''}</td>
        <td>${fmtDate(i.issue_date)}</td><td>${fmtDate(i.due_date)}</td>
        <td><select data-inv-status="${i.id}" class="mini-select" style="width:auto">
          ${['draft', 'sent', 'paid', 'overdue', 'void'].map((s) => `<option value="${s}" ${i.status === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select></td>
        <td class="num">${money(i.amount_cents, i.currency)}</td>
        <td class="num">
          ${i.pdf_path ? `<button class="btn ghost sm" data-ico="download" data-pdf="${esc(i.pdf_path)}">PDF</button>` : '<span class="pill grey">No file</span>'}
          <button class="btn ghost sm del" data-ico="trash" data-inv-del="${i.id}">Delete</button>
        </td>
      </tr>`).join('')}
    </tbody></table>`;

  $$('#inv-list [data-inv-status]').forEach((s) => s.onchange = async () => {
    const id = s.dataset.invStatus;
    const patch = { status: s.value, paid_at: s.value === 'paid' ? new Date().toISOString() : null };
    const { error } = await sb.from('cz_invoices').update(patch).eq('id', id);
    if (error) return toast(error.message);
    Object.assign(state.invoices.find((x) => x.id === id), patch);
    toast('Invoice updated');
  });
  $$('#inv-list [data-pdf]').forEach((b) => b.onclick = async () => {
    try { window.open(await invoiceUrl(b.dataset.pdf), '_blank'); }
    catch (e) { toast(e.message); }
  });
  $$('#inv-list [data-inv-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this invoice record?')) return;
    const inv = state.invoices.find((x) => x.id === b.dataset.invDel);
    if (inv?.pdf_path) await sb.storage.from('client-files').remove([inv.pdf_path]);
    const { error } = await sb.from('cz_invoices').delete().eq('id', b.dataset.invDel);
    if (error) return toast(error.message);
    state.invoices = state.invoices.filter((x) => x.id !== b.dataset.invDel);
    renderInvoices();
  });
}

/* ============================================================
   METRICS
   ============================================================ */
function renderMetrics() {
  const box = $('#metric-list');
  if (!state.metrics.length) {
    box.innerHTML = `<div class="empty" style="padding:36px"><p>No dashboard data yet.</p></div>`;
    return;
  }
  const periods = [...new Set(state.metrics.map((m) => `${m.period_start}|${m.period_end}`))];
  box.innerHTML = periods.map((p) => {
    const [start, end] = p.split('|');
    const items = state.metrics.filter((m) => m.period_start === start && m.period_end === end);
    return `<div style="margin-bottom:18px">
      <div class="col-title label">${fmtDate(start)} — ${fmtDate(end)}</div>
      <div class="table-wrap"><table><tbody>
        ${items.map((m) => `<tr>
          <td><span class="pill ${m.channel === 'meta' ? 'purple' : 'blue'}">${esc(m.channel)}</span></td>
          <td>${esc(m.label)}</td>
          <td class="num"><strong>${esc(fmtNum(m.value, m.unit))}</strong>${m.target ? ` <span style="color:var(--dimmer)">/ ${esc(fmtNum(m.target, m.unit))}</span>` : ''}</td>
          <td class="num"><button class="btn ghost sm" data-m-del="${m.id}">✕</button></td>
        </tr>`).join('')}
      </tbody></table></div></div>`;
  }).join('');

  $$('#metric-list [data-m-del]').forEach((b) => b.onclick = async () => {
    const { error } = await sb.from('cz_metrics').delete().eq('id', b.dataset.mDel);
    if (error) return toast(error.message);
    state.metrics = state.metrics.filter((x) => x.id !== b.dataset.mDel);
    renderMetrics();
  });
}

/* ============================================================
   MESSAGES
   ============================================================ */
function renderThreadList() {
  const list = $('#thread-list');
  if (!state.threads.length) {
    list.innerHTML = `<div class="empty" style="padding:24px"><p>No conversations.</p></div>`;
    return;
  }
  list.innerHTML = state.threads.map((t) => `
    <div class="thread-item ${t.id === state.activeThread ? 'active' : ''}" data-thread="${t.id}">
      <div class="t">${esc(t.subject)}</div>
      <div class="s">${fmtWhen(t.last_message_at)}</div>
    </div>`).join('');
  $$('#thread-list [data-thread]').forEach((n) => n.onclick = () => openThread(n.dataset.thread, true));
}

async function openThread(id, rerender = true) {
  state.activeThread = id;
  const { data } = await sb.from('cz_messages').select('*').eq('thread_id', id).order('created_at');
  state.messages = data || [];
  const unread = state.messages.filter((m) => !m.author_is_operator && !m.read_by_operator_at).map((m) => m.id);
  if (unread.length) {
    await sb.from('cz_messages').update({ read_by_operator_at: new Date().toISOString() }).in('id', unread);
    state.messages.forEach((m) => { if (unread.includes(m.id)) m.read_by_operator_at = new Date().toISOString(); });
  }
  if (rerender) { renderThreadList(); renderMessages(); renderBadges(); }
}

function renderMessages() {
  const box = $('#msg-scroll');
  if (!state.activeThread) {
    box.innerHTML = `<div class="empty"><div class="big">No conversation selected</div></div>`;
    return;
  }
  if (!state.messages.length) { box.innerHTML = `<div class="empty"><p>No messages yet.</p></div>`; return; }
  box.innerHTML = state.messages.map((m) => `
    <div class="bubble ${m.author_is_operator ? 'me' : 'them'}">
      ${esc(m.body).replace(/\n/g, '<br>')}
      <div class="meta">${esc(m.author_name || (m.author_is_operator ? 'OmniGrowth' : 'Client'))} · ${fmtWhen(m.created_at)}</div>
    </div>`).join('');
  box.scrollTop = box.scrollHeight;
}

function renderBadges() {
  const unread = state.messages.filter((m) => !m.author_is_operator && !m.read_by_operator_at).length;
  const d = $('#dot-msgs'); d.hidden = unread === 0; d.textContent = unread;
}

/* ============================================================
   SETTINGS & USERS
   ============================================================ */
function renderSettings() {
  $('#set-am').value = state.settings?.account_manager || '';
  $('#set-welcome').value = state.settings?.welcome_note || '';
}

function renderUsers() {
  const box = $('#user-list');
  if (!state.users.length) { box.innerHTML = `<div class="empty" style="padding:24px"><p>No users found.</p></div>`; return; }
  box.innerHTML = `<div class="table-wrap"><table><tbody>
    ${state.users.map((u) => `<tr>
      <td>${esc(u.email || u.id.slice(0, 8))}</td>
      <td><select data-u-role="${u.id}" class="mini-select" style="width:auto">
        <option value="client" ${u.role === 'client' ? 'selected' : ''}>Client</option>
        <option value="operator" ${u.role === 'operator' ? 'selected' : ''}>Operator</option>
      </select></td>
      <td><select data-u-client="${u.id}" class="mini-select" style="width:auto">
        <option value="">— no client —</option>
        ${state.clients.map((c) => `<option value="${c.id}" ${u.client_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
      </select></td>
    </tr>`).join('')}
  </tbody></table></div>`;

  const patch = async (id, body) => {
    const { error } = await sb.from('profiles').update(body).eq('id', id);
    if (error) return toast(error.message);
    Object.assign(state.users.find((u) => u.id === id), body);
    toast('Access updated');
  };
  $$('#user-list [data-u-role]').forEach((s) => s.onchange = () => patch(s.dataset.uRole, { role: s.value }));
  $$('#user-list [data-u-client]').forEach((s) => s.onchange = () => patch(s.dataset.uClient, { client_id: s.value || null }));
}

/* ============================================================
   UI WIRING
   ============================================================ */
/* ============================================================
   LIVE DATA (integrations)
   ============================================================ */
function renderIntegrations() {
  const it = state.integration || {};

  $('#ghl-loc').value = it.ghl_location_id || '';
  $('#ghl-on').checked = !!it.ghl_enabled;
  $('#meta-acct').value = it.meta_ad_account_id || '';
  $('#meta-on').checked = !!it.meta_enabled;
  $('#int-lookback').value = it.lookback_days || 30;

  // the token itself can never be read back — say so plainly
  const tokenState = (has) => has
    ? 'A token is saved. Type a new one to replace it.'
    : 'No token saved yet.';
  $('#ghl-token-state').textContent = tokenState(!!it.ghl_secret_id);
  $('#meta-token-state').textContent = tokenState(!!it.meta_secret_id);
  $('#ghl-token').value = '';
  $('#meta-token').value = '';

  const box = $('#int-status');
  if (!it.last_synced_at) {
    box.innerHTML = `<div class="notice">Nothing synced yet. Save a token, tick the box, then hit Sync now.</div>`;
  } else {
    const kind = it.last_status === 'ok' ? 'ok' : it.last_status === 'partial' ? 'warn' : 'err';
    const when = fmtWhen(it.last_synced_at);
    box.innerHTML = `<div class="notice ${kind}">Last synced ${esc(when)}${
      it.last_error ? ' — ' + esc(it.last_error) : ''}</div>`;
  }

  const log = $('#sync-log');
  if (!state.syncRuns.length) {
    log.innerHTML = `<p class="hint">No sync runs recorded for this client yet.</p>`;
  } else {
    log.innerHTML = `<div class="table-wrap"><table class="stack-table"><thead><tr>
        <th>When</th><th>Source</th><th>Result</th><th class="num">Rows</th></tr></thead><tbody>` +
      state.syncRuns.map((r) => `<tr>
        <td data-l="When">${esc(fmtWhen(r.started_at))}</td>
        <td data-l="Source">${r.provider === 'ghl' ? 'GoHighLevel' : 'Meta'}</td>
        <td data-l="Result"><span class="pill ${r.status === 'ok' ? 'blue' : 'red'}">${esc(r.status)}</span>
          ${r.detail ? `<div class="hint">${esc(r.detail)}</div>` : ''}</td>
        <td class="num" data-l="Rows">${r.rows_written}</td>
      </tr>`).join('') + '</tbody></table></div>';
  }
}

async function saveIntegration(provider) {
  const cid = state.clientId;
  const tokenEl = $(`#${provider}-token`);
  const token = tokenEl.value.trim();

  const row = { client_id: cid };
  if (provider === 'ghl') {
    row.ghl_location_id = $('#ghl-loc').value.trim() || null;
    row.ghl_enabled = $('#ghl-on').checked;
  } else {
    row.meta_ad_account_id = $('#meta-acct').value.trim().replace(/^act_/, '') || null;
    row.meta_enabled = $('#meta-on').checked;
  }

  const { error } = await sb.from('cz_integrations').upsert(row, { onConflict: 'client_id' });
  if (error) return toast(error.message);

  // the token goes through an RPC straight into Vault — it is never stored
  // in a table the browser can read back
  if (token) {
    const { error: e2 } = await sb.rpc('cz_set_integration_secret', {
      p_client: cid, p_provider: provider, p_secret: token,
    });
    if (e2) return toast(e2.message);
    tokenEl.value = '';
  }

  await refreshIntegration();
  toast(provider === 'ghl' ? 'GoHighLevel saved' : 'Meta saved');
}

async function refreshIntegration() {
  const [it, runs] = await Promise.all([
    sb.from('cz_integrations').select('*').eq('client_id', state.clientId).maybeSingle(),
    sb.from('cz_sync_runs').select('*').eq('client_id', state.clientId)
      .order('started_at', { ascending: false }).limit(8),
  ]);
  state.integration = it.data;
  state.syncRuns = runs.data || [];
  renderIntegrations();
  hydrateIcons($('#view-integrations'));
}

function wireIntegrations() {
  $('#form-ghl').onsubmit = (e) => { e.preventDefault(); saveIntegration('ghl'); };
  $('#form-meta').onsubmit = (e) => { e.preventDefault(); saveIntegration('meta'); };

  $('#form-lookback').onsubmit = async (e) => {
    e.preventDefault();
    const days = Number($('#int-lookback').value);
    if (!Number.isFinite(days) || days < 1 || days > 365) return toast('Pick between 1 and 365 days.');
    const { error } = await sb.from('cz_integrations')
      .upsert({ client_id: state.clientId, lookback_days: days }, { onConflict: 'client_id' });
    if (error) return toast(error.message);
    await refreshIntegration();
    toast('Sync window saved');
  };

  for (const provider of ['ghl', 'meta']) {
    $(`#btn-${provider}-clear`).onclick = async () => {
      const { error } = await sb.rpc('cz_clear_integration_secret', {
        p_client: state.clientId, p_provider: provider,
      });
      if (error) return toast(error.message);
      await refreshIntegration();
      toast('Token removed');
    };
  }

  $('#btn-sync').onclick = async () => {
    const btn = $('#btn-sync');
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = 'Syncing…';
    try {
      const { data, error } = await sb.functions.invoke('cz-sync', {
        body: { client_id: state.clientId },
      });
      if (error) throw error;
      const outcome = data?.results?.[state.clientId] || {};
      const bad = Object.entries(outcome).filter(([, v]) => String(v).startsWith('error'));
      toast(bad.length ? `Sync finished with problems — see the log` : 'Sync complete');
    } catch (e) {
      toast('Sync failed: ' + (e.message || e));
    }
    await loadClientData();
    renderAll();
    btn.disabled = false;
    btn.textContent = label;
    hydrateIcons();
  };
}

/* one path for changing view, shared by the tabs and the glance strip */
function showView(view) {
  const tab = $(`#tabs .tab[data-view="${view}"]`);
  const pane = $('#view-' + view);
  if (!tab || !pane) return;
  $$('#tabs .tab').forEach((t) => t.classList.remove('active'));
  $$('.view').forEach((v) => v.classList.remove('active'));
  tab.classList.add('active');
  pane.classList.add('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function wireUI() {
  $('#btn-signout').onclick = signOut;
  wireIntegrations();
  $('#client-picker').onchange = (e) => selectClient(e.target.value);

  hydrateIcons();

  $$('#tabs .tab').forEach((tab) => tab.onclick = () => showView(tab.dataset.view));

  /* ---- new client ---- */
  $('#btn-new-client').onclick = async () => {
    const name = prompt('Client name');
    if (!name) return;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const { data, error } = await sb.from('clients').insert({ name, slug }).select().single();
    if (error) return toast(error.message);
    state.clients.push(data);
    state.clients.sort((a, b) => a.name.localeCompare(b.name));
    await selectClient(data.id);
    toast('Client created');
  };

  /* ---- links ---- */
  $('#form-res').onsubmit = async (e) => {
    e.preventDefault();
    const row = {
      client_id: state.clientId,
      kind: $('#res-kind').value,
      label: $('#res-label').value.trim(),
      url: $('#res-url').value.trim(),
      description: $('#res-desc').value.trim() || null,
      sort_order: state.resources.length,
    };
    const { data, error } = await sb.from('cz_resources').insert(row).select().single();
    if (error) return toast(error.message);
    state.resources.push(data);
    e.target.reset(); renderResources(); toast('Link added');
  };

  /* ---- tasks ---- */
  $('#form-todo').onsubmit = async (e) => {
    e.preventDefault();
    const row = {
      client_id: state.clientId,
      title: $('#todo-title').value.trim(),
      detail: $('#todo-detail').value.trim() || null,
      owner: $('#todo-owner').value,
      due_date: $('#todo-due').value || null,
      sort_order: state.todos.length,
    };
    const { data, error } = await sb.from('cz_todos').insert(row).select().single();
    if (error) return toast(error.message);
    state.todos.unshift(data);
    e.target.reset(); renderTodos(); toast('Task added');
  };

  /* ---- invoices ---- */
  $('#inv-issue').valueAsDate = new Date();
  $('#form-inv').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#btn-inv'); btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const file = $('#inv-file').files[0];
      let pdfPath = null;
      if (file) {
        const safe = $('#inv-number').value.trim().replace(/[^a-zA-Z0-9._-]/g, '_');
        pdfPath = `${state.clientId}/invoices/${safe}.pdf`;
        const { error: upErr } = await sb.storage.from('client-files')
          .upload(pdfPath, file, { upsert: true, contentType: 'application/pdf' });
        if (upErr) throw upErr;
      }
      const row = {
        client_id: state.clientId,
        number: $('#inv-number').value.trim(),
        amount_cents: Math.round(parseFloat($('#inv-amount').value) * 100),
        currency: $('#inv-currency').value,
        issue_date: $('#inv-issue').value,
        due_date: $('#inv-due').value || null,
        status: $('#inv-status').value,
        notes: $('#inv-notes').value.trim() || null,
        pdf_path: pdfPath,
      };
      const { data, error } = await sb.from('cz_invoices')
        .upsert(row, { onConflict: 'client_id,number' }).select().single();
      if (error) throw error;
      const idx = state.invoices.findIndex((x) => x.id === data.id);
      if (idx >= 0) state.invoices[idx] = data; else state.invoices.unshift(data);
      e.target.reset(); $('#inv-issue').valueAsDate = new Date();
      renderInvoices(); toast('Invoice saved');
    } catch (err) {
      toast(err.message || 'Could not save the invoice');
    }
    btn.disabled = false; btn.textContent = 'Save invoice';
  };

  /* ---- metrics ---- */
  $('#form-metric').onsubmit = async (e) => {
    e.preventDefault();
    const row = {
      client_id: state.clientId,
      channel: $('#m-channel').value,
      metric_key: $('#m-key').value.trim(),
      label: $('#m-label').value.trim(),
      period_start: $('#m-start').value,
      period_end: $('#m-end').value,
      value: parseFloat($('#m-value').value),
      target: $('#m-target').value ? parseFloat($('#m-target').value) : null,
      unit: $('#m-unit').value.trim() || null,
      sort_order: state.metrics.length,
    };
    const { data, error } = await sb.from('cz_metrics')
      .upsert(row, { onConflict: 'client_id,channel,period_start,period_end,metric_key' })
      .select().single();
    if (error) return toast(error.message);
    const idx = state.metrics.findIndex((x) => x.id === data.id);
    if (idx >= 0) state.metrics[idx] = data; else state.metrics.unshift(data);
    renderMetrics(); toast('Metric saved');
  };

  /* ---- settings ---- */
  $('#form-settings').onsubmit = async (e) => {
    e.preventDefault();
    const row = {
      client_id: state.clientId,
      account_manager: $('#set-am').value.trim() || null,
      welcome_note: $('#set-welcome').value.trim() || null,
    };
    const { data, error } = await sb.from('cz_client_settings')
      .upsert(row, { onConflict: 'client_id' }).select().single();
    if (error) return toast(error.message);
    state.settings = data; toast('Settings saved');
  };

  /* ---- messages ---- */
  $('#btn-new-thread').onclick = async () => {
    const subject = prompt('Conversation subject');
    if (!subject) return;
    const { data, error } = await sb.from('cz_threads')
      .insert({ client_id: state.clientId, subject: subject.slice(0, 120) }).select().single();
    if (error) return toast(error.message);
    state.threads.unshift(data);
    await openThread(data.id, true);
  };

  const input = $('#msg-input');
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 160) + 'px';
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#composer').requestSubmit(); }
  });

  $('#composer').onsubmit = async (e) => {
    e.preventDefault();
    const body = input.value.trim();
    if (!body || !state.activeThread) return;
    $('#btn-send').disabled = true;
    const { data, error } = await sb.from('cz_messages').insert({
      thread_id: state.activeThread,
      client_id: state.clientId,
      author_id: state.profile.id,
      author_name: 'OmniGrowth',
      author_is_operator: true,
      body,
      read_by_operator_at: new Date().toISOString(),
    }).select().single();
    $('#btn-send').disabled = false;
    if (error) return toast(error.message);
    input.value = ''; input.style.height = 'auto';
    if (!state.messages.some((m) => m.id === data.id)) state.messages.push(data);
    renderMessages();
  };
}

/* ============================================================
   INVOICE GENERATION
   ============================================================ */
const thisPeriod = () => new Date().toISOString().slice(0, 7);
const centsOf = (v) => Math.round(parseFloat(v || '0') * 100) || 0;

function renderGenForm() {
  const t = state.template;
  const c = state.clients.find((x) => x.id === state.clientId);
  $('#gen-name').value = t?.bill_to_name || c?.name || '';
  $('#gen-address').value = t?.bill_to_address || '';
  $('#gen-currency').value = t?.currency || 'USD';
  $('#gen-amount').value = t ? (t.default_amount_cents / 100).toFixed(2) : '';
  $('#gen-recurring').checked = t ? !!t.is_recurring : true;
  if (!$('#gen-period').value) $('#gen-period').value = thisPeriod();
  if (!$('#gen-issue').value) $('#gen-issue').valueAsDate = new Date();
  syncDescription();
}

function currentTemplate() {
  return {
    client_id: state.clientId,
    bill_to_name: $('#gen-name').value.trim(),
    bill_to_address: $('#gen-address').value.trim() || null,
    currency: $('#gen-currency').value,
    default_amount_cents: centsOf($('#gen-amount').value),
    description_template: state.template?.description_template || '{MONTH} {YYYY}',
    is_recurring: $('#gen-recurring').checked,
  };
}

function syncDescription() {
  const period = $('#gen-period').value || thisPeriod();
  const auto = describePeriod(state.template, period);
  const box = $('#gen-desc');
  if (!box.value || box.dataset.auto === 'true') { box.value = auto; box.dataset.auto = 'true'; }
}

function renderBillingForm() {
  const b = state.billing;
  if (!b) return;
  const set = (id, v) => { const el = $(id); if (el) el.value = v ?? ''; };
  set('#bl-address', b.address_line); set('#bl-phone', b.phone); set('#bl-email', b.email);
  set('#bl-bank', b.bank_name); set('#bl-accname', b.account_name);
  set('#bl-accnum', b.account_number); set('#bl-swift', b.swift_code);
  set('#bl-terms', b.terms); set('#bl-next', b.next_invoice_number); set('#bl-overdue', b.overdue_after_days);
}

function draftInvoiceFromForm() {
  const period = $('#gen-period').value || thisPeriod();
  const issue = $('#gen-issue').value || new Date().toISOString().slice(0, 10);
  const desc = $('#gen-desc').value.trim() || describePeriod(state.template, period);
  const cents = centsOf($('#gen-amount').value);
  return {
    number: String(state.billing?.next_invoice_number ?? 0),
    issue_date: issue,
    currency: $('#gen-currency').value,
    bill_to_name: $('#gen-name').value.trim(),
    bill_to_address: $('#gen-address').value.trim(),
    line_items: [{ description: desc, amount_cents: cents }],
    amount_cents: cents,
  };
}

function wireBilling() {
  $('#gen-period').addEventListener('change', () => { $('#gen-desc').dataset.auto = 'true'; syncDescription(); });
  $('#gen-desc').addEventListener('input', () => { $('#gen-desc').dataset.auto = 'false'; });

  $('#btn-gen-save').onclick = async () => {
    try {
      state.template = await saveTemplate(currentTemplate());
      toast('Template saved');
    } catch (e) { toast(e.message); }
  };

  $('#btn-gen-preview').onclick = async () => {
    if (!state.billing) return toast('Invoice details have not loaded yet');
    try { await downloadPdfLocally(draftInvoiceFromForm(), state.billing); }
    catch (e) { toast('Preview failed: ' + e.message); }
  };

  $('#form-gen').onsubmit = async (e) => {
    e.preventDefault();
    if (!state.billing) return toast('Invoice details have not loaded yet');
    const btn = $('#btn-gen'); btn.disabled = true; btn.textContent = 'Generating…';
    try {
      const template = await saveTemplate(currentTemplate());
      state.template = template;
      const inv = await generateInvoice({
        clientId: state.clientId, template, settings: state.billing,
        period: $('#gen-period').value || thisPeriod(),
        issueDate: $('#gen-issue').value || undefined,
        amountCents: centsOf($('#gen-amount').value),
        description: $('#gen-desc').value.trim() || undefined,
      });
      state.invoices.unshift(inv);
      state.billing = await loadBillingSettings();
      renderInvoices(); renderBillingForm();
      toast(`Invoice ${inv.number} created as a draft`);
    } catch (err) { toast(err.message); }
    btn.disabled = false; btn.textContent = 'Generate invoice';
  };

  $('#btn-batch').onclick = async () => {
    if (!state.billing) return toast('Invoice details have not loaded yet');
    const period = $('#gen-period').value || thisPeriod();
    if (!confirm(`Generate draft invoices for every recurring client for ${period}?`)) return;
    const out = $('#batch-out');
    const nameOf = (id) => (state.clients.find((c) => c.id === id) || {}).name || id.slice(0, 8);
    const paint = (rows) => {
      out.innerHTML = rows.map((r) => `<div class="todo-detail">${esc(nameOf(r.client_id))} —
        ${r.number ? `<span class="pill green">created ${esc(r.number)}</span>`
          : r.skipped ? `<span class="pill grey">${esc(r.skipped)}</span>`
          : `<span class="pill red">${esc(r.error || 'failed')}</span>`}</div>`).join('');
    };
    out.innerHTML = '<div class="todo-detail">Working…</div>';
    try {
      const rows = await generateMonthlyBatch(period, state.billing, paint);
      paint(rows);
      state.billing = await loadBillingSettings();
      await loadClientData(); renderAll();
    } catch (e) { out.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; }
  };

  $('#btn-csv').onclick = async () => {
    try {
      const csv = await invoicesCsv(state.clients);
      downloadCsv(csv, `omnigrowth-invoices-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (e) { toast(e.message); }
  };

  $('#form-billing').onsubmit = async (e) => {
    e.preventDefault();
    const row = {
      id: true,
      address_line: $('#bl-address').value.trim(),
      phone: $('#bl-phone').value.trim(),
      email: $('#bl-email').value.trim(),
      bank_name: $('#bl-bank').value.trim(),
      account_name: $('#bl-accname').value.trim(),
      account_number: $('#bl-accnum').value.trim(),
      swift_code: $('#bl-swift').value.trim(),
      terms: $('#bl-terms').value.trim(),
      next_invoice_number: parseInt($('#bl-next').value, 10) || 1,
      overdue_after_days: parseInt($('#bl-overdue').value, 10) || 0,
    };
    const { data, error } = await sb.from('cz_billing_settings').upsert(row, { onConflict: 'id' }).select().single();
    if (error) return toast(error.message);
    state.billing = data;
    toast('Invoice details saved');
  };
}

/* ============================================================
   REALTIME
   ============================================================ */
function subscribeRealtime() {
  sb.channel('cz-admin')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'cz_messages' }, (payload) => {
      const m = payload.new;
      if (m.client_id !== state.clientId) {
        if (!m.author_is_operator) toast('New message from another client');
        return;
      }
      if (m.thread_id === state.activeThread && !state.messages.some((x) => x.id === m.id)) {
        state.messages.push(m); renderMessages();
      }
      const th = state.threads.find((t) => t.id === m.thread_id);
      if (th) { th.last_message_at = m.created_at; state.threads.sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at)); }
      renderThreadList(); renderBadges();
    })
    .subscribe();
}
