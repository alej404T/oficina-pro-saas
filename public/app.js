const app = document.querySelector('#app');

const state = {
  token: localStorage.getItem('oficina-token') || '',
  user: null,
  view: 'dashboard',
  data: { dashboard: {}, users: [], services: [], entries: [], workshops: [], logs: [] },
  loading: false
};

const labels = {
  dashboard: 'Painel',
  services: 'Servicos',
  time: 'Ponto',
  reports: 'Conferencia',
  team: 'Equipe',
  workshops: 'Oficinas',
  audit: 'Historico'
};

function money(value) {
  return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function dateTime(value) {
  return new Date(value).toLocaleString('pt-BR');
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {})
    }
  });
  if (res.status === 401) {
    localStorage.removeItem('oficina-token');
    state.token = '';
    state.user = null;
    render();
    throw new Error('Sessao expirada.');
  }
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) return res;
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || 'Algo deu errado.');
  return body;
}

function navItems() {
  const items = ['dashboard', 'services', 'time'];
  if (['admin', 'owner'].includes(state.user.role)) items.push('reports', 'team', 'audit');
  if (state.user.role === 'admin') items.push('workshops');
  return items;
}

function setView(view) {
  state.view = view;
  render();
  loadView();
}

async function loadView() {
  if (!state.user) return;
  try {
    const tasks = [api('/api/dashboard').then(d => (state.data.dashboard = d))];
    if (state.view === 'dashboard' || state.view === 'services') {
      tasks.push(api('/api/services').then(d => (state.data.services = d.services)));
      tasks.push(api('/api/users?role=mechanic').then(d => (state.data.users = d.users)));
    }
    if (state.view === 'time' || state.view === 'dashboard') tasks.push(api('/api/time-entries').then(d => (state.data.entries = d.entries)));
    if (state.view === 'team') tasks.push(api('/api/users').then(d => (state.data.users = d.users)));
    if (state.view === 'workshops') tasks.push(api('/api/workshops').then(d => (state.data.workshops = d.workshops)));
    if (state.view === 'audit') tasks.push(api('/api/audit').then(d => (state.data.logs = d.logs)));
    await Promise.all(tasks);
    render();
  } catch (err) {
    toast(err.message);
  }
}

function toast(msg) {
  const old = document.querySelector('.toast');
  if (old) old.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  Object.assign(el.style, {
    position: 'fixed', right: '16px', top: '16px', zIndex: 20, background: '#101820', color: '#fff',
    padding: '13px 16px', borderRadius: '8px', boxShadow: '0 12px 30px rgba(0,0,0,.22)', maxWidth: '320px'
  });
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function loginView() {
  app.innerHTML = `
    <section class="login-shell">
      <div class="login-art">
        <div class="login-badge">Salviano Motos</div>
        <h1>Oficina Pro</h1>
        <p>Servicos, comissoes, ponto e historico por placa em uma tela simples para vender para oficinas.</p>
        <div class="login-proof">
          <span>PDF profissional</span>
          <span>Comissao automatica</span>
          <span>Multi-oficina</span>
        </div>
      </div>
      <form class="login-panel" id="loginForm">
        <div>
          <h2>Entrar</h2>
          <p class="hint">Toque em um perfil de teste e entre sem digitar e-mail comprido.</p>
        </div>
        <div class="demo-logins">
          <button type="button" data-demo-login="dono">Dono</button>
          <button type="button" data-demo-login="daniel">Mecanico</button>
          <button type="button" data-demo-login="admin">Admin</button>
        </div>
        <label>Usuario ou e-mail <input name="email" autocomplete="username" value="dono" /></label>
        <label>Senha <input name="password" type="password" autocomplete="current-password" value="teste123" /></label>
        <button class="primary-action">Entrar no sistema</button>
        <div class="error" id="loginError"></div>
        <p class="hint">Acessos rapidos: <b>dono</b>, <b>daniel</b> ou <b>admin</b>. Senha: <b>teste123</b>.</p>
      </form>
    </section>
  `;
  document.querySelectorAll('[data-demo-login]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelector('[name="email"]').value = btn.dataset.demoLogin;
      document.querySelector('[name="password"]').value = 'teste123';
    });
  });
  document.querySelector('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const body = { email: form.get('email'), password: form.get('password') };
      const data = await api('/api/login', { method: 'POST', body: JSON.stringify(body) });
      state.token = data.token;
      state.user = data.user;
      localStorage.setItem('oficina-token', data.token);
      state.view = 'dashboard';
      render();
      loadView();
    } catch (err) {
      document.querySelector('#loginError').textContent = err.message;
    }
  });
}

function shell(content) {
  const nav = navItems().map(item => `<button class="${state.view === item ? 'active' : ''}" data-view="${item}">${labels[item]} <span>›</span></button>`).join('');
  app.innerHTML = `
    <section class="shell">
      <aside class="sidebar">
        <div class="brand"><b>Oficina Pro</b><span>${state.user.workshopName || 'Admin global'}</span><small>${roleName(state.user.role)}</small></div>
        <nav class="nav">${nav}</nav>
        <div class="userbox">
          <b>${state.user.name}</b>
          <span>${roleName(state.user.role)}</span>
          <button class="light" id="logoutBtn">Sair</button>
        </div>
      </aside>
      <section class="content">${content}</section>
      <nav class="mobile-tabs">${navItems().slice(0,5).map(item => `<button class="${state.view === item ? 'active' : ''}" data-view="${item}">${labels[item]}</button>`).join('')}</nav>
    </section>
  `;
  document.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));
  document.querySelector('#logoutBtn')?.addEventListener('click', logout);
}

function roleName(role) {
  return { admin: 'Admin geral', owner: 'Dono da oficina', mechanic: 'Mecanico' }[role] || role;
}

async function logout() {
  try { await api('/api/logout', { method: 'POST' }); } catch {}
  localStorage.removeItem('oficina-token');
  state.token = '';
  state.user = null;
  render();
}

function header(title, subtitle, action = '') {
  return `<div class="topbar"><div><h1>${title}</h1><p>${subtitle}</p></div><div class="actions">${action}</div></div>`;
}

function dashboard() {
  const d = state.data.dashboard || {};
  const recent = (state.data.services || []).slice(0, 6);
  const time = (state.data.entries || []).slice(0, 6);
  return `
    <section class="welcome-panel">
      <div>
        <span>${state.user.workshopName || 'Rede de oficinas'}</span>
        <h1>${state.user.role === 'mechanic' ? 'Bom trabalho, ' + state.user.name : 'Controle da oficina'}</h1>
        <p>${state.user.role === 'mechanic' ? 'Lance servicos, veja sua comissao e registre seu ponto em poucos toques.' : 'Acompanhe servicos, comissoes e equipe sem depender de papel ou planilha.'}</p>
      </div>
      <button class="warn" data-view="services">Novo servico</button>
    </section>
    <section class="stats">
      <div class="stat"><span>Servicos</span><b>${d.services || 0}</b></div>
      <div class="stat"><span>Mao de obra</span><b>${money(d.labor || 0)}</b></div>
      <div class="stat"><span>Comissoes</span><b>${money(d.commission || 0)}</b></div>
      <div class="stat"><span>Pessoas</span><b>${d.people || 0}</b></div>
      <div class="stat"><span>Pontos hoje</span><b>${d.timeToday || 0}</b></div>
    </section>
    <section class="grid-2">
      <div class="panel"><h2>Ultimos servicos</h2>${serviceTable(recent)}</div>
      <div class="panel"><h2>Ultimos pontos</h2>${timeTable(time)}</div>
    </section>
  `;
}

function services() {
  const mechanicOptions = mechanicsForForm().map(u => `<option value="${u.id}" data-commission="${Number(u.commission_percent || u.commissionPercent || 0)}">${u.name} - ${Number(u.commission_percent || u.commissionPercent || 0)}%</option>`).join('');
  const form = `
    <form class="panel" id="serviceForm">
      <div class="form-head">
        <h2>Novo servico</h2>
        <span>Comissao ao vivo</span>
      </div>
      <div class="grid-3">
        <label>Placa da moto <input name="plate" placeholder="ABC1D23" required /></label>
        <label>Ordem de servico <input name="serviceOrder" placeholder="Opcional" /></label>
        <label>Mecanico <select name="mechanicId" required>${mechanicOptions}</select></label>
      </div>
      <label>Valor da mao de obra <input name="laborValue" type="number" min="0" step="0.01" inputmode="decimal" placeholder="150,00" required /></label>
      <div class="quick-values" aria-label="Valores rapidos">
        <button type="button" data-labor-value="80">R$ 80</button>
        <button type="button" data-labor-value="120">R$ 120</button>
        <button type="button" data-labor-value="180">R$ 180</button>
        <button type="button" data-labor-value="250">R$ 250</button>
      </div>
      <div class="calc-box">
        <span>Comissao calculada automaticamente</span>
        <b id="commissionPreview">R$ 0,00</b>
      </div>
      <label>O que foi feito <textarea name="description" placeholder="Descreva o servico feito na moto" required></textarea></label>
      <button class="primary-action">Salvar servico</button>
    </form>
  `;
  return `
    ${header('Servicos', 'Registre o servico e veja a comissao antes de salvar. A OS pode ficar em branco.')}
    ${form}
    <div class="table-wrap">${serviceTable(state.data.services || [], true)}</div>
  `;
}

function mechanicsForForm() {
  if (state.user.role === 'mechanic') return (state.data.users || []).filter(u => u.id === state.user.id);
  return (state.data.users || []).filter(u => ['mechanic', 'owner'].includes(u.role));
}

function serviceTable(rows, full = false) {
  if (!rows.length) return '<div class="empty">Nenhum servico registrado ainda.</div>';
  return `
    <div class="service-cards">
      ${rows.map(r => `
        <article class="service-card">
          <div><span>Placa</span><b>${r.plate}</b></div>
          <div><span>Mecanico</span><b>${r.mechanic_name}</b></div>
          <div><span>Mao de obra</span><b>${money(r.labor_value)}</b></div>
          <div><span>Comissao</span><b class="commission">${money(r.commission_value || 0)}</b></div>
          ${full ? `<p>${escapeHtml(r.description)}</p><button class="light" data-pdf="${r.id}">Exportar PDF</button>` : ''}
        </article>
      `).join('')}
    </div>
    <table>
      <thead><tr><th>Data</th><th>Placa</th><th>OS</th><th>Mecanico</th><th>Valor</th><th>Comissao</th>${full ? '<th>Descricao</th><th>PDF</th>' : ''}</tr></thead>
      <tbody>${rows.map(r => `
        <tr>
          <td>${dateTime(r.created_at)}</td>
          <td><b>${r.plate}</b></td>
          <td>${r.service_order || 'Nao informada'}</td>
          <td>${r.mechanic_name}</td>
          <td class="money">${money(r.labor_value)}</td>
          <td class="commission">${money(r.commission_value || 0)}</td>
          ${full ? `<td>${escapeHtml(r.description)}</td><td><button class="light" data-pdf="${r.id}">Exportar PDF</button>${['admin','owner'].includes(state.user.role) ? `<button class="light" data-void="${r.id}">Cancelar</button>` : ''}</td>` : ''}
        </tr>`).join('')}</tbody>
    </table>
  `;
}

function time() {
  return `
    ${header('Ponto', 'Entrada e saida ficam no historico da oficina.', state.user.role !== 'admin' ? '<button class="warn" data-clock="in">Entrada</button><button class="secondary" data-clock="out">Saida</button>' : '')}
    <div class="table-wrap">${timeTable(state.data.entries || [])}</div>
  `;
}

function timeTable(rows) {
  if (!rows.length) return '<div class="empty">Nenhum ponto registrado ainda.</div>';
  return `
    <table>
      <thead><tr><th>Data</th><th>Funcionario</th><th>Tipo</th><th>Oficina</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${dateTime(r.created_at)}</td><td>${r.user_name}</td><td><span class="pill">${r.type === 'in' ? 'Entrada' : 'Saida'}</span></td><td>${r.workshop_name}</td></tr>`).join('')}</tbody>
    </table>
  `;
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function defaultReportDates() {
  const end = new Date();
  const start = new Date();
  start.setDate(end.getDate() - 6);
  return { start: isoDate(start), end: isoDate(end) };
}

function reports() {
  const dates = defaultReportDates();
  return `
    ${header('Conferencia', 'Exporte PDFs bonitos para fechar comissao semanal ou mensal.')}
    <section class="panel report-panel">
      <div class="form-head">
        <h2>Periodo da conferencia</h2>
        <span>Semanal por padrao</span>
      </div>
      <div class="grid-2">
        <label>Inicio <input id="reportStart" type="date" value="${dates.start}" /></label>
        <label>Fim <input id="reportEnd" type="date" value="${dates.end}" /></label>
      </div>
      <div class="quick-values">
        <button type="button" data-range="week">Ultimos 7 dias</button>
        <button type="button" data-range="month">Mes atual</button>
        <button type="button" data-report-type="services">PDF por servico feito</button>
        <button type="button" data-report-type="table">PDF tabela inteira</button>
      </div>
      <div class="calc-box">
        <span>Como usar</span>
        <b>Escolha o periodo e exporte</b>
        <p>Use "por servico feito" para conferir mecanico por mecanico. Use "tabela inteira" para imprimir tudo do periodo selecionado.</p>
      </div>
    </section>
  `;
}

function team() {
  const workshopField = state.user.role === 'admin'
    ? `<label>Oficina ID <input name="workshopId" placeholder="Cole o ID da oficina" required /></label>`
    : `<input type="hidden" name="workshopId" value="${state.user.workshopId}" />`;
  return `
    ${header('Equipe', 'Dono ve a propria equipe. Admin ve todos os usuarios.')}
    <form class="panel" id="userForm">
      <h2>Novo acesso</h2>
      <div class="grid-3">
        ${workshopField}
        <label>Nome <input name="name" required /></label>
        <label>E-mail <input name="email" type="email" required /></label>
      </div>
      <div class="grid-2">
        <label>Perfil <select name="role"><option value="mechanic">Mecanico</option>${state.user.role === 'admin' ? '<option value="owner">Dono</option>' : ''}</select></label>
        <label>Comissao (%) <input name="commissionPercent" type="number" min="0" max="100" step="0.01" value="40" required /></label>
      </div>
      <label>Senha inicial <input name="password" minlength="8" required /></label>
      <button>Cadastrar acesso</button>
    </form>
    <div class="table-wrap">${usersTable(state.data.users || [])}</div>
  `;
}

function usersTable(rows) {
  if (!rows.length) return '<div class="empty">Nenhum usuario.</div>';
  return `<table><thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Comissao</th><th>Oficina ID</th></tr></thead><tbody>${rows.map(u => `<tr><td>${u.name}</td><td>${u.email}</td><td>${roleName(u.role)}</td><td>${Number(u.commission_percent || 0)}%</td><td>${u.workshop_id || '-'}</td></tr>`).join('')}</tbody></table>`;
}

function workshops() {
  return `
    ${header('Oficinas', 'Cadastre novos clientes sem criar outro aplicativo.')}
    <form class="panel" id="workshopForm">
      <h2>Nova oficina cliente</h2>
      <div class="grid-2">
        <label>Nome da oficina <input name="name" required /></label>
        <label>CNPJ ou documento <input name="document" /></label>
      </div>
      <div class="grid-2">
        <label>Telefone <input name="phone" /></label>
        <label>Endereco <input name="address" /></label>
      </div>
      <button>Cadastrar oficina</button>
    </form>
    <div class="table-wrap">${workshopsTable(state.data.workshops || [])}</div>
  `;
}

function workshopsTable(rows) {
  if (!rows.length) return '<div class="empty">Nenhuma oficina cadastrada.</div>';
  return `<table><thead><tr><th>Oficina</th><th>ID para usuarios</th><th>Telefone</th><th>Endereco</th></tr></thead><tbody>${rows.map(w => `<tr><td><b>${w.name}</b></td><td>${w.id}</td><td>${w.phone || '-'}</td><td>${w.address || '-'}</td></tr>`).join('')}</tbody></table>`;
}

function audit() {
  const rows = state.data.logs || [];
  return `
    ${header('Historico', 'Auditoria de logins, cadastros, PDFs e pontos.')}
    <div class="table-wrap">
      ${rows.length ? `<table><thead><tr><th>Data</th><th>Usuario</th><th>Acao</th><th>Entidade</th><th>Oficina</th></tr></thead><tbody>${rows.map(l => `<tr><td>${dateTime(l.created_at)}</td><td>${l.user_name || '-'}</td><td>${l.action}</td><td>${l.entity}</td><td>${l.workshop_name || '-'}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Sem historico ainda.</div>'}
    </div>
  `;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function bindForms() {
  bindCommissionPreview();
  bindReportActions();
  document.querySelector('#serviceForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form.entries());
    try {
      await api('/api/services', { method: 'POST', body: JSON.stringify(body) });
      toast('Servico salvo.');
      event.currentTarget.reset();
      await loadView();
    } catch (err) { toast(err.message); }
  });
  document.querySelectorAll('[data-pdf]').forEach(btn => btn.addEventListener('click', () => {
    window.open(`/api/services/${btn.dataset.pdf}/pdf?token=${state.token}`, '_blank');
  }));
  document.querySelectorAll('[data-void]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Cancelar este servico do historico ativo? Ele fica registrado na auditoria.')) return;
    try {
      await api(`/api/services/${btn.dataset.void}/void`, { method: 'POST' });
      toast('Servico cancelado.');
      await loadView();
    } catch (err) { toast(err.message); }
  }));
  document.querySelectorAll('[data-clock]').forEach(btn => btn.addEventListener('click', async () => {
    try {
      await api('/api/time-entries', { method: 'POST', body: JSON.stringify({ type: btn.dataset.clock }) });
      toast(btn.dataset.clock === 'in' ? 'Entrada registrada.' : 'Saida registrada.');
      await loadView();
    } catch (err) { toast(err.message); }
  }));
  document.querySelector('#userForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api('/api/users', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget).entries())) });
      toast('Usuario cadastrado.');
      event.currentTarget.reset();
      await loadView();
    } catch (err) { toast(err.message); }
  });
  document.querySelector('#workshopForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api('/api/workshops', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget).entries())) });
      toast('Oficina cadastrada.');
      event.currentTarget.reset();
      await loadView();
    } catch (err) { toast(err.message); }
  });
}

function bindReportActions() {
  const startInput = document.querySelector('#reportStart');
  const endInput = document.querySelector('#reportEnd');
  if (!startInput || !endInput) return;
  document.querySelector('[data-range="week"]')?.addEventListener('click', () => {
    const dates = defaultReportDates();
    startInput.value = dates.start;
    endInput.value = dates.end;
  });
  document.querySelector('[data-range="month"]')?.addEventListener('click', () => {
    const now = new Date();
    startInput.value = isoDate(new Date(now.getFullYear(), now.getMonth(), 1));
    endInput.value = isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  });
  document.querySelectorAll('[data-report-type]').forEach(btn => btn.addEventListener('click', () => {
    const params = new URLSearchParams({ start: startInput.value, end: endInput.value, type: btn.dataset.reportType });
    window.open(`/api/reports/conference.pdf?${params.toString()}`, '_blank');
  }));
}

function bindCommissionPreview() {
  const form = document.querySelector('#serviceForm');
  if (!form) return;
  const input = form.querySelector('[name="laborValue"]');
  const select = form.querySelector('[name="mechanicId"]');
  const preview = form.querySelector('#commissionPreview');
  const update = () => {
    const value = Number(String(input.value || '0').replace(',', '.'));
    const percent = Number(select.selectedOptions[0]?.dataset.commission || 0);
    preview.textContent = money(value * percent / 100);
  };
  input.addEventListener('input', update);
  select.addEventListener('change', update);
  form.querySelectorAll('[data-labor-value]').forEach(btn => btn.addEventListener('click', () => {
    input.value = btn.dataset.laborValue;
    update();
    input.focus();
  }));
  update();
}

function render() {
  if (!state.user) return loginView();
  const views = { dashboard, services, time, reports, team, workshops, audit };
  shell(views[state.view]());
  bindForms();
}

async function boot() {
  if (!state.token) return render();
  try {
    const data = await api('/api/me');
    state.user = data.user;
    render();
    await loadView();
  } catch {
    render();
  }
}

boot();
