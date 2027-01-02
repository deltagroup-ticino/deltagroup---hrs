// ═══════════════════════════════════════════════════════════════════════
// Le giornate riaperte a mano: JAS puo' rifare un rapporto fuori dai
// 7 giorni solo per i giorni messi in elenco.
//
//   node prove/prove-riapertura.cjs
// ═══════════════════════════════════════════════════════════════════════
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');

const cache = path.join(__dirname, '..', 'node_modules', '.cache', 'prove-riapertura');
fs.mkdirSync(cache, { recursive:true });
const pacco = path.join(cache, 'app.cjs');
execFileSync(path.join(__dirname, '..', 'node_modules', '.bin', 'esbuild'),
  [path.join(__dirname, '..', 'src', 'app.jsx'),
   '--bundle', '--format=cjs', '--jsx=automatic', '--platform=node',
   '--external:react', '--external:react/jsx-runtime', '--external:react-dom',
   '--define:process.env.NODE_ENV="production"', '--outfile=' + pacco],
  { stdio: ['ignore', 'ignore', 'inherit'] });
const { giornataRiaperta, turnoDelGiorno } = require(pacco);
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.jsx'), 'utf8');

let ok = 0, ko = 0;
const prova = t => console.log('\n── ' + t + ' ' + '─'.repeat(Math.max(0, 58 - t.length)));
const dice = (t, cond) => { if (cond) { ok++; console.log('  ✓ ' + t); } else { ko++; console.log('  ✗ ' + t); } };

prova('1. Le giornate chieste dall\'ufficio (tutto dicembre 2026)');
dice('16.12.2026 si puo\' rifare', giornataRiaperta('2026-12-16'));
dice('17.12.2026 si puo\' rifare', giornataRiaperta('2026-12-17'));

['2026-12-01','2026-12-15','2026-12-18','2026-12-21','2026-12-31'].forEach(d => dice(`${d} si puo' rifare`, giornataRiaperta(d)));

prova('2. Nessun altro giorno si apre per sbaglio');
['2026-11-30','2027-01-01','2027-01-05','2025-12-16','',null,undefined]
  .forEach(d => dice(`${d === '' ? 'giorno vuoto' : d === null ? 'giorno nullo' : d === undefined ? 'giorno mancante' : d} resta chiuso`,
    !giornataRiaperta(d)));

prova('3. L\'archivio usa l\'elenco, e i 7 giorni valgono ancora');
dice('il bottone Modifica guarda anche le giornate riaperte',
  /const modificabile = !!onModifica && \(riaperta \|\| \(giorniDiff>=0 && giorniDiff<=7\)\)/.test(src));
dice('la regola dei 7 giorni e\' rimasta', /giorniDiff<=7/.test(src));
dice('a JAS viene detto perche\' quel giorno si puo\' correggere',
  /Giornata riaperta dall'ufficio/.test(src));
dice('l\'elenco e\' scritto in chiaro, con la data in cui e\' stato chiesto',
  /GIORNATE_RIAPERTE = \{ dal: '2026-12-01', al: '2026-12-31' \}/.test(src));

prova('4. Turni scritti dall\'ufficio a giorno passato');
const T = (date, created_at, from_hrs_extra = false) => turnoDelGiorno({ date, created_at, from_hrs_extra });
dice('21.12 scritto il 28.12: JAS lo vede', T('2026-12-21', '2026-12-28T09:00:00Z'));
dice('31.12 scritto il 04.01: JAS lo vede', T('2026-12-31', '2027-01-04T09:00:00Z'));
dice('nato dalla validazione del rapporto: no', !T('2026-12-21', '2027-01-04T09:00:00Z', true));
dice('30.11 scritto dopo: no, come sempre', !T('2026-11-30', '2026-12-20T09:00:00Z'));
dice('11.01 scritto dopo: no, come sempre', !T('2027-01-11', '2027-01-12T09:00:00Z'));
dice('11.01 scritto prima: si\', come sempre', T('2027-01-11', '2027-01-08T09:00:00Z'));

console.log(`\n${ko ? '✗' : '✓'} ${ok} verifiche passate, ${ko} fallite\n`);
process.exit(ko ? 1 : 0);
