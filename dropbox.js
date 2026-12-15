/* dropbox.js — acceso a Dropbox desde el navegador (OAuth2 PKCE, sin servidor ni secretos). */
(function (root) {
  'use strict';
  const LS = {
    get: k => { try { return localStorage.getItem('dineros.' + k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem('dineros.' + k, v); } catch (e) { /* ignorar */ } },
    del: k => { try { localStorage.removeItem('dineros.' + k); } catch (e) { /* ignorar */ } },
  };

  class DbxError extends Error { constructor(msg, code) { super(msg); this.code = code; } }

  const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const randomString = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  async function sha256(s) { return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); }
  // Cabecera Dropbox-API-Arg: JSON con caracteres no ASCII escapados
  const apiArg = o => JSON.stringify(o).replace(/[\u007f-￿]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));

  const Dbx = {
    config() { return { key: LS.get('appkey') || '', path: LS.get('path') || '/Dineros.xlsx' }; },
    saveConfig(key, path) {
      LS.set('appkey', key.trim());
      path = path.trim().replace(/\\/g, '/'); if (!path.startsWith('/')) path = '/' + path;
      LS.set('path', path);
    },
    isConnected() { return !!LS.get('refresh'); },
    disconnect() { ['refresh', 'access', 'expires', 'verifier'].forEach(LS.del); },

    /** Paso 1: abre Dropbox para autorizar. Dropbox mostrará un código para copiar. */
    async startAuth() {
      const { key } = this.config();
      if (!key) throw new DbxError('Falta la App key de Dropbox');
      const verifier = randomString(48);
      LS.set('verifier', verifier);
      const challenge = b64url(await sha256(verifier));
      const url = 'https://www.dropbox.com/oauth2/authorize?' + new URLSearchParams({
        client_id: key, response_type: 'code', code_challenge: challenge,
        code_challenge_method: 'S256', token_access_type: 'offline',
      });
      return url;
    },
    /** Paso 2: canjea el código pegado por los tokens. */
    async finishAuth(code) {
      const { key } = this.config();
      const verifier = LS.get('verifier');
      if (!verifier) throw new DbxError('Empieza de nuevo la conexión (se perdió el paso anterior).');
      const r = await this._token({ grant_type: 'authorization_code', code: code.trim(), code_verifier: verifier, client_id: key });
      LS.set('refresh', r.refresh_token); this._store(r); LS.del('verifier');
    },
    _store(r) { LS.set('access', r.access_token); LS.set('expires', String(Date.now() + (r.expires_in - 60) * 1000)); },
    async _token(params) {
      const res = await fetch('https://api.dropboxapi.com/oauth2/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new DbxError(j.error_description || j.error || 'No se pudo conectar con Dropbox', res.status);
      return j;
    },
    async _access() {
      if (!this.isConnected()) throw new DbxError('No conectado', 'noauth');
      if (LS.get('access') && Number(LS.get('expires')) > Date.now()) return LS.get('access');
      try {
        const r = await this._token({ grant_type: 'refresh_token', refresh_token: LS.get('refresh'), client_id: this.config().key });
        this._store(r); return r.access_token;
      } catch (e) { if (e.code === 400 || e.code === 401) { this.disconnect(); throw new DbxError('La sesión de Dropbox caducó. Vuelve a conectar.', 'noauth'); } throw e; }
    },
    async _rpc(endpoint, body) {
      const token = await this._access();
      const res = await fetch('https://api.dropboxapi.com/2/' + endpoint, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!res.ok) { const t = await res.text(); throw new DbxError(this._msg(t, res.status), res.status); }
      const t = await res.text(); return t ? JSON.parse(t) : {};
    },
    _msg(t, status) {
      if (/not_found/.test(t)) return 'No encuentro el archivo en Dropbox. Revisa la ruta en Ajustes.';
      if (/insufficient_scope|missing_scope/.test(t)) return 'La app de Dropbox no tiene permisos suficientes (files.metadata.read, files.content.read y files.content.write).';
      if (status === 401) return 'La sesión de Dropbox no es válida. Vuelve a conectar.';
      return 'Error de Dropbox (' + status + '): ' + t.slice(0, 200);
    },

    async meta() { return this._rpc('files/get_metadata', { path: this.config().path }); },

    /** Descarga la versión actual y devuelve {buffer, rev}. */
    async download() {
      const m = await this.meta();
      const token = await this._access();
      const res = await fetch('https://content.dropboxapi.com/2/files/download', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Dropbox-API-Arg': apiArg({ path: 'rev:' + m.rev }) },
      });
      if (!res.ok) throw new DbxError(this._msg(await res.text(), res.status), res.status);
      return { buffer: await res.arrayBuffer(), rev: m.rev, modified: m.server_modified };
    },

    /** Sube el archivo solo si nadie lo ha cambiado desde `rev`. Devuelve los metadatos nuevos. */
    async upload(bytes, rev) {
      const { path } = this.config();
      const cur = await this.meta();
      if (cur.rev !== rev) throw new DbxError('El Excel ha cambiado en Dropbox desde que lo abriste (¿lo editaste en el PC?). Recarga los datos e inténtalo de nuevo.', 'conflict');
      const token = await this._access();
      const res = await fetch('https://content.dropboxapi.com/2/files/upload', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': apiArg({ path, mode: { '.tag': 'update', update: rev }, autorename: false, mute: true }),
        },
        body: bytes,
      });
      if (!res.ok) throw new DbxError(this._msg(await res.text(), res.status), res.status);
      return res.json();
    },

    /** Copia de seguridad en <carpeta>/Dineros_backups (se conservan las últimas 30). No bloquea si falla. */
    async backup() {
      try {
        const { path } = this.config();
        const dir = path.slice(0, path.lastIndexOf('/')) + '/Dineros_backups';
        const d = new Date(), p = n => String(n).padStart(2, '0');
        const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
        const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.xlsx$/i, '');
        await this._rpc('files/copy_v2', { from_path: path, to_path: `${dir}/${base}_${stamp}.xlsx`, autorename: true });
        const list = await this._rpc('files/list_folder', { path: dir });
        const old = list.entries.filter(e => e['.tag'] === 'file').sort((a, b) => a.name.localeCompare(b.name)).slice(0, -30);
        for (const e of old) await this._rpc('files/delete_v2', { path: e.path_lower });
        return true;
      } catch (e) { console.warn('Backup:', e); return false; }
    },
  };
  root.Dbx = Dbx;
})(window);
