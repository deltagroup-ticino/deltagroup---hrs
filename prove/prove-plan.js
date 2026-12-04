// Le prove del lato ufficio (PLAN): caricamento della fattura vera,
// proposte automatiche, totali, doppio caricamento, quadratura, riga a mano.
(async function () {
  const B = window.Banco;
  window.confirm = () => true;      // le conferme le diamo per date
  const righeTabella = () => [...document.querySelectorAll('table tbody tr')];
  const cella = (tr, i) => (tr.children[i] ? tr.children[i].textContent.trim() : '');
  const selectDestinazione = tr => tr.querySelector('select');
  const trovaRiga = nr => righeTabella().find(tr => cella(tr, 0) === nr);
  // Nei totali il meno e' un trattino tipografico (−), non quello della
  // tastiera: va riportato a "-" prima di confrontare.
  const numero = s => (s || '').replace(/[\u2212\u2013\u2014]/g, '-').replace(/[^\d.-]/g, '');

  try {
    await B.reset();
    await B.finche(() => window.__monta, 'applicazione caricata', 20000);
    window.__monta();
    await B.finche(() => B.testo().includes('Rifatturazioni'), 'schermata rifatturazioni');

    // ── PROVA 1 — la fattura vera entra dentro e quadra ────────────────
    B.prova('1. Caricamento della fattura Edilgroup');
    
    const selMese = document.querySelector('select');
    if (selMese) B.scegliSelect(selMese, '');           // tutti i mesi
    await B.aspetta(300);
    await B.caricaPdf('/f1.pdf');
    await B.finche(() => B.testo().includes('Fatture lette'), 'anteprima della lettura', 25000);
    B.ok('la lettura riconosce il fornitore', B.testo().includes('Edilgroup SA'), B.testo().slice(0, 200));
    B.ok('la lettura riconosce 19 righe', B.testo().includes('19 righe'));
    B.ok('l\'anteprima dice che quadra', B.testo().includes('quadra'));
    await B.cliccaEsatto('Carica');
    await B.finche(() => !B.testo().includes('Fatture lette'), 'chiusura anteprima', 15000);
    const d1 = await B.dump();
    const fatt = d1.hrs_fatture.find(f => f.numero === 'FV26/047934');
    B.ok('la fattura e\' salvata', !!fatt);
    B.uguale('data della fattura', fatt && fatt.data, '2026-08-31');
    B.uguale('mese di competenza', fatt && fatt.mese, '2026-08');
    B.uguale('netto di fattura', fatt && fatt.netto, 537.21);
    const righeDb = d1.hrs_fattura_righe.filter(r => r.fattura_id === (fatt && fatt.id));
    B.uguale('righe salvate', righeDb.length, 19);
    const somma = Math.round(righeDb.reduce((t, r) => t + Number(r.importo), 0) * 100) / 100;
    B.uguale('somma delle righe = netto di fattura', somma, 537.21);

    // ── PROVA 2 — le proposte automatiche ─────────────────────────────
    B.prova('2. Proposte automatiche della destinazione');
    await B.cliccaTesto('FV26/047934');
    await B.finche(() => B.testo().includes('Righe smistate'), 'scheda della fattura');
    B.ok('la scheda dice 0 righe confermate su 19', B.testo().includes('0/19'), B.testo().slice(0, 300));
    const r30000 = trovaRiga('30000'), r200000 = trovaRiga('200000'), r240000 = trovaRiga('240000');
    // Chi ha ritirato NON propone piu' niente: la stessa persona ritira per
    // cantieri diversi. Resta scritto sulla riga, come informazione.
    B.uguale('riga del 24.08: nessuna proposta da chi ha ritirato', r30000 && selectDestinazione(r30000).value, '');
    B.uguale('riga del 27.08: nessuna proposta da chi ha ritirato', r200000 && selectDestinazione(r200000).value, '');
    B.uguale('ma si vede chi l\'ha ritirata', r30000 && cella(r30000, 8), 'Donato Barone');
    B.uguale('presa corrente: proposta dalla memoria dell\'articolo', r240000 && selectDestinazione(r240000).value, 'SERFONTANA');
    B.ok('la proposta e\' segnalata come da confermare', (r240000 && selectDestinazione(r240000).style.background || '').length > 0);
    const dbProp = await B.dump();
    B.ok('le proposte non risultano confermate da nessuno',
      dbProp.hrs_fattura_righe.filter(r => r.fattura_id === fatt.id).every(r => !r.assegnata_da));

    // ── PROVA 2-bis — il prezzo parte dal listino, mai dallo scontato ──
    B.prova('2-bis. Il prezzo al cliente parte dal listino, non dal netto');
    const guanti = trovaRiga('110000');
    B.uguale('listino di fattura', guanti && numero(cella(guanti, 5)), '6.50');
    B.uguale('quello che paghiamo noi (scontato)', guanti && numero(cella(guanti, 7)), '45.50');
    B.uguale('prezzo al cliente = listino x 1.20', guanti && numero(cella(guanti, 11)), '7.80');
    B.uguale('netto riga = 10 x 7.80', guanti && numero(cella(guanti, 12)), '78.00');
    B.ok('NON e\' partito dal prezzo scontato (sarebbe 5.46)', numero(cella(guanti, 11)) !== '5.46');
    const geo = trovaRiga('20000');
    B.uguale('geomalta: listino 35.75 -> 42.90', geo && numero(cella(geo, 11)), '42.90');
    B.uguale('geomalta: costo nostro 25.02', geo && numero(cella(geo, 7)), '25.02');

    // ── PROVA 3 — tutta la fattura a PS, e i conti ─────────────────────
    B.prova('3. Smistamento totale e calcolo del resoconto');
    const selTutta = [...document.querySelectorAll('select')].find(s => (s.textContent || "").includes('Tutta la fattura'));
    B.scegliSelect(selTutta, 'PS');
    await B.finche(() => B.testo().includes('19/19'), 'tutte le righe smistate', 15000);
    B.ok('ora risultano 19 righe su 19', B.testo().includes('19/19'));
    await B.finche(() => B.testo().includes('Riepilogo per cantiere'), 'riepilogo per cantiere');
    const rRiep = righeTabella().find(tr => cella(tr, 0).includes('PS'));
    B.uguale('imponibile (listino x 1.20)', numero(cella(rRiep, 2)), '801.95');
    B.uguale('CCG -1.50%', numero(cella(rRiep, 3)), '-12.03');
    B.uguale('totale netto', numero(cella(rRiep, 4)), '789.92');
    B.uguale('IVA 8.1%', numero(cella(rRiep, 5)), '63.98');
    B.uguale('totale per il cliente', numero(cella(rRiep, 6)), '853.90');
    B.uguale('costo fornitore', numero(cella(rRiep, 7)), '537.21');
    B.uguale('margine', numero(cella(rRiep, 8)), '252.71');

    // ── PROVA 4 — la stessa fattura due volte ─────────────────────────
    B.prova('4. La stessa fattura caricata due volte');
    await B.clicca('← Fatture');
    await B.caricaPdf('/f1.pdf');
    await B.finche(() => B.testo().includes('Fatture lette'), 'seconda anteprima', 25000);
    await B.cliccaEsatto('Carica');
    // L'avviso e' un messaggio a comparsa che poi sparisce: va colto appena
    // appare, non dopo un'attesa fissa.
    let avviso = false;
    const vistoAvviso = () => B.testo().includes('già caricata') || B.testo().includes('gia\' caricata');
    try { await B.finche(() => (avviso = avviso || vistoAvviso()), 'avviso di doppione', 8000); } catch (e) { }
    const d2 = await B.dump();
    B.uguale('la fattura resta una sola', d2.hrs_fatture.filter(f => f.numero === 'FV26/047934').length, 1);
    B.uguale('le righe non si moltiplicano', d2.hrs_fattura_righe.filter(r => r.fattura_id === fatt.id).length, 19);
    B.ok('avvisa che e\' gia\' caricata', avviso, B.testo().slice(0, 300));

    // ── PROVA 5 — quadratura che non torna ────────────────────────────
    B.prova('5. Quadratura che non torna');
    await B.finche(() => B.testo().includes('FV26/000001'), 'elenco con la fattura vecchia');
    await B.cliccaTesto('FV26/000001');
    await B.finche(() => B.testo().includes('Righe smistate'), 'scheda della fattura vecchia');
    B.ok('compare l\'avviso sullo scarto', B.testo().includes('non torna con il netto di fattura'), B.testo().slice(0, 400));
    B.ok('lo scarto e\' quello giusto', B.testo().includes('990.05'), B.testo().slice(0, 400));

    // ── PROVA 6 — riga aggiunta a mano ────────────────────────────────
    B.prova('6. Riga aggiunta a mano');
    await B.clicca('+ Riga');
    await B.finche(() => B.testo().includes('Riga a mano'), 'finestra della riga a mano');
    const campi = [...document.querySelectorAll('input:not([type=file])')];
    B.scriviInput(campi[0], 'Noleggio attrezzo di prova');
    B.scriviInput(campi[2], '2');
    B.scriviInput(campi[4], '10');
    const selDest = [...document.querySelectorAll('select')].find(s => (s.textContent || "").includes('la decide JAS'));
    B.scegliSelect(selDest, 'DELTA');
    await B.clicca('Aggiungi');
    await B.finche(() => B.testo().includes('Noleggio attrezzo di prova'), 'riga nuova in tabella');
    const d3 = await B.dump();
    const manuale = d3.hrs_fattura_righe.find(r => r.descrizione === 'Noleggio attrezzo di prova');
    B.ok('la riga e\' salvata', !!manuale);
    B.uguale('quantita\'', manuale && manuale.qta, 2);
    B.uguale('costo calcolato da quantita\' x listino', manuale && manuale.importo, 20);
    B.uguale('destinazione', manuale && manuale.destinazione, 'DELTA');
    B.ok('nel riepilogo risulta non rifatturata', B.testo().includes('non si rifattura'), B.testo().slice(-400));

    // ── PROVA 7 — la fattura si trascina dentro ───────────────────────
    B.prova('7. Fattura trascinata nella pagina');
    // Prima un file che non e' un PDF: deve essere rifiutato, non letto.
    const lasciaTesto = B.trascinaFile(new File(['non sono una fattura'], 'appunti.txt', { type: 'text/plain' }));
    // L'evidenziazione arriva al ridisegno, non nello stesso istante
    // dell'evento: si aspetta, come fa l'occhio di chi trascina.
    await B.finche(() => B.testo().includes('Lascia qui le fatture'), 'evidenziazione del trascinamento', 5000);
    B.ok('mentre si tiene sopra, la pagina lo dice', B.testo().includes('Lascia qui le fatture'));
    lasciaTesto();
    await B.finche(() => B.testo().includes('Si caricano solo PDF'), 'avviso sul file sbagliato', 8000);
    B.ok('il file che non e\' un PDF viene rifiutato', B.testo().includes('Si caricano solo PDF'));
    B.ok('e non parte nessuna lettura', !B.testo().includes('Fatture lette'), B.testo().slice(0, 300));
    B.ok('l\'evidenziazione sparisce dopo il rilascio', !B.testo().includes('Lascia qui le fatture'));
    // Ora la fattura vera, trascinata.
    const lasciaPdf = await B.trascinaPdf('/f1.pdf');
    await B.finche(() => B.testo().includes('Lascia qui le fatture'), 'evidenziazione col PDF', 5000);
    B.ok('la pagina si prepara a riceverla', B.testo().includes('Lascia qui le fatture'));
    lasciaPdf();
    await B.finche(() => B.testo().includes('Fatture lette'), 'anteprima della fattura trascinata', 25000);
    B.ok('legge il fornitore come col bottone', B.testo().includes('Edilgroup SA'), B.testo().slice(0, 300));
    B.ok('legge le stesse 19 righe', B.testo().includes('19 righe'));

    B.fine(null);
  } catch (e) {
    B.ok('la prova e\' arrivata in fondo', false, e && e.message || e);
    B.fine(e);
  }
})();
