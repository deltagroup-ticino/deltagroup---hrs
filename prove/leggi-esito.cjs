// Tira fuori l'esito delle prove dal DOM scaricato e lo stampa leggibile.
const fs = require('fs');
const dom = fs.readFileSync(process.argv[2], 'utf8');
const m = dom.match(/<pre id="esito"[^>]*>([\s\S]*?)<\/pre>/);
if (!m) {
  console.log('NESSUN ESITO — la pagina non e\' arrivata in fondo.');
  const t = (dom.match(/<title>([^<]*)<\/title>/) || [, ''])[1];
  console.log('titolo:', t);
  process.exit(2);
}
const txt = m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
const out = JSON.parse(txt);
let prova = '', falliti = 0;
for (const e of out.esiti) {
  if (e.prova !== prova) { prova = e.prova; console.log('\n── ' + prova); }
  const segno = e.esito ? '  OK  ' : '  NO  ';
  console.log(segno + e.descrizione + (e.esito ? '' : '   →  ' + e.dettaglio.slice(0, 160)));
  if (!e.esito) falliti++;
}
console.log('\nTotale: ' + out.esiti.length + ' controlli, ' + falliti + ' falliti.');
if (out.errore) console.log('Interrotto da: ' + out.errore);
process.exit(falliti || out.errore ? 1 : 0);
