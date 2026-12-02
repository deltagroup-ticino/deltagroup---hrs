// Le prove dell'app di JAS: vede le fatture caricate dall'ufficio, smista
// un gruppo intero, conferma una proposta, rimette in sospeso una riga,
// e non riesce a toccare quello che non le compete.
(async function () {
  const B = window.Banco;
  window.alert = m => { window.__ultimoAvviso = String(m); };

  const RIGHE = [
    // gruppo del 24.08 — tre articoli ritirati da Barone
    { nr:'20000', articolo:'A3420_00013', descrizione:'Geomalta tixotropica KERAKOLL Geolite 10 kg 25', um:'SAC', qta:1, listino:35.75, importo:25.02, bolla:'B26/062390', data_fornitura:'2026-08-24', ritirata_da:'Donato Barone', destinazione:'PS', assegnata_da:'JAS' },
    { nr:'30000', articolo:'A3795_00001', descrizione:'Filo ferro cotto bianco bobina 4x2 mm 0.9', um:'PZ', qta:4, listino:1.45, importo:3.48, bolla:'B26/062390', data_fornitura:'2026-08-24', ritirata_da:'Donato Barone', destinazione:null, assegnata_da:null },
    { nr:'110000', articolo:'A4230_00003', descrizione:'Guanto SHOWA 370 Assembly Grip Grigio tg XL', um:'PZ', qta:10, listino:6.5, importo:45.5, bolla:'B26/062390', data_fornitura:'2026-08-24', ritirata_da:'Donato Barone', destinazione:null, assegnata_da:null },
    // gruppo del 27.08 — una proposta da confermare
    { nr:'200000', articolo:'A4050_00012', descrizione:'Nastro isolante PVC nero mm 19 mt 25', um:'PZ', qta:4, listino:3.25, importo:6.5, bolla:'B26/063840', data_fornitura:'2026-08-27', ritirata_da:'Donato Barone', destinazione:'T2', assegnata_da:null },
    { nr:'220000', articolo:'A4138_00064', descrizione:'Tanica benzina verde militare lt 5', um:'PZ', qta:1, listino:37.7, importo:26.39, bolla:'B26/063840', data_fornitura:'2026-08-27', ritirata_da:'Donato Barone', destinazione:null, assegnata_da:null },
    // gruppo del 31.08 — ritirata da chi non e' in anagrafica
    { nr:'240000', articolo:'35050229', descrizione:'PRESA CORRENTE CEE 400V-32A 5 POLI ROSSO', um:'PZ', qta:1, listino:8.95, importo:8.95, bolla:'B26/064595', data_fornitura:'2026-08-31', ritirata_da:'Antonio Curcio', destinazione:null, assegnata_da:null },
  ];

  const scheda = testo => [...document.querySelectorAll('div')]
    .filter(d => (d.textContent || '').includes(testo))
    .sort((a, b) => a.textContent.length - b.textContent.length)[0];
  const bottoneRiga = descrizione => {
    const card = scheda(descrizione);
    const su = card && card.parentElement;
    return su ? su.querySelector('button') : null;
  };
  const righeDb = async () => (await B.dump()).hrs_fattura_righe.filter(r => r.fattura_id === 'fat-prova');

  try {
    await B.reset();
    // L'ufficio carica la fattura: lo facciamo col ruolo di PLAN, perche'
    // l'app di JAS non puo' e non deve poterlo fare.
    await B.sql('authenticated', { table:'hrs_fatture', op:'insert', values:{
      id:'fat-prova', fornitore:'Edilgroup SA', numero:'FV26/047934', data:'2026-08-31', mese:'2026-08',
      cantiere:'STADIO, Lugano', netto:537.21, ricarico_pct:20, file_path:'fat-prova/f1.pdf', stato:'da-smistare' } });
    await B.sql('authenticated', { table:'hrs_fattura_righe', op:'insert',
      values: RIGHE.map(r => ({ ...r, fattura_id:'fat-prova', netto_unit:r.listino, iva_pct:8.1, rifatturare:'si' })) });

    await B.finche(() => window.__monta, 'applicazione caricata', 20000);
    window.__monta();

    // ── PROVA 7 — JAS vede la fattura dell'ufficio ────────────────────
    B.prova('7. La fattura caricata in ufficio arriva a JAS');
    await B.finche(() => B.testo().includes('Edilgroup SA'), 'elenco delle fatture');
    B.ok('la fattura compare fra quelle da smistare', B.testo().includes('Da smistare'));
    B.ok('l\'avanzamento parte da 1 su 6', B.testo().includes('1/6'), B.testo().slice(0, 200));
    await B.cliccaTesto('FV26/047934');
    await B.finche(() => B.testo().includes('da indicare'), 'scheda della fattura');
    B.ok('dice quanti articoli mancano', B.testo().includes('5 articoli da indicare'), B.testo().slice(0, 200));
    B.ok('raggruppa per chi ha ritirato', B.testo().includes('Ritirata da Donato Barone') && B.testo().includes('Ritirata da Antonio Curcio'));
    B.ok('mostra la bolla e il giorno', B.testo().includes('bolla B26/062390') && B.testo().includes('24.08'));
    B.ok('la riga gia\' assegnata mostra il cantiere', (bottoneRiga('Geomalta') || {}).textContent === 'PS');
    B.ok('la proposta da confermare si riconosce', ((bottoneRiga('Nastro isolante') || {}).textContent || '').includes('conferma'));
    B.ok('la riga senza destinazione invita a sceglierla', (bottoneRiga('Guanto SHOWA') || {}).textContent === 'Scegli il cantiere');

    // ── PROVA 8 — un gruppo intero con un tocco ───────────────────────
    B.prova('8. Smistare un gruppo intero');
    const tuttiA = [...document.querySelectorAll('button')].filter(b => (b.textContent || '').trim() === 'Tutti a…');
    B.ok('ogni gruppo ha il suo bottone', tuttiA.length === 3, 'trovati ' + tuttiA.length);
    tuttiA[0].click();
    await B.finche(() => B.testo().includes('A chi si rifattura?'), 'foglio delle destinazioni');
    B.ok('il foglio dice su cosa sta lavorando', B.testo().includes('2 articoli rimasti'), B.testo().slice(0, 300));
    B.ok('le destinazioni sono in ordine alfabetico', (() => {
      const nomi = [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim())
        .filter(t => ['Adrian','Stadio Lugano — AS','Beloedil SA','Stadio Lugano — PS','Serfontana','Stadio Lugano — Tappa 2'].includes(t));
      return nomi.join('|') === 'Adrian|Stadio Lugano — AS|Beloedil SA|Stadio Lugano — PS|Serfontana|Stadio Lugano — Tappa 2';
    })());
    await B.cliccaEsatto('Stadio Lugano — AS');
    await B.finche(() => !B.testo().includes('A chi si rifattura?'), 'chiusura del foglio');
    const d8 = await righeDb();
    B.uguale('filo ferro assegnato ad AS', d8.find(r => r.nr === '30000').destinazione, 'AS');
    B.uguale('guanti assegnati ad AS', d8.find(r => r.nr === '110000').destinazione, 'AS');
    B.uguale('la riga gia\' confermata non viene toccata', d8.find(r => r.nr === '20000').destinazione, 'PS');
    B.uguale('risulta assegnata da JAS', d8.find(r => r.nr === '30000').assegnata_da, 'JAS');
    B.ok('ora mancano 3 articoli', B.testo().includes('3 articoli da indicare'), B.testo().slice(0, 200));

    // ── PROVA 9 — confermare una proposta ─────────────────────────────
    B.prova('9. Confermare una proposta automatica');
    bottoneRiga('Nastro isolante').click();
    await B.finche(() => B.testo().includes('A chi si rifattura?'), 'foglio sulla singola riga');
    B.ok('il foglio nomina l\'articolo', B.testo().includes('Nastro isolante PVC'), B.testo().slice(0, 300));
    await B.cliccaEsatto('Stadio Lugano — Tappa 2');
    await B.finche(() => !B.testo().includes('A chi si rifattura?'), 'chiusura del foglio');
    const d9 = await righeDb();
    B.uguale('resta sulla Tappa 2', d9.find(r => r.nr === '200000').destinazione, 'T2');
    B.uguale('ora risulta confermata', d9.find(r => r.nr === '200000').assegnata_da, 'JAS');
    B.ok('il bottone non chiede piu\' conferma', (bottoneRiga('Nastro isolante') || {}).textContent === 'Tappa 2');

    // ── PROVA 10 — niente sospesi: si corregge, non si svuota ─────────
    B.prova('10. Una riga assegnata si sposta, non si lascia in sospeso');
    bottoneRiga('Geomalta').click();
    await B.finche(() => B.testo().includes('A chi si rifattura?'), 'foglio sulla geomalta');
    B.ok('il foglio non offre di lasciarla in sospeso',
      !B.testo().includes('in sospeso') && !B.testo().includes('Non lo so ancora'), B.testo().slice(0, 400));
    const foglio = [...document.querySelectorAll('div')].find(d => d.style.zIndex === '800');
    // Sette bottoni: i sei cantieri piu' "Non si rifattura (DELTAgroup)".
    // Il materiale che resta a carico nostro ha la sua voce: e' una scelta,
    // non un rinvio.
    B.ok('si sceglie fra i cantieri e "Non si rifattura", nient\'altro',
      foglio && foglio.querySelectorAll('button').length === 7
        && [...foglio.querySelectorAll('button')].some(b => /Non si rifattura/.test(b.textContent)),
      foglio ? [...foglio.querySelectorAll('button')].map(b => b.textContent).join(' | ') : 'foglio non trovato');
    await B.cliccaEsatto('Serfontana');
    await B.finche(() => !B.testo().includes('A chi si rifattura?'), 'chiusura del foglio');
    const d10 = await righeDb();
    B.uguale('la riga si e\' spostata sul cantiere nuovo', d10.find(r => r.nr === '20000').destinazione, 'SERFONTANA');
    B.ok('resta assegnata', !!d10.find(r => r.nr === '20000').assegnata_da);
    B.ok('il bottone mostra il cantiere nuovo', (bottoneRiga('Geomalta') || {}).textContent === 'Serfontana');
    B.ok('non e\' tornata fra quelle da indicare', B.testo().includes('2 articoli da indicare'), B.testo().slice(0, 200));

    // ── PROVA 11 — quello che JAS non puo' fare ───────────────────────
    B.prova('11. Dall\'app di JAS non si tocca il resto');
    const primaImporto = (await righeDb()).find(r => r.nr === '20000').importo;
    const tentaImporto = await B.sql('anon', { table:'hrs_fattura_righe', op:'update', filters:[{ col:'nr', op:'eq', val:'20000' }], values:{ importo: 1 } });
    B.ok('cambiare un importo viene rifiutato', tentaImporto.error && tentaImporto.error.code === '42501', JSON.stringify(tentaImporto.error || tentaImporto));
    B.uguale('l\'importo e\' rimasto quello', (await righeDb()).find(r => r.nr === '20000').importo, primaImporto);
    const tentaInsert = await B.sql('anon', { table:'hrs_fatture', op:'insert', values:{ fornitore:'Finto', numero:'X1' } });
    B.ok('caricare una fattura viene rifiutato', tentaInsert.error && tentaInsert.error.code === '42501');
    const tentaDelete = await B.sql('anon', { table:'hrs_fatture', op:'delete', filters:[{ col:'id', op:'eq', val:'fat-prova' }] });
    B.ok('cancellare una fattura viene rifiutato', tentaDelete.error && tentaDelete.error.code === '42501');
    B.ok('la fattura e\' ancora li\'', (await B.dump()).hrs_fatture.some(f => f.id === 'fat-prova'));

    // ── PROVA 12 — finito il lavoro, la fattura passa fra le fatte ────
    B.prova('12. Fattura completata');
    for (const d of ['Geomalta', 'Tanica benzina', 'PRESA CORRENTE']) {
      const b = bottoneRiga(d);
      if (!b) throw new Error('riga non trovata: ' + d);
      b.click();
      await B.finche(() => B.testo().includes('A chi si rifattura?'), 'foglio per ' + d);
      await B.cliccaEsatto('Stadio Lugano — PS');
      await B.finche(() => !B.testo().includes('A chi si rifattura?'), 'chiusura foglio per ' + d);
    }
    await B.finche(() => B.testo().includes('Tutto smistato'), 'fattura completata');
    B.ok('la scheda dice che e\' tutto smistato', B.testo().includes('Tutto smistato'));
    await B.cliccaEsatto('←');
    await B.finche(() => B.testo().includes('Edilgroup SA'), 'ritorno all\'elenco');
    B.ok('la fattura e\' passata fra le fatte', B.testo().includes('Fatte') && !B.testo().includes('Da smistare'), B.testo().slice(0, 240));
    B.ok('l\'avanzamento e\' 6 su 6', B.testo().includes('6/6'), B.testo().slice(0, 240));
    const finale = await righeDb();
    B.uguale('tutte le righe hanno una destinazione', finale.filter(r => r.destinazione && r.assegnata_da).length, 6);

    B.fine(null);
  } catch (e) {
    B.ok('la prova e\' arrivata in fondo', false, e && e.message || e);
    B.fine(e);
  }
})();
