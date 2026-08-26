// ============================================================
// OmniGrowth Client Zone — client-facing app
// ============================================================
import {
  sb, $, $$, el, esc, toast, money, fmtDate, fmtWhen, fmtNum,
  INVOICE_PILL, TODO_PILL, TODO_LABEL, RESOURCE_META, RESOURCE_ORDER,
  requireSession, loadProfile, signOut, invoiceUrl,
} from './cz-lib.js?v=9';
import { icon } from './cz-icons.js?v=9';
import { logo } from './cz-logos.js?v=9';

const state = {
  profile: null,
  clientId: null,
  preview: false,   // an operator looking at a client's zone, read-only
  client: null,
  settings: null,
  resources: [],
  todos: [],
  invoices: [],
  metrics: [],
  threads: [],
  leads: [],
  activeThread: null,
  messages: [],
};

/* ============================================================
   BOOT
   ============================================================ */
(async function boot() {
  const session = await requireSession();
  if (!session) return;

  try {
    state.profile = await loadProfile();
  } catch (e) {
    fatal('We could not load your profile. ' + e.message);
    return;
  }

  if (!state.profile) { fatal('No profile is linked to this login yet. Contact your account manager.'); return; }

  const isOperator = state.profile.role === 'operator';
  if (isOperator) $('#link-admin').hidden = false;

  // ?client=<uuid> lets an operator look at exactly what that client sees.
  const wanted = new URLSearchParams(window.location.search).get('client');
  if (isOperator && wanted) {
    state.clientId = wanted;
    state.preview = true;
  } else {
    state.clientId = state.profile.client_id;
  }

  if (!state.clientId) {
    // Operators have no client of their own — send them straight to the console.
    if (isOperator) { window.location.replace('admin.html'); return; }
    fatal('Your login is not attached to a client account yet. Contact your account manager.');
    return;
  }

  await loadAll();
  $('#boot').remove();
  if (state.preview) showPreviewBar();
  renderAll();
  wireUI();
  subscribeRealtime();
})();

function showPreviewBar() {
  document.body.classList.add('is-preview');
  $('.shell').insertAdjacentHTML('afterbegin', `
    <div class="preview-bar">
      <strong>Preview</strong> — this is ${esc(state.client?.name || 'the client')}'s Client Zone
      exactly as they see it. Nothing you do here is saved.
      <a class="btn ghost sm" href="admin.html">← Back to admin</a>
    </div>`);
}

/* In preview an operator is looking, not acting — every write is a no-op so a
   stray click can't post a message or tick a task in the client's name. */
function blockedInPreview() {
  if (!state.preview) return false;
  toast('Preview only — sign in as the client to make changes here.');
  return true;
}

function fatal(msg) {
  $('#boot').innerHTML =
    `<div class="empty"><div class="big">Something's not right</div><p>${esc(msg)}</p>
     <p style="margin-top:18px"><button class="btn ghost sm" id="f-out">Sign out</button></p></div>`;
  $('#f-out').onclick = signOut;
}

/* ============================================================
   DATA
   ============================================================ */
async function loadAll() {
  const cid = state.clientId;
  const [client, settings, resources, todos, invoices, metrics, threads, leads] = await Promise.all([
    sb.from('clients').select('id,name,slug,status').eq('id', cid).maybeSingle(),
    sb.from('cz_client_settings').select('*').eq('client_id', cid).maybeSingle(),
    sb.from('cz_resources').select('*').eq('client_id', cid).order('kind').order('sort_order'),
    sb.from('cz_todos').select('*').eq('client_id', cid).order('status').order('sort_order').order('created_at'),
    sb.from('cz_invoices').select('*').eq('client_id', cid).order('issue_date', { ascending: false }),
    sb.from('cz_metrics').select('*').eq('client_id', cid).order('period_end', { ascending: false }).order('sort_order'),
    sb.from('cz_threads').select('*').eq('client_id', cid).order('last_message_at', { ascending: false }),
    sb.from('cz_leads').select('*').eq('client_id', cid)
      .order('external_created_at', { ascending: false }).limit(500),
  ]);

  state.client = client.data;
  state.settings = settings.data;
  state.resources = resources.data || [];
  state.todos = todos.data || [];
  state.invoices = invoices.data || [];
  state.metrics = metrics.data || [];
  state.threads = threads.data || [];
  state.leads = leads.data || [];

  if (state.threads.length) await openThread(state.threads[0].id, false);
}

/* ============================================================
   RENDER
   ============================================================ */
function renderAll() {
  $('#who-client').innerHTML = `<strong>${esc(state.client?.name || 'Client')}</strong>`;
  $('#who-email').textContent = state.profile.email || '';
  renderHome();
  renderDashboard();
  renderPipeline();
  renderTasks();
  renderInvoices();
  renderThreadList();
  renderMessages();
  renderBadges();
  $('#view-home').classList.add('active');
}

/* ---------- home ---------- */

/* Which brand mark, if any, belongs on a tile. The resource kind decides —
   a creatives folder that happens to live on Drive should still read as
   creatives — except that a Meta/Facebook report earns the Meta mark. */
function brandFor(kind, url) {
  if (kind === 'drive') return 'drive';
  if (kind === 'ghl') return 'ghl';
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* not a URL */ }
  if (/(^|\.)(facebook|meta|instagram)\.com$/.test(host)) return 'meta';
  return null;
}

/* a colour per resource kind, so a wall of tiles still reads as categories */
const KIND_TONE = {
  drive: '', ghl: '', creatives: 'violet', recordings: 'amber',
  report: 'green', other: 'blue',
};

function tile({ href, view, brand, ico, name, sub, badge, tone }) {
  const glyph = brand
    ? `<span class="tile-ico brand">${logo(brand)}</span>`
    : `<span class="tile-ico ${tone || ''}">${icon(ico, 30)}</span>`;
  const pill = badge ? `<span class="tile-badge">${esc(String(badge))}</span>` : '';
  const attrs = href
    ? `href="${esc(href)}" target="_blank" rel="noopener"`
    : `href="#" data-goto="${esc(view)}"`;
  return `<a class="tile" ${attrs}>
      ${pill}${glyph}
      <span class="tile-name">${esc(name)}</span>
      <span class="tile-sub">${esc(sub || '')}</span>
    </a>`;
}

function renderHome() {
  $('#home-title').textContent = (state.client?.name || 'WELCOME').toUpperCase();
  $('#home-sub').textContent = state.settings?.account_manager
    ? `Your account manager: ${state.settings.account_manager}`
    : 'Everything we are building for you, in one place.';

  $('#home-welcome').innerHTML = state.settings?.welcome_note
    ? `<div class="card welcome">${esc(state.settings.welcome_note).replace(/\n/g, '<br>')}</div>`
    : '';

  const open = state.todos.filter((t) => t.status !== 'done');
  const yours = open.filter((t) => t.owner === 'client').length;
  const unpaid = state.invoices.filter((i) => i.status === 'sent' || i.status === 'overdue');
  const unpaidTotal = unpaid.reduce((s, i) => s + Number(i.amount_cents || 0), 0);

  /* --- external links, brand-marked --- */
  const active = state.resources.filter((r) => r.is_active);
  const linkTiles = RESOURCE_ORDER.flatMap((kind) =>
    active.filter((r) => r.kind === kind).map((r) => tile({
      href: r.url,
      brand: brandFor(kind, r.url),
      ico: RESOURCE_META[kind].icon,
      tone: KIND_TONE[kind],
      name: r.label,
      sub: r.description || RESOURCE_META[kind].title,
    })),
  );

  /* --- the portal's own sections --- */
  const appTiles = [
    tile({ view: 'pipeline', ico: 'spark', tone: 'green', name: 'Pipeline',
           sub: state.leads.length
             ? `${state.leads.length} opportunit${state.leads.length === 1 ? 'y' : 'ies'}`
             : 'Nothing generated yet' }),
    tile({ view: 'dashboard', ico: 'dashboard', tone: 'violet', name: 'Performance',
           sub: state.metrics.length ? 'Latest campaign numbers' : 'Being set up' }),
    tile({ view: 'tasks', ico: 'tasks', tone: 'amber', name: 'To-Do List',
           sub: open.length ? `${open.length} still open` : 'Nothing outstanding',
           badge: yours || 0 }),
    tile({ view: 'invoices', ico: 'invoices', tone: 'blue', name: 'Invoices',
           sub: unpaid.length ? `${money(unpaidTotal, unpaid[0]?.currency || 'USD')} outstanding` : 'All settled',
           badge: unpaid.length || 0 }),
    tile({ view: 'messages', ico: 'messages', tone: 'violet', name: 'Messages',
           sub: state.threads.length
             ? `${state.threads.length} conversation${state.threads.length === 1 ? '' : 's'}`
             : 'Talk to us directly' }),
  ];

  const linksBlock = linkTiles.length
    ? `<h2 class="group-head">${icon('link', 20)}YOUR LINKS</h2>
       <div class="launcher">${linkTiles.join('')}</div>`
    : `<h2 class="group-head">${icon('link', 20)}YOUR LINKS</h2>
       <div class="empty sm"><div class="big">No links yet</div>
         <p>Your shared drive, creatives and recordings will appear here.</p></div>`;

  $('#home-resources').innerHTML = `
    ${linksBlock}
    <h2 class="group-head">${icon('home', 20)}YOUR PORTAL</h2>
    <div class="launcher">${appTiles.join('')}</div>`;

  $$('#home-resources [data-goto]').forEach((a) => {
    a.onclick = (e) => { e.preventDefault(); switchView(a.dataset.goto); };
  });
}

/* ---------- pipeline ---------- */
const WON = new Set(['won']);
const LOST = new Set(['lost', 'abandoned']);

function renderPipeline() {
  const body = $('#pipe-body');
  const leads = state.leads;

  if (!leads.length) {
    $('#pipe-sub').textContent = '';
    body.innerHTML = `<div class="empty"><div class="big">No opportunities yet</div>
      <p>As we generate and qualify leads for you, they will appear here with their stage and value.</p></div>`;
    return;
  }

  const open = leads.filter((l) => !WON.has(l.status) && !LOST.has(l.status));
  const won = leads.filter((l) => WON.has(l.status));
  const cur = leads.find((l) => l.currency)?.currency || 'USD';
  const sum = (rows) => rows.reduce((n, l) => n + Number(l.monetary_value || 0), 0);

  // only claim a refresh time if we actually have one
  const lastSync = leads.map((l) => l.synced_at).filter(Boolean).sort().at(-1);
  $('#pipe-sub').textContent =
    `${leads.length} opportunit${leads.length === 1 ? 'y' : 'ies'}`
    + (lastSync ? ` · updated ${fmtWhen(lastSync)}` : '');

  const stats = `
    <div class="grid c4" style="margin-bottom:24px">
      <div class="stat"><div class="k">Open</div><div class="v">${open.length}</div>
        <div class="sub">${money(sum(open) * 100, cur)} in play</div></div>
      <div class="stat"><div class="k">Won</div><div class="v">${won.length}</div>
        <div class="sub">${money(sum(won) * 100, cur)} closed</div></div>
      <div class="stat"><div class="k">Total generated</div><div class="v">${leads.length}</div>
        <div class="sub">all time in this window</div></div>
      <div class="stat"><div class="k">Average value</div>
        <div class="v">${money(leads.length ? (sum(leads) / leads.length) * 100 : 0, cur)}</div>
        <div class="sub">across every opportunity</div></div>
    </div>`;

  // group by stage, biggest stage first, so the shape of the funnel is visible
  const byStage = new Map();
  for (const l of leads) {
    const key = l.stage_name || 'Unsorted';
    if (!byStage.has(key)) byStage.set(key, []);
    byStage.get(key).push(l);
  }
  const stages = [...byStage.entries()].sort((a, b) => b[1].length - a[1].length);
  const widest = Math.max(...stages.map(([, rows]) => rows.length));

  const funnel = `
    <h2 class="group-head">${icon('dashboard', 20)}BY STAGE</h2>
    <div class="card" style="margin-bottom:24px">
      ${stages.map(([name, rows]) => `
        <div class="stage-row">
          <div class="stage-name">${esc(name)}</div>
          <div class="stage-bar"><i style="width:${Math.round((rows.length / widest) * 100)}%"></i></div>
          <div class="stage-n">${rows.length}</div>
          <div class="stage-v">${money(sum(rows) * 100, cur)}</div>
        </div>`).join('')}
    </div>`;

  const pill = (s) => WON.has(s) ? 'green' : LOST.has(s) ? 'grey' : 'blue';
  const list = `
    <h2 class="group-head">${icon('spark', 20)}OPPORTUNITIES</h2>
    <div class="card">
      <div class="table-wrap">
        <table class="stack-table">
          <thead><tr><th>Opportunity</th><th>Stage</th><th>Status</th>
            <th class="num">Value</th><th>Created</th></tr></thead>
          <tbody>
            ${leads.slice(0, 100).map((l) => `
              <tr>
                <td data-l="Opportunity"><strong>${esc(l.name)}</strong>
                  ${l.contact_name ? `<div class="sub-line">${esc(l.contact_name)}</div>` : ''}</td>
                <td data-l="Stage">${esc(l.stage_name || '—')}</td>
                <td data-l="Status"><span class="pill ${pill(l.status)}">${esc(l.status || 'open')}</span></td>
                <td class="num" data-l="Value">${money(Number(l.monetary_value || 0) * 100, l.currency || cur)}</td>
                <td data-l="Created">${l.external_created_at ? esc(fmtDate(l.external_created_at)) : '—'}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      ${leads.length > 100 ? `<p class="sub-line" style="margin-top:12px">Showing the 100 most recent of ${leads.length}.</p>` : ''}
    </div>`;

  body.innerHTML = stats + funnel + list;
}

/* ---------- dashboard ---------- */
function renderDashboard() {
  const body = $('#dash-body');
  if (!state.metrics.length) {
    $('#dash-period').textContent = '';
    body.innerHTML = `<div class="empty"><div class="big">Reporting is being set up</div>
      <p>Your email and Meta campaign numbers will appear here each reporting period.</p></div>`;
    return;
  }

  const latest = state.metrics[0].period_end;
  const current = state.metrics.filter((m) => m.period_end === latest);
  $('#dash-period').textContent =
    `${fmtDate(current[0].period_start)} — ${fmtDate(latest)}`;

  const groups = [
    ['email', 'Email campaigns', 'messages'],
    ['meta', 'Meta ads', 'dashboard'],
    ['other', 'Other', 'report'],
  ];

  body.innerHTML = groups.map(([channel, title, ico]) => {
    const items = current.filter((m) => m.channel === channel);
    if (!items.length) return '';
    return `
      <h2 class="group-head">${icon(ico, 20)}${esc(title.toUpperCase())}</h2>
      <div class="grid c4">
        ${items.map((m) => {
          const pct = m.target ? Math.min(100, (Number(m.value) / Number(m.target)) * 100) : null;
          return `<div class="stat">
            <div class="k">${esc(m.label)}</div>
            <div class="v">${esc(fmtNum(m.value, m.unit))}</div>
            ${pct !== null
              ? `<div class="sub">${Math.round(pct)}% of target ${esc(fmtNum(m.target, m.unit))}</div>
                 <div class="bar"><i style="width:${pct}%"></i></div>`
              : '<div class="sub">&nbsp;</div>'}
          </div>`;
        }).join('')}
      </div>`;
  }).join('');
}

/* ---------- tasks ---------- */
function renderTasks() {
  const cols = [
    ['omnigrowth', 'With OmniGrowth'],
    ['client', 'With you'],
  ];
  $('#tasks-body').innerHTML = cols.map(([owner, title]) => {
    const items = state.todos.filter((t) => t.owner === owner);
    const openCount = items.filter((t) => t.status !== 'done').length;
    return `<div>
      <div class="col-title label">${esc(title)} — ${openCount} open</div>
      ${items.length ? items.map((t) => todoRow(t, owner === 'client')).join('')
        : '<div class="empty" style="padding:30px"><p>Nothing here right now.</p></div>'}
    </div>`;
  }).join('');

  $$('#tasks-body .todo-check').forEach((btn) => {
    btn.onclick = () => toggleTodo(btn.dataset.id);
  });
}

function todoRow(t, editable) {
  const done = t.status === 'done';
  const overdue = t.due_date && !done && new Date(t.due_date) < new Date();
  return `
    <div class="todo ${done ? 'done' : ''}">
      <button class="todo-check ${done ? 'on' : ''}" data-id="${t.id}" ${editable ? '' : 'disabled'}
              title="${editable ? 'Mark complete' : 'Only OmniGrowth can update this item'}">✓</button>
      <div class="todo-body">
        <div class="todo-title">${esc(t.title)}</div>
        ${t.detail ? `<div class="todo-detail">${esc(t.detail)}</div>` : ''}
        <div class="todo-meta">
          <span class="pill ${TODO_PILL[t.status]}">${esc(TODO_LABEL[t.status])}</span>
          ${t.due_date ? `<span class="pill ${overdue ? 'red' : 'grey'}">Due ${fmtDate(t.due_date)}</span>` : ''}
        </div>
      </div>
    </div>`;
}

async function toggleTodo(id) {
  if (blockedInPreview()) return;
  const t = state.todos.find((x) => x.id === id);
  if (!t) return;
  const next = t.status === 'done' ? 'todo' : 'done';
  const { error } = await sb.from('cz_todos').update({ status: next }).eq('id', id);
  if (error) { toast('Could not update: ' + error.message); return; }
  t.status = next;
  renderTasks();
  renderBadges();
  renderHome();
}

/* ---------- invoices ---------- */
function renderInvoices() {
  const unpaid = state.invoices.filter((i) => i.status === 'sent' || i.status === 'overdue');
  const total = unpaid.reduce((s, i) => s + Number(i.amount_cents || 0), 0);
  $('#inv-outstanding').innerHTML = unpaid.length
    ? `<div class="stat" style="padding:14px 20px"><div class="k">Outstanding</div>
       <div class="v" style="font-size:30px">${money(total, unpaid[0].currency)}</div></div>`
    : '';

  if (!state.invoices.length) {
    $('#invoices-body').innerHTML =
      `<div class="empty"><div class="big">No invoices yet</div><p>Invoices we issue will appear here.</p></div>`;
    return;
  }

  $('#invoices-body').innerHTML = `
    <table class="stack-table">
      <thead><tr>
        <th>Invoice</th><th>Issued</th><th>Due</th><th>Status</th>
        <th class="num">Amount</th><th></th>
      </tr></thead>
      <tbody>
        ${state.invoices.map((i) => {
          const overdue = i.status === 'sent' && i.due_date && new Date(i.due_date) < new Date();
          const status = overdue ? 'overdue' : i.status;
          return `<tr>
            <td data-l="Invoice"><strong>${esc(i.number)}</strong>${i.notes ? `<div class="todo-detail">${esc(i.notes)}</div>` : ''}</td>
            <td data-l="Issued">${fmtDate(i.issue_date)}</td>
            <td data-l="Due">${fmtDate(i.due_date)}</td>
            <td data-l="Status"><span class="pill ${INVOICE_PILL[status]}">${esc(status)}</span></td>
            <td class="num" data-l="Amount">${money(i.amount_cents, i.currency)}</td>
            <td class="num">${i.pdf_path
              ? `<button class="btn ghost sm" data-pdf="${esc(i.pdf_path)}">PDF ↓</button>`
              : '<span class="pill grey">No file</span>'}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>`;

  $$('#invoices-body [data-pdf]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        window.open(await invoiceUrl(b.dataset.pdf), '_blank');
      } catch (e) { toast('Could not open the PDF: ' + e.message); }
      b.disabled = false;
    };
  });
}

/* ---------- messages ---------- */
function renderThreadList() {
  const list = $('#thread-list');
  if (!state.threads.length) {
    list.innerHTML = `<div class="empty" style="padding:24px"><p>No conversations yet.</p></div>`;
    return;
  }
  list.innerHTML = state.threads.map((t) => `
    <div class="thread-item ${t.id === state.activeThread ? 'active' : ''}" data-thread="${t.id}">
      <div class="t">${esc(t.subject)}</div>
      <div class="s">${fmtWhen(t.last_message_at)}</div>
    </div>`).join('');
  $$('#thread-list [data-thread]').forEach((n) => {
    n.onclick = () => openThread(n.dataset.thread, true);
  });
}

async function openThread(id, rerender = true) {
  state.activeThread = id;
  const { data, error } = await sb.from('cz_messages')
    .select('*').eq('thread_id', id).order('created_at');
  if (error) { toast(error.message); return; }
  state.messages = data || [];
  markRead();
  if (rerender) { renderThreadList(); renderMessages(); renderBadges(); }
}

function renderMessages() {
  const box = $('#msg-scroll');
  if (!state.activeThread) {
    box.innerHTML = `<div class="empty"><div class="big">Start a conversation</div>
      <p>Click “New conversation” to send us a message.</p></div>`;
    return;
  }
  if (!state.messages.length) {
    box.innerHTML = `<div class="empty"><p>No messages yet — say hello.</p></div>`;
    return;
  }
  box.innerHTML = state.messages.map((m) => `
    <div class="bubble ${m.author_id === state.profile.id ? 'me' : 'them'}">
      ${esc(m.body).replace(/\n/g, '<br>')}
      <div class="meta">${esc(m.author_name || (m.author_is_operator ? 'OmniGrowth' : 'You'))} · ${fmtWhen(m.created_at)}</div>
    </div>`).join('');
  box.scrollTop = box.scrollHeight;
}

async function markRead() {
  if (state.preview) return;
  const unread = state.messages.filter((m) => m.author_is_operator && !m.read_by_client_at).map((m) => m.id);
  if (!unread.length) return;
  await sb.from('cz_messages').update({ read_by_client_at: new Date().toISOString() }).in('id', unread);
  state.messages.forEach((m) => { if (unread.includes(m.id)) m.read_by_client_at = new Date().toISOString(); });
}

function renderBadges() {
  const openMine = state.todos.filter((t) => t.owner === 'client' && t.status !== 'done').length;
  const dt = $('#dot-tasks');
  dt.hidden = openMine === 0; dt.textContent = openMine;

  const unread = state.messages.filter((m) => m.author_is_operator && !m.read_by_client_at).length;
  const dm = $('#dot-msgs');
  dm.hidden = unread === 0; dm.textContent = unread;
}

/* ============================================================
   UI WIRING
   ============================================================ */
/* Single place that changes what the user is looking at — the tabs and the
   launcher tiles both go through here so they can never disagree. */
function switchView(view) {
  const tab = $(`#tabs .tab[data-view="${view}"]`);
  const pane = $('#view-' + view);
  if (!tab || !pane) return;
  $$('#tabs .tab').forEach((t) => t.classList.remove('active'));
  $$('.view').forEach((v) => v.classList.remove('active'));
  tab.classList.add('active');
  pane.classList.add('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (view === 'messages') markRead().then(renderBadges);
}

function wireUI() {
  $('#btn-signout').onclick = signOut;

  $$('#tabs .tab[data-ico]').forEach((tab) => {
    if (!tab.querySelector('svg')) tab.insertAdjacentHTML('afterbegin', icon(tab.dataset.ico, 17));
  });

  $$('#tabs .tab').forEach((tab) => {
    tab.onclick = () => switchView(tab.dataset.view);
  });

  $('#btn-new-thread').onclick = async () => {
    if (blockedInPreview()) return;
    const subject = prompt('What is this conversation about?');
    if (!subject) return;
    const { data, error } = await sb.from('cz_threads')
      .insert({ client_id: state.clientId, subject: subject.slice(0, 120) })
      .select().single();
    if (error) { toast(error.message); return; }
    state.threads.unshift(data);
    await openThread(data.id, true);
    $('#msg-input').focus();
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
    if (!body) return;
    if (blockedInPreview()) return;
    if (!state.activeThread) { toast('Start a conversation first.'); return; }
    $('#btn-send').disabled = true;
    const { data, error } = await sb.from('cz_messages').insert({
      thread_id: state.activeThread,
      client_id: state.clientId,
      author_id: state.profile.id,
      author_name: state.profile.email,
      author_is_operator: false,
      body,
    }).select().single();
    $('#btn-send').disabled = false;
    if (error) { toast(error.message); return; }
    input.value = ''; input.style.height = 'auto';
    if (!state.messages.some((m) => m.id === data.id)) state.messages.push(data);
    renderMessages();
  };
}

/* ============================================================
   REALTIME
   ============================================================ */
function subscribeRealtime() {
  sb.channel('cz-client-' + state.clientId)
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'cz_messages', filter: `client_id=eq.${state.clientId}` },
      (payload) => {
        const m = payload.new;
        if (m.thread_id === state.activeThread) {
          if (!state.messages.some((x) => x.id === m.id)) state.messages.push(m);
          renderMessages();
          markRead();
        }
        const th = state.threads.find((t) => t.id === m.thread_id);
        if (th) { th.last_message_at = m.created_at; state.threads.sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at)); }
        renderThreadList();
        renderBadges();
      })
    .on('postgres_changes',
      { event: '*', schema: 'public', table: 'cz_todos', filter: `client_id=eq.${state.clientId}` },
      async () => {
        const { data } = await sb.from('cz_todos').select('*')
          .eq('client_id', state.clientId)
          .order('status').order('sort_order').order('created_at');
        state.todos = data || [];
        renderTasks(); renderBadges(); renderHome();
      })
    .subscribe();
}
