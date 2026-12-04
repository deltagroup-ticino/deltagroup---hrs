// Attrezzi del banco di prova: aspetta, cerca, clicca, segna l'esito.
window.Banco = (function () {
  const esiti = [];
  let provaCorrente = '';

  const testo = () => document.body.textContent || '';
  const aspetta = ms => new Promise(r => setTimeout(r, ms));

  async function finche(cond, cosa, ms = 10000) {
    const fine = Date.now() + ms;
    while (Date.now() < fine) {
      try { if (cond()) return true; } catch (e) {}
      await aspetta(120);
    }
    throw new Error('mai arrivato: ' + cosa);
  }
  const bottone = t => [...document.querySelectorAll('button')].find(b => (b.textContent || "").includes(t));
  // Alcune scritte sono contenute in altre ("Carica" sta dentro "+ Carica
  // fatture"): per quei casi serve il testo esatto.
  const bottoneEsatto = t => [...document.querySelectorAll('button')].find(b => (b.textContent || "").trim() === t);
  async function clicca(t, ms = 10000) {
    await finche(() => bottone(t), 'bottone "' + t + '"', ms);
    bottone(t).click();
    await aspetta(260);
  }
  function scegliSelect(el, valore) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(el, valore);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function scriviInput(el, valore) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, valore);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function caricaPdf(nomeFile) {
    const blob = await (await fetch(nomeFile)).blob();
    const file = new File([blob], nomeFile.replace('/', ''), { type: 'application/pdf' });
    const input = document.querySelector('input[type=file]');
    if (!input) throw new Error('nessun campo per i file');
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // Trascinamento: si costruisce un DataTransfer vero e si mandano gli
  // eventi del browser. Ritorna la funzione che lascia cadere il file,
  // cosi' si puo' controllare anche cosa si vede mentre si tiene sopra.
  function trascinaFile(file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.querySelector('input[type=file]');
    const bersaglio = (input && input.parentElement) || document.body;
    const manda = tipo => bersaglio.dispatchEvent(new DragEvent(tipo, { bubbles: true, cancelable: true, dataTransfer: dt }));
    manda('dragenter'); manda('dragover');
    return () => manda('drop');
  }
  async function trascinaPdf(nomeFile) {
    const blob = await (await fetch(nomeFile)).blob();
    return trascinaFile(new File([blob], nomeFile.replace('/', ''), { type: 'application/pdf' }));
  }
  const dump = async () => (await fetch('/dump')).json();
  const reset = () => fetch('/reset', { method: 'POST' });
  const sql = (ruolo, corpo) => fetch('/db', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ ...corpo, role: ruolo }) }).then(r => r.json());

  function prova(nome) { provaCorrente = nome; }
  function ok(descrizione, condizione, dettaglio) {
    esiti.push({ prova: provaCorrente, descrizione, esito: !!condizione, dettaglio: dettaglio == null ? '' : String(dettaglio) });
  }
  function uguale(descrizione, avuto, atteso) {
    ok(descrizione, String(avuto) === String(atteso), `atteso ${atteso}, avuto ${avuto}`);
  }
  function fine(errore) {
    const el = document.createElement('pre');
    el.id = 'esito';
    el.textContent = JSON.stringify({ errore: errore ? String(errore && errore.message || errore) : null, esiti }, null, 1);
    el.style.display = 'none';
    document.body.appendChild(el);
    document.title = 'FINITO ' + esiti.filter(e => !e.esito).length;
  }
  // Non tutto quello che si clicca e' un <button>: le schede delle
  // fatture sono riquadri. Si prende il piu' piccolo riquadro cliccabile
  // che contiene quella scritta.
  const elementoCliccabile = t => {
    const tutti = [...document.querySelectorAll('button,div,a,span,li')].filter(e => (e.textContent || '').includes(t));
    const puntatore = tutti.filter(e => { try { return getComputedStyle(e).cursor === 'pointer'; } catch (e2) { return false; } });
    const lista = puntatore.length ? puntatore : tutti;
    return lista.sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0];
  };
  async function cliccaTesto(t, ms = 10000) {
    await finche(() => elementoCliccabile(t), 'elemento con "' + t + '"', ms);
    elementoCliccabile(t).click();
    await aspetta(300);
  }
  async function cliccaEsatto(t, ms = 10000) {
    await finche(() => bottoneEsatto(t), 'bottone esatto "' + t + '"', ms);
    bottoneEsatto(t).click();
    await aspetta(260);
  }
  return { testo, aspetta, finche, bottone, bottoneEsatto, clicca, cliccaEsatto, cliccaTesto, elementoCliccabile, scegliSelect, scriviInput, caricaPdf, trascinaFile, trascinaPdf, dump, reset, sql, prova, ok, uguale, fine };
})();
