// Finto client Supabase per il banco di prova: parla con server.cjs.
// Espone solo quello che le due app usano davvero. Il ruolo (anon per
// l'app di JAS, authenticated per PLAN) viene passato a ogni richiesta,
// cosi' i permessi vengono verificati come sul database vero.
(function () {
  const ruolo = document.documentElement.getAttribute('data-ruolo') || 'anon';

  async function chiama(corpo) {
    const r = await fetch('/db', { method:'POST', headers:{ 'content-type':'application/json' }, body: JSON.stringify({ ...corpo, role: ruolo }) });
    return r.json();
  }

  function query(table) {
    const q = { _table: table, _op: 'select', _filters: [], _values: null, _order: null, _limit: null, _single: false };
    q.select = () => q;
    q.eq = (col, val) => { q._filters.push({ col, op:'eq', val }); return q; };
    q.in = (col, val) => { q._filters.push({ col, op:'in', val }); return q; };
    q.not = (col, _op, _val) => { q._filters.push({ col, op:'not_is_null' }); return q; };
    q.order = (col, opt) => { q._order = { col, asc: !opt || opt.ascending !== false }; return q; };
    q.limit = n => { q._limit = n; return q; };
    q.single = () => { q._single = true; return q; };
    q.insert = v => { q._op = 'insert'; q._values = v; return q; };
    q.update = v => { q._op = 'update'; q._values = v; return q; };
    q.delete = () => { q._op = 'delete'; return q; };
    q.then = (res, rej) => chiama({ table:q._table, op:q._op, filters:q._filters, values:q._values, order:q._order, limit:q._limit })
      .then(out => {
        if (q._single) return { data: out.data && out.data[0] ? out.data[0] : null, error: out.error || null };
        return { data: out.data || null, error: out.error || null };
      })
      .then(res, rej);
    return q;
  }

  // Finto "tempo reale": si guarda il database ogni secondo e, se le
  // righe sono cambiate, sveglia chi si era messo in ascolto. Basta per
  // verificare che una scelta fatta su un'app si veda sull'altra.
  const ascoltatori = [];
  let impronta = '';
  setInterval(async () => {
    try {
      const d = await (await fetch('/dump')).json();
      const nuova = JSON.stringify(d.hrs_fattura_righe) + JSON.stringify(d.hrs_fatture);
      if (impronta && nuova !== impronta) ascoltatori.forEach(f => { try { f(); } catch (e) {} });
      impronta = nuova;
    } catch (e) {}
  }, 1000);

  const client = {
    from: query,
    channel: () => {
      const ch = { on(_e, _o, cb) { ascoltatori.push(cb); return ch; }, subscribe() { return ch; } };
      return ch;
    },
    removeChannel: () => {},
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: async () => ({ error: null }),
        createSignedUrl: async () => ({ data: { signedUrl: '/f1.pdf' }, error: null }),
        getPublicUrl: () => ({ data: { publicUrl: '/f1.pdf' } }),
      }),
    },
    auth: { getUser: async () => ({ data: { user: { email: 'prova@delta.ch' } } }) },
  };
  window.supabase = { createClient: () => client };
})();
