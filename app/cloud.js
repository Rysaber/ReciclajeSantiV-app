'use strict';
const config = window.RECICLAJE_CLOUD;
let cloudSession = null;
let refreshing = null;

async function readResponse(response) {
  const body = await response.text();
  if (!response.ok) {
    let detail;
    try { detail = JSON.parse(body); } catch {}
    const error = new Error(detail?.message || detail?.msg || detail?.error_description || body || ('HTTP ' + response.status));
    error.status = response.status;
    throw error;
  }
  return body.trim() ? JSON.parse(body) : null;
}

async function authRequest(path, body, token) {
  const headers = {apikey: config.publishableKey, 'Content-Type': 'application/json'};
  if (token) headers.Authorization = 'Bearer ' + token;
  return readResponse(await fetch(config.url + '/auth/v1/' + path, {
    method: 'POST', headers, body: body && JSON.stringify(body)
  }));
}

function rememberSession(session) {
  cloudSession = session;
  if (session) sessionStorage.setItem('recCloudSession', JSON.stringify(session));
  else sessionStorage.removeItem('recCloudSession');
}

async function cloudRequest(path, options = {}, retry = true) {
  const session = cloudSession;
  if (!session) throw new Error('Inicia sesión de nuevo.');
  const response = await fetch(config.url + '/rest/v1/' + path, {
    ...options, headers: {
      apikey: config.publishableKey, Authorization: 'Bearer ' + session.access_token,
      'Content-Type': 'application/json', ...options.headers
    }
  });
  if (response.status === 401 && retry && session.refresh_token) {
    if (cloudSession === session) {
      refreshing ??= authRequest('token?grant_type=refresh_token', {refresh_token:session.refresh_token})
        .then(next => { if (cloudSession === session) rememberSession(next); })
        .finally(() => { refreshing = null; });
      await refreshing;
    }
    return cloudRequest(path, options, false);
  }
  return readResponse(response);
}

const rpc = (name, args) => cloudRequest('rpc/' + name, {method:'POST', body:JSON.stringify(args)});
const filterValue = value => encodeURIComponent(String(value));

// Un orden estable permite continuar incluso si el proyecto limita cada respuesta.
async function readRows(table, key = 'id', condition = '') {
  const result = [];
  let cursor = '';
  while (true) {
    const rows = await cloudRequest(table + '?select=*&order=' + key + '.asc&limit=500' + condition + cursor);
    if (!rows.length) return result;
    result.push(...rows);
    cursor = '&' + key + '=gt.' + filterValue(rows.at(-1)[key]);
  }
}

async function changeRow(table, key, previous, changes) {
  const path = previous ? table + '?' + key + '=eq.' + filterValue(previous[key]) : table;
  // La representación confirma que RLS permitió actualizar la fila solicitada.
  const rows = await cloudRequest(path, {
    method: previous ? 'PATCH' : 'POST', headers: {Prefer:'return=representation'}, body:JSON.stringify(changes)
  });
  if (Array.isArray(rows) && rows.length !== 1) throw new Error('La fila cambió o ya no está disponible.');
  return rows?.[0];
}
