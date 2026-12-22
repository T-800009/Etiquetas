'use strict';

(() => {
  const { api, esc, lerLocal, gravarLocal, reduzirImagem, removerFundo, urlFoto, aviso } = Comum;
  const $ = (seletor, raiz = document) => raiz.querySelector(seletor);
  const $$ = (seletor, raiz = document) => Array.from(raiz.querySelectorAll(seletor));

  const PAPEIS = { A4: [210, 297], Carta: [215.9, 279.4] };
  const MODELOS = {
    padrao: { largura: 90, altura: 32 },
    pequena: { largura: 70, altura: 25 },
    grande: { largura: 100, altura: 50 },
  };
  const LAYOUT_PADRAO = {
    // 'destaque' = 2026: logo vermelho, letras maiores e bloco preto com o endereço; 'classico' = modelo da planilha
    estilo: 'destaque',
    modelo: 'padrao',
    papel: 'A4',
    orientacao: 'paisagem',
    largura: 90,
    altura: 32,
    margem: 8,
    espaco: 0,
    copias: 1,
    pular: 0,
    corte: true,
    centralizar: true,
    // Tamanho das letras, em % do tamanho normal
    letra: 100,
    tLogo: 100,
    tCodigo: 100,
    tDescricao: 100,
    tEndereco: 100,
    tReferencia: 100,
    tBom: 100,
    tProjeto: 100,
    linhasDescricao: 2,
    // Campos que aparecem na etiqueta
    verLogo: true,
    verProjeto: true,
    verReferencia: true,
    verBom: true,
    verDescricao: true,
    verEndereco: true,
    // Cores (texto preto e logo com as cores do arquivo, por padrão)
    corTexto: '#000000',
    cCodigo: '#000000',
    cDescricao: '#000000',
    cEndereco: '#000000',
    cReferencia: '#000000',
    cBom: '#000000',
    cProjeto: '#000000',
    logoOriginal: true,
    corLogo: '#000000',
  };
  const CORES = { cCodigo: '--c-codigo', cDescricao: '--c-descricao', cEndereco: '--c-endereco', cReferencia: '--c-referencia', cBom: '--c-bom', cProjeto: '--c-projeto' };
  const corValida = (c, padrao = '#000000') => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : padrao);
  const TAMANHOS = { letra: '--fg', tLogo: '--t-logo', tCodigo: '--t-codigo', tDescricao: '--t-descricao', tEndereco: '--t-endereco', tReferencia: '--t-referencia', tBom: '--t-bom', tProjeto: '--t-projeto' };
  const POR_PAGINA = 200;

  const estado = {
    itens: [],
    fotos: {},
    fotosPorCodigo: new Map(),
    postosListas: [],
    catalogo: Catalogo.criar([], []),
    config: { urlBase: '', temPin: false, logo: '/img/logo-padrao.png' },
    selecao: new Map(), // id do item -> número de cópias
    layout: carregarLayout(),
    zoom: lerLocal('etiquetas.zoom', 60),
    limiteLista: POR_PAGINA,
    limiteTabela: POR_PAGINA,
    marcadosTabela: new Set(),
  };

  function carregarLayout() {
    const salvo = lerLocal('etiquetas.layout', {});
    // Opções antigas (foto/QR code ao lado do texto) não existem mais.
    delete salvo.qr;
    delete salvo.lateral;
    return { ...LAYOUT_PADRAO, ...salvo };
  }

  // ---------------------------------------------------------------------------
  // Dados
  // ---------------------------------------------------------------------------

  let primeiraCarga = true;
  async function carregar() {
    const [dados, config, postos] = await Promise.all([api('GET', '/api/itens'), api('GET', '/api/config'), api('GET', '/api/postos')]);
    estado.itens = dados.itens;
    estado.fotos = dados.fotos;
    estado.fotosPorCodigo = new Map(Object.entries(dados.fotos).map(([c, f]) => [c.toUpperCase(), f]));
    estado.config = config;
    estado.postosListas = postos.listas || [];
    atualizarCatalogo();
    const ids = new Set(estado.itens.map((i) => i.id));
    for (const id of estado.marcadosTabela) if (!ids.has(id)) estado.marcadosTabela.delete(id);
    $('.marca-logo').src = config.logo;
    atualizarProjetos();
    if (primeiraCarga) {
      primeiraCarga = false;
      const modelo = new URLSearchParams(location.search).get('modelo');
      if (estado.catalogo.porModelo.has(modelo)) $('#imp-projeto').value = modelo;
      atualizarComparacao();
    }
    atualizarPostos();
    renderLista();
    agendarFolhas();
    renderTabela();
    renderConfig();
    Postos.cadastroMudou(estado.postosListas);
  }

  function fotoDe(codigo) {
    return estado.fotosPorCodigo.get(String(codigo).toUpperCase()) || null;
  }

  function atualizarCatalogo() {
    estado.catalogo = Catalogo.criar(estado.itens, estado.postosListas);
    for (const id of estado.selecao.keys()) {
      if (!estado.catalogo.todos.has(id)) estado.selecao.delete(id);
    }
    $('#imp-origem').hidden = !estado.postosListas.length;
    if (!estado.postosListas.length) $('#imp-cadastro').checked = false;
  }

  function limparFiltros(modelo = '', busca = '', soCadastro = false) {
    $('#imp-projeto').value = modelo;
    $('#imp-posto').value = '*';
    $('#imp-busca').value = busca;
    $('#imp-cadastro').checked = soCadastro;
    atualizarPostos();
    $('#imp-comparar').value = '';
    $('#imp-situacao').value = 'todos';
    estado.limiteLista = POR_PAGINA;
    $('#imp-lista').scrollTop = 0;
    atualizarComparacao();
    renderLista();
  }

  const comparador = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
  function ordenar(itens, chave) {
    if (chave === 'cadastro') return itens.slice();
    const lista = itens.slice();
    lista.sort((a, b) => comparador.compare(a[chave] || '￿', b[chave] || '￿') || comparador.compare(a.codigo, b.codigo));
    return lista;
  }

  // ---------------------------------------------------------------------------
  // Abas
  // ---------------------------------------------------------------------------

  function mostrarAba(nome) {
    if (!['imprimir', 'materiais', 'postos', 'config'].includes(nome)) nome = 'imprimir';
    for (const botao of $$('.aba')) {
      const ativa = botao.dataset.aba === nome;
      botao.classList.toggle('ativa', ativa);
      botao.setAttribute('aria-selected', String(ativa));
    }
    for (const painel of $$('.painel-aba')) painel.hidden = painel.id !== `aba-${nome}`;
    // A aba Posto a posto só busca as listas quando é aberta.
    if (nome === 'postos') Postos.mostrar();
  }

  for (const botao of $$('.aba')) {
    botao.addEventListener('click', () => {
      history.replaceState(null, '', `#${botao.dataset.aba}`);
      mostrarAba(botao.dataset.aba);
    });
  }
  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-ir]');
    if (!link) return;
    e.preventDefault();
    history.replaceState(null, '', `#${link.dataset.ir}`);
    mostrarAba(link.dataset.ir);
  });
  window.addEventListener('hashchange', () => mostrarAba(location.hash.slice(1)));

  // ---------------------------------------------------------------------------
  // Aba Imprimir — lista de seleção
  // ---------------------------------------------------------------------------

  function atualizarProjetos() {
    const select = $('#imp-projeto');
    const atual = select.value;
    const modelos = [...estado.catalogo.porModelo.keys()];
    for (const { projeto } of estado.itens) {
      if (projeto && /^(?:BC\d{2}|D9[AW])$/i.test(projeto) && !modelos.includes(projeto)) modelos.push(projeto);
    }
    modelos.sort(comparador.compare);
    select.innerHTML = '<option value="">Todos os modelos</option>' + modelos.map((p) => `<option>${esc(p)}</option>`).join('');
    select.value = modelos.includes(atual) ? atual : '';
    atualizarComparacao();
  }

  function atualizarComparacao() {
    const modelos = [...estado.catalogo.porModelo.keys()].sort(comparador.compare);
    const principal = $('#imp-projeto').value;
    const select = $('#imp-comparar');
    const atual = select.value;
    const disponiveis = modelos.filter((m) => m !== principal);
    select.innerHTML = '<option value="">Sem comparação</option>' + disponiveis.map((p) => `<option>${esc(p)}</option>`).join('');
    select.disabled = !modelos.includes(principal) || !disponiveis.length;
    select.value = !select.disabled && disponiveis.includes(atual) ? atual : '';
    $('#imp-situacao').disabled = !(principal && select.value);
    if ($('#imp-situacao').disabled) $('#imp-situacao').value = 'todos';
  }

  function postoDe(i) {
    if (i.planilha) return i.posto;
    return PostoAPosto.lerPosto(i.endereco || '', { exigirPrefixo: true }) ?? PostoAPosto.postoDoEndereco(i.endereco) ?? '';
  }
  const rotuloPosto = p => p === '½' ? 'P0/meio' : p === '' ? 'Sem posto' : 'P' + p;
  function atualizarPostos() {
    const seletor = $('#imp-posto');
    const antes = seletor.value || (seletor.selectedIndex >= 0 ? '' : '*');
    const todos = estado.catalogo.listar($('#imp-projeto').value, $('#imp-cadastro').checked);
    const postos = [...new Set(todos.map(postoDe))].sort(PostoAPosto.compararPostos);
    seletor.innerHTML = '<option value="*">Todos os postos</option>' + postos.map(p => `<option value="${esc(p)}">${esc(rotuloPosto(p))}</option>`).join('');
    seletor.value = postos.includes(antes) ? antes : '*';
  }

  function situacaoDoItem(item) {
    const principal = $('#imp-projeto').value;
    const base = $('#imp-comparar').value;
    if (!principal || !base) return '';
    return estado.catalogo.pertence(item, base) ? 'comum' : 'nao-comum';
  }

  function itensDaLista() {
    const situacao = $('#imp-situacao').value;
    const fonte = estado.catalogo.listar($('#imp-projeto').value, $('#imp-cadastro').checked);
    const posto = $('#imp-posto').value;
    const itens = Catalogo.buscar(fonte, $('#imp-busca').value).filter(item =>
      (posto === '*' || postoDe(item) === posto) && (situacao === 'todos' || situacaoDoItem(item) === situacao));
    return ordenar(itens, $('#imp-ordem').value);
  }

  function renderLista() {
    const lista = itensDaLista();
    const ul = $('#imp-lista');
    const situacao = $('#imp-situacao').value;
    $('#imp-todos').textContent = situacao === 'comum' ? 'Selecionar comuns' : situacao === 'nao-comum' ? 'Selecionar não comuns' : 'Selecionar todos';
    if (!estado.catalogo.todos.size) {
      ul.innerHTML = '<li class="lista-vazia">Nenhum material cadastrado.<br><a href="#materiais" data-ir="materiais">Cadastrar ou importar</a></li>';
    } else if (!lista.length) {
      ul.innerHTML = '<li class="lista-vazia">Nada encontrado com esse filtro.<br><button type="button" class="botao pequeno" data-ampliar>Buscar em todos os modelos e cadastros</button></li>';
    } else {
      const visiveis = lista.slice(0, estado.limiteLista);
      ul.innerHTML =
        visiveis.map(htmlItemLista).join('') +
        (lista.length > visiveis.length
          ? `<li class="lista-vazia"><button class="botao pequeno" data-mais>Mostrar mais (${lista.length - visiveis.length})</button></li>`
          : '');
    }
    atualizarContador(lista.length);
    $('#imp-filtro-resumo').textContent = [$('#imp-cadastro').checked ? 'Cadastro' : '', $('#imp-comparar').value,
      situacao === 'comum' ? 'Comuns' : situacao === 'nao-comum' ? 'Exclusivos' : ''].filter(Boolean).join(' · ');
    mostrarAmostra(lista.find(i => /^\d{6,}/.test(i.codigo)) || lista[0]);
  }

  function htmlItemLista(item) {
    const copias = estado.selecao.get(item.id);
    const marcado = copias !== undefined;
    const situacao = situacaoDoItem(item);
    const rotulo = situacao === 'comum' ? 'Comum' : situacao === 'nao-comum' ? 'Não comum' : '';
    return `<li class="sel-item${marcado ? ' marcado' : ''}${situacao ? ` ${situacao}` : ''}" data-id="${esc(item.id)}">
      <input type="checkbox" ${marcado ? 'checked' : ''} aria-label="Selecionar ${esc(item.codigo)}">
      <div class="sel-texto">
        <div class="sel-linha1"><span class="sel-cod">${esc(item.codigo)}</span>${item.endereco ? `<span class="tag" title="${esc(item.endereco)}">${esc(item.endereco)}</span>` : ''}${rotulo ? `<span class="sel-situacao ${situacao}">${rotulo}</span>` : ''}</div>
        <div class="sel-desc" title="${esc(item.descricao)}">${esc(item.descricao || 'Sem descrição')}</div>
        <div class="sel-desc sel-meta">${[item.projeto, item.planilha && item.localReal ? rotuloPosto(item.posto) : '', item.referencia].filter(Boolean).map(esc).join(' · ')}</div>
      </div>
      <button type="button" class="editar-local" data-local title="Editar localização" aria-label="Editar localização de ${esc(item.codigo)}">${$('#ico-editar').innerHTML}</button>
      ${marcado ? `<div class="qtd" title="Cópias"><button type="button" data-qtd="-1" aria-label="Menos uma cópia">−</button><input type="number" min="1" max="999" value="${copias}" aria-label="Cópias"><button type="button" data-qtd="1" aria-label="Mais uma cópia">+</button></div>` : ''}
    </li>`;
  }

  function atualizarItemLista(id) {
    const li = $(`#imp-lista .sel-item[data-id="${CSS.escape(id)}"]`);
    const item = estado.catalogo.todos.get(id);
    if (li && item) li.outerHTML = htmlItemLista(item);
  }

  function atualizarContador(total = itensDaLista().length) {
    const n = estado.selecao.size;
    $('#imp-contador').textContent = n ? `${n} selecionado${n > 1 ? 's' : ''} · ${total} na lista` : `${total} na lista`;
  }

  function alternar(id, marcar) {
    if (marcar) estado.selecao.set(id, Math.max(1, Number(estado.layout.copias) || 1));
    else estado.selecao.delete(id);
    atualizarItemLista(id);
    atualizarContador();
    agendarFolhas();
    Sincronia.mudou();
  }

  const ul = $('#imp-lista');
  ul.addEventListener('click', (e) => {
    if (e.target.closest('[data-ampliar]')) return limparFiltros('', $('#imp-busca').value);
    if (e.target.closest('[data-mais]')) {
      estado.limiteLista += POR_PAGINA;
      return renderLista();
    }
    const li = e.target.closest('.sel-item');
    if (!li) return;
    const id = li.dataset.id;
    if (e.target.closest('[data-local]')) return abrirLocal(estado.catalogo.todos.get(id));
    const botaoQtd = e.target.closest('[data-qtd]');
    if (botaoQtd) {
      const atual = estado.selecao.get(id) || 1;
      const novo = Math.min(999, Math.max(1, atual + Number(botaoQtd.dataset.qtd)));
      estado.selecao.set(id, novo);
      $('.qtd input', li).value = novo;
      agendarFolhas();
      Sincronia.mudou();
      return;
    }
    if (e.target.closest('.qtd')) return;
    if (e.target.matches('input[type="checkbox"]')) return alternar(id, e.target.checked);
    alternar(id, !estado.selecao.has(id));
  });
  ul.addEventListener('change', (e) => {
    if (!e.target.matches('.qtd input')) return;
    const id = e.target.closest('.sel-item').dataset.id;
    const valor = Math.min(999, Math.max(1, Math.round(Number(e.target.value)) || 1));
    e.target.value = valor;
    estado.selecao.set(id, valor);
    agendarFolhas();
    Sincronia.mudou();
  });

  let amostra = null;
  function mostrarAmostra(item) {
    amostra = item;
    $('#amostra').hidden = !item;
    $('#amostra-vazia').hidden = !!item;
    if (!item) return;
    $('.logo-amostra').src = estado.config.logo;
    $('#amostra-origem').textContent = item.planilha ? 'Posto a posto · ' + rotuloPosto(item.posto) : 'Cadastro';
    $('#amostra-projeto').textContent = item.projeto || '';
    $('#amostra-sap').textContent = item.codigo;
    $('#amostra-pn').textContent = item.referencia || '';
    $('#amostra-desc').textContent = item.descricao || '';
    $('#amostra-local').textContent = item.endereco || '';
  }
  $('#amostra-adicionar').addEventListener('click', () => { if (amostra) alternar(amostra.id, true); });
  $('#amostra-editar').addEventListener('click', () => abrirLocal(amostra));
  $('#importar-topo').addEventListener('click', () => {
    history.replaceState(null, '', '#postos');
    mostrarAba('postos');
    Postos.abrirImportacao();
  });

  let editando = null;
  const dlgLocal = $('#dlg-local');
  const campoLocal = $('#local-valor');
  const erroLocal = $('#local-erro');
  function abrirLocal(item) {
    if (!item) return;
    editando = item;
    $('#local-sap').textContent = item.codigo;
    $('#local-descricao').textContent = item.descricao;
    $('#local-contexto').textContent = [item.projeto, item.planilha ? rotuloPosto(item.posto) : 'Cadastro', item.referencia].filter(Boolean).join(' · ');
    $('#local-dica').textContent = item.planilha
      ? 'Vale apenas para este material, modelo e posto. Sem endereço, a etiqueta usa o posto informado.'
      : 'Altera apenas o endereço desta etiqueta no cadastro.';
    campoLocal.value = item.planilha ? item.localReal : item.endereco;
    erroLocal.hidden = true;
    $('#local-salvar').disabled = false;
    dlgLocal.showModal();
    campoLocal.select();
  }
  $('#local-limpar').addEventListener('click', () => {
    campoLocal.value = '';
    campoLocal.focus();
  });
  $('#form-local').addEventListener('submit', async e => {
    e.preventDefault();
    const i = editando;
    const salvar = $('#local-salvar');
    if (!i || salvar.disabled) return;
    const endereco = campoLocal.value.trim().replace(/\s+/g, ' ');
    const anterior = i.planilha ? i.localReal : i.endereco;
    if (anterior === endereco) return dlgLocal.close();
    const alvo = i.planilha
      ? { origem: 'planilha', ordem: i.ordem, codigo: i.codigoOriginal, partNumber: i.pnOriginal, posto: i.posto }
      : { origem: 'cadastro', id: i.id, codigo: i.codigo };
    salvar.disabled = true;
    erroLocal.hidden = true;
    try {
      await api('PATCH', '/api/locacoes', { ...alvo, projeto: i.projeto, anterior, endereco });
      if (editando === i) dlgLocal.close();
      aviso('Localização atualizada.', 'ok');
      await carregar().catch(() => aviso('Endereço salvo. Atualize a página para recarregar a lista.', 'erro'));
    } catch (err) {
      if (err.status === 409) {
        dlgLocal.close();
        aviso(err.message, 'erro');
        await carregar().catch(() => {});
      } else {
        erroLocal.textContent = err.message;
        erroLocal.hidden = false;
      }
    } finally {
      salvar.disabled = false;
    }
  });

  let atrasoBusca;
  $('#imp-busca').addEventListener('input', () => {
    clearTimeout(atrasoBusca);
    atrasoBusca = setTimeout(() => {
      estado.limiteLista = POR_PAGINA;
      ul.scrollTop = 0;
      renderLista();
    }, 120);
  });
  $('#imp-posto').addEventListener('change', () => {
    estado.limiteLista = POR_PAGINA;
    ul.scrollTop = 0;
    renderLista();
  });
  $('#imp-cadastro').addEventListener('change', () => {
    atualizarPostos();
    estado.limiteLista = POR_PAGINA;
    ul.scrollTop = 0;
    renderLista();
  });
  $('#imp-projeto').addEventListener('change', () => {
    $('#imp-cadastro').checked = false;
    $('#imp-posto').value = '*';
    atualizarPostos();
    $('#imp-situacao').value = 'todos';
    atualizarComparacao();
    estado.limiteLista = POR_PAGINA;
    ul.scrollTop = 0;
    renderLista();
  });
  $('#imp-comparar').addEventListener('change', () => {
    $('#imp-situacao').disabled = !$('#imp-comparar').value;
    if (!$('#imp-comparar').value) $('#imp-situacao').value = 'todos';
    estado.limiteLista = POR_PAGINA;
    ul.scrollTop = 0;
    renderLista();
  });
  $('#imp-situacao').addEventListener('change', () => {
    estado.limiteLista = POR_PAGINA;
    ul.scrollTop = 0;
    renderLista();
  });
  $('#imp-ordem').addEventListener('change', () => {
    renderLista();
    agendarFolhas();
  });
  $('#imp-todos').addEventListener('click', () => {
    const copias = Math.max(1, Number(estado.layout.copias) || 1);
    for (const item of itensDaLista()) if (!estado.selecao.has(item.id)) estado.selecao.set(item.id, copias);
    renderLista();
    agendarFolhas();
    Sincronia.mudou();
  });
  $('#imp-limpar').addEventListener('click', () => {
    estado.selecao.clear();
    renderLista();
    agendarFolhas();
    Sincronia.mudou();
  });

  // ---------------------------------------------------------------------------
  // Aba Imprimir — layout e folhas
  // ---------------------------------------------------------------------------

  function geometria(l) {
    let [pw, ph] = PAPEIS[l.papel] || PAPEIS.A4;
    if (l.orientacao === 'paisagem') [pw, ph] = [ph, pw];
    const w = Number(l.largura) || 0;
    const h = Number(l.altura) || 0;
    const m = Math.max(0, Number(l.margem) || 0);
    const gap = Math.max(0, Number(l.espaco) || 0);
    const cols = w > 0 ? Math.max(0, Math.floor((pw - 2 * m + gap + 0.001) / (w + gap))) : 0;
    const rows = h > 0 ? Math.max(0, Math.floor((ph - 2 * m + gap + 0.001) / (h + gap))) : 0;
    const usadoW = cols * w + Math.max(0, cols - 1) * gap;
    const usadoH = rows * h + Math.max(0, rows - 1) * gap;
    return {
      pw,
      ph,
      w,
      h,
      gap,
      cols,
      rows,
      ml: l.centralizar ? (pw - usadoW) / 2 : m,
      mt: l.centralizar ? (ph - usadoH) / 2 : m,
      porFolha: cols * rows,
    };
  }

  function aplicarVariaveis(el, g) {
    const vars = { '--pw': g.pw, '--ph': g.ph, '--w': g.w, '--h': g.h, '--gap': g.gap, '--ml': g.ml, '--mt': g.mt };
    for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, `${v}mm`);
    el.style.setProperty('--cols', g.cols);
    const lc = estado.layout;
    el.style.setProperty('--c-geral', corValida(lc.corTexto));
    for (const [campo, variavel] of Object.entries(CORES)) el.style.setProperty(variavel, corValida(lc[campo], corValida(lc.corTexto)));
    el.style.setProperty('--c-logo', corValida(lc.corLogo));
    el.style.setProperty('--logo-url', `url("${String(estado.config.logo).replace(/["\\]/g, '')}")`);
    const l = estado.layout;
    for (const [campo, variavel] of Object.entries(TAMANHOS)) el.style.setProperty(variavel, (Number(l[campo]) || 100) / 100);
    el.style.setProperty('--linhas-descricao', Math.min(3, Math.max(1, Number(l.linhasDescricao) || 2)));
  }

  // Endereço com o último trecho em destaque: "00.PALLET.02" -> "00.PALLET." + "02"
  function partesEndereco(endereco) {
    const texto = String(endereco || '');
    const corte = Math.max(texto.lastIndexOf('.'), texto.lastIndexOf('-'));
    return corte > 0 && corte < texto.length - 1 ? [texto.slice(0, corte + 1), texto.slice(corte + 1)] : ['', texto];
  }

  function htmlEtiquetaDestaque(item, s) {
    const l = estado.layout;
    const [inicio, fim] = partesEndereco(item.endereco);
    const posto = item.posto === '½' ? 'POSTO 0/MEIO' : item.posto !== undefined && item.posto !== '' ? `POSTO ${esc(item.posto)}` : '';
    const topo =
      l.verLogo || l.verProjeto
        ? `<div class="etq-topo">${l.verLogo ? '<span class="etq-logo etq-logo-cor etq-logo-neon" role="img" aria-label="Logo"></span>' : '<span></span>'}${l.verProjeto ? `<span class="etq-projeto"${s('projeto')}>${esc(item.projeto)}</span>` : ''}</div>`
        : '';
    const bloco =
      l.verEndereco && item.endereco
        ? `<div class="etq-bloco">${posto ? `<span class="etq-posto">${posto}</span>` : ''}<span class="etq-end"${s('endereco')}>${esc(inicio)}</span><span class="etq-end-fim">${esc(fim)}</span></div>`
        : '';
    return `<div class="etq etq-destaque${bloco ? '' : ' sem-bloco'}">
      <div class="etq-info">
        ${topo}
        <div class="etq-codigo"${s('codigo')}>${esc(item.codigo)}</div>
        ${l.verReferencia && item.referencia ? `<div class="etq-ref"${s('referencia')}>${esc(item.referencia)}</div>` : ''}
        ${l.verBom && item.bom ? `<div class="etq-bom"${s('bom')}>${esc(item.bom)}</div>` : ''}
        ${l.verDescricao ? `<div class="etq-rodape"><span class="etq-desc"${s('descricao')}>${esc(item.descricao)}</span></div>` : ''}
      </div>
      ${bloco}
    </div>`;
  }

  function htmlEtiqueta(item, { escalas = {}, classes = '' } = {}) {
    const l = estado.layout;
    const s = (k) => (escalas[k] && escalas[k] < 1 ? ` style="--s:${escalas[k]}"` : '');
    if (l.estilo === 'destaque') return htmlEtiquetaDestaque(item, s).replace('<div class="etq etq-destaque', `<div class="etq${classes} etq-destaque`);
    const topo =
      l.verLogo || l.verProjeto
        ? `<div class="etq-topo">${l.verLogo ? (l.logoOriginal ? `<img class="etq-logo" src="${esc(estado.config.logo)}" alt="">` : '<span class="etq-logo etq-logo-cor" role="img" aria-label="Logo"></span>') : '<span></span>'}${l.verProjeto ? `<span class="etq-projeto"${s('projeto')}>${esc(item.projeto)}</span>` : ''}</div>`
        : '';
    const rodape =
      l.verDescricao || l.verEndereco
        ? `<div class="etq-rodape">${l.verDescricao ? `<span class="etq-desc"${s('descricao')}>${esc(item.descricao)}</span>` : '<span class="etq-desc"></span>'}${l.verEndereco ? `<span class="etq-end"${s('endereco')}>${esc(item.endereco)}</span>` : ''}</div>`
        : '';
    return `<div class="etq${classes}">
      <div class="etq-info">
        ${topo}
        <div class="etq-codigo"${s('codigo')}>${esc(item.codigo)}</div>
        ${l.verReferencia && item.referencia ? `<div class="etq-ref"${s('referencia')}>${esc(item.referencia)}</div>` : ''}
        ${l.verBom && item.bom ? `<div class="etq-bom"${s('bom')}>${esc(item.bom)}</div>` : ''}
        ${rodape}
      </div>
    </div>`;
  }

  // Diminui a fonte dos textos que não cabem na etiqueta (em vez de cortar como no Excel).
  const UMA_LINHA = [
    ['projeto', '.etq-projeto'],
    ['codigo', '.etq-codigo'],
    ['referencia', '.etq-ref'],
    ['bom', '.etq-bom'],
    ['endereco', '.etq-end'],
  ];
  const cacheEscalas = new Map();

  function medirEscalas(itens, g) {
    const l = estado.layout;
    const chaveLayout = [g.w, g.h, estado.config.logo, l.estilo, l.linhasDescricao, ...Object.keys(TAMANHOS).map((k) => l[k]), ...Object.keys(l).filter((k) => k.startsWith('ver')).map((k) => l[k])].join('|');
    const chave = (i) => `${chaveLayout}|${i.codigo}|${i.referencia}|${i.bom}|${i.descricao}|${i.endereco}|${i.projeto}`;
    const faltando = itens.filter((i) => !cacheEscalas.has(chave(i)));
    if (faltando.length) {
      const medidor = $('#medidor');
      aplicarVariaveis(medidor, g);
      medidor.innerHTML = faltando.map((i) => htmlEtiqueta(i)).join('');
      const etiquetas = Array.from(medidor.children);
      const escalas = etiquetas.map(() => ({}));

      // 1) textos de uma linha: reduz na proporção exata do que sobrou
      const leituras = etiquetas.map((el) =>
        UMA_LINHA.map(([, sel]) => {
          const alvo = $(sel, el);
          return alvo && alvo.scrollWidth > alvo.clientWidth + 0.5 ? alvo.clientWidth / alvo.scrollWidth : 1;
        }),
      );
      etiquetas.forEach((el, k) => {
        UMA_LINHA.forEach(([campo, sel], j) => {
          if (leituras[k][j] >= 1) return;
          const s = Math.max(0.5, Math.floor(leituras[k][j] * 100) / 100 - 0.01);
          escalas[k][campo] = s;
          $(sel, el).style.setProperty('--s', s);
        });
      });

      // 2) descrição: até 2 linhas, diminuindo aos poucos se não couber (sem ficar ilegível;
      //    o que ainda sobrar termina em "…")
      const descricoes = etiquetas.map((el) => $('.etq-desc', el));
      for (let passo = 0; passo < 4; passo++) {
        const sobrando = descricoes.map((d) => Boolean(d) && d.scrollHeight > d.clientHeight + 0.5);
        if (!sobrando.some(Boolean)) break;
        sobrando.forEach((s, k) => {
          if (!s) return;
          const atual = escalas[k].descricao || 1;
          if (atual <= 0.76) return;
          escalas[k].descricao = Math.round((atual - 0.08) * 100) / 100;
          descricoes[k].style.setProperty('--s', escalas[k].descricao);
        });
      }
      // 3) marca as etiquetas em que o texto não coube na altura (letra grande demais)
      etiquetas.forEach((el, k) => {
        const info = $('.etq-info', el);
        const necessario = Array.from(info.children).reduce((soma, filho) => soma + filho.scrollHeight, 0);
        escalas[k].naoCoube = necessario > info.clientHeight + 1;
      });
      faltando.forEach((item, k) => cacheEscalas.set(chave(item), escalas[k]));
      medidor.innerHTML = '';
    }
    return new Map(itens.map((i) => [i.id, cacheEscalas.get(chave(i))]));
  }

  let quadroFolhas = 0;
  function agendarFolhas() {
    cancelAnimationFrame(quadroFolhas);
    quadroFolhas = requestAnimationFrame(renderFolhas);
  }

  function renderFolhas() {
    quadroFolhas = 0;
    const l = estado.layout;
    const g = geometria(l);
    const folhas = $('#imp-folhas');
    const selecionados = ordenar(
      [...estado.selecao.keys()].map(id => estado.catalogo.todos.get(id)).filter(Boolean),
      $('#imp-ordem').value,
    );
    const total = selecionados.reduce((s, i) => s + estado.selecao.get(i.id), 0);

    $('#imp-layout-info').textContent = g.porFolha
      ? `Cabem ${g.cols} × ${g.rows} = ${g.porFolha} etiquetas por folha.`
      : 'A etiqueta não cabe na folha com essas medidas. Diminua o tamanho ou a margem.';
    $('#estilo-pagina').textContent = `@page { size: ${g.pw}mm ${g.ph}mm; margin: 0; }`;
    folhas.style.zoom = estado.zoom / 100;

    if (!total || !g.porFolha) {
      folhas.innerHTML = '';
      $('#imp-vazio').hidden = Boolean(total);
      $('#imp-resumo').textContent = total ? 'Ajuste o tamanho da etiqueta' : 'Nenhuma etiqueta selecionada';
      $('#imp-imprimir').disabled = true;
      return;
    }

    const escalas = medirEscalas(selecionados, g);
    const naoCouberam = selecionados.filter((i) => escalas.get(i.id)?.naoCoube).length;
    if (naoCouberam) {
      $('#imp-layout-info').textContent += ` Atenção: em ${naoCouberam} material(is) o texto não coube na altura — diminua as letras, tire algum campo ou aumente a altura da etiqueta.`;
    }
    $('#imp-layout-info').classList.toggle('alerta', naoCouberam > 0);
    const pular = Math.min(Math.max(0, Math.floor(Number(l.pular) || 0)), g.porFolha - 1);
    const posicoes = Array(pular).fill(null);
    for (const item of selecionados) for (let c = 0; c < estado.selecao.get(item.id); c++) posicoes.push(item);

    const paginas = [];
    for (let i = 0; i < posicoes.length; i += g.porFolha) paginas.push(posicoes.slice(i, i + g.porFolha));
    const classeFolha = `folha${l.corte ? ' corte' : ''}${l.corte && g.gap > 0 ? ' separadas' : ''}`;
    folhas.innerHTML = paginas
      .map((pagina) => {
        const html = pagina.map((item, idx) => {
          const classes = `${idx % g.cols === 0 ? ' col0' : ''}${idx < g.cols ? ' lin0' : ''}${item ? '' : ' vazia'}`;
          if (!item) return `<div class="etq${classes}"></div>`;
          return htmlEtiqueta(item, { escalas: escalas.get(item.id), classes });
        });
        return `<div class="${classeFolha}">${html.join('')}</div>`;
      })
      .join('');
    aplicarVariaveis(folhas, g);
    $('#imp-vazio').hidden = true;
    $('#imp-resumo').innerHTML = `${total} etiqueta${total > 1 ? 's' : ''} · ${paginas.length} folha${paginas.length > 1 ? 's' : ''}<small>${g.porFolha} por folha</small>`;
    $('#imp-imprimir').disabled = false;
  }

  // Formulário de layout
  const formLayout = $('#imp-layout');
  function preencherLayout() {
    for (const [nome, valor] of Object.entries(estado.layout)) {
      const campo = formLayout.elements[nome];
      if (!campo) continue;
      if (campo.type === 'checkbox') campo.checked = Boolean(valor);
      else campo.value = valor;
      if (campo.type === 'range') campo.nextElementSibling.textContent = `${valor}%`;
    }
    $('#cor-logo').hidden = Boolean(estado.layout.logoOriginal);
  }
  formLayout.addEventListener('input', (e) => {
    const campo = e.target;
    if (!campo.name) return;
    const l = estado.layout;
    if (campo.type === 'checkbox') l[campo.name] = campo.checked;
    else if (campo.type === 'number' || campo.type === 'range') {
      if (campo.value === '' || !Number.isFinite(Number(campo.value))) return;
      l[campo.name] = Number(campo.value);
    } else l[campo.name] = campo.value;

    if (campo.name === 'modelo' && MODELOS[campo.value]) Object.assign(l, MODELOS[campo.value]);
    // Mudar a cor de "todo o texto" pinta todos os campos; depois cada um pode ser ajustado.
    if (campo.name === 'corTexto') for (const c of Object.keys(CORES)) l[c] = campo.value;
    if (campo.name === 'largura' || campo.name === 'altura') {
      const modelo = Object.entries(MODELOS).find(([, m]) => m.largura === l.largura && m.altura === l.altura);
      l.modelo = modelo ? modelo[0] : 'personalizado';
    }
    preencherLayout();
    gravarLocal('etiquetas.layout', l);
    agendarFolhas();
  });
  formLayout.addEventListener('submit', (e) => e.preventDefault());
  $('#imp-layout-padrao').addEventListener('click', () => {
    estado.layout = { ...LAYOUT_PADRAO };
    preencherLayout();
    gravarLocal('etiquetas.layout', estado.layout);
    agendarFolhas();
  });
  // Botões − / + ao lado das letras
  formLayout.addEventListener('click', (e) => {
    const botao = e.target.closest('[data-passo]');
    if (!botao) return;
    const faixa = botao.parentElement.querySelector('input[type="range"]');
    faixa.value = Number(faixa.value) + Number(botao.dataset.passo);
    faixa.dispatchEvent(new Event('input', { bubbles: true }));
  });
  $('#imp-layout-botao').addEventListener('click', (e) => {
    formLayout.hidden = !formLayout.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!formLayout.hidden));
  });
  $('#imp-zoom').value = estado.zoom;
  $('#imp-zoom').addEventListener('input', (e) => {
    estado.zoom = Number(e.target.value);
    $('#imp-folhas').style.zoom = estado.zoom / 100;
    gravarLocal('etiquetas.zoom', estado.zoom);
  });
  $('#imp-imprimir').addEventListener('click', () => {
    if (quadroFolhas) renderFolhas();
    // Espera o logo carregar para ele não sair em branco na impressão.
    const pendentes = $$('#imp-folhas img')
      .filter((img) => !img.complete)
      .map(
        (img) =>
          new Promise((pronto) => {
            img.addEventListener('load', pronto, { once: true });
            img.addEventListener('error', pronto, { once: true });
          }),
      );
    Promise.all(pendentes).then(() => window.print());
  });

  // ---------------------------------------------------------------------------
  // Aba Materiais
  // ---------------------------------------------------------------------------

  function itensDaTabela() {
    let lista = Catalogo.buscar(estado.catalogo.cadastro, $('#mat-busca').value);
    if ($('#mat-sem-foto').checked) lista = lista.filter((i) => !fotoDe(i.codigo));
    return ordenar(lista, 'codigo');
  }

  $('#mat-ver-planilhas').addEventListener('click', () => {
    limparFiltros('', $('#mat-busca').value);
    history.replaceState(null, '', '#imprimir');
    mostrarAba('imprimir');
  });

  function renderTabela() {
    const busca = $('#mat-busca').value.trim();
    const posicoes = busca ? Catalogo.buscar([...estado.catalogo.porModelo.values()].flat(), busca).length : 0;
    $('#mat-planilhas').hidden = !posicoes;
    if (posicoes) $('#mat-ver-planilhas').textContent = `Ver resultados de Posto a posto em Imprimir (${posicoes} posições)`;
    const lista = itensDaTabela();
    const visiveis = lista.slice(0, estado.limiteTabela);
    $('#mat-corpo').innerHTML = visiveis
      .map((i) => {
        const foto = fotoDe(i.codigo);
        const miniatura = foto
          ? `<button class="miniatura" data-acao="foto" style="background-image:url('${esc(urlFoto(foto))}')" title="${foto.origem === 'internet' ? 'Foto da internet — clique para enviar uma foto tirada no local' : 'Trocar foto'}" aria-label="Trocar foto de ${esc(i.codigo)}">${foto.origem === 'internet' ? '<span class="selo-web">web</span>' : ''}</button>`
          : `<button class="miniatura sem" data-acao="foto" title="Adicionar foto">+ foto</button>`;
        return `<tr data-id="${esc(i.id)}">
          <td class="col-check"><input type="checkbox" class="mat-check" ${estado.marcadosTabela.has(i.id) ? 'checked' : ''} aria-label="Selecionar ${esc(i.codigo)}"></td>
          <td>${miniatura}</td>
          <td class="codigo">${esc(i.codigo)}</td>
          <td class="desc">${esc(i.descricao)}</td>
          <td>${esc(i.referencia)}</td>
          <td class="nowrap">${esc(i.bom)}</td>
          <td class="nowrap"><button class="end-link" type="button" data-acao="local" title="Editar localização">${esc(i.endereco || '+ Local')} ${$('#ico-editar').innerHTML}</button></td>
          <td class="nowrap">${esc(i.projeto)}</td>
          <td class="col-acoes"><a class="botao pequeno" href="/m/${esc(encodeURIComponent(i.codigo))}" target="_blank" rel="noopener">Ver página</a> <button class="botao pequeno" data-acao="editar">Editar</button></td>
        </tr>`;
      })
      .join('');
    $('#mat-vazio').hidden = estado.itens.length > 0;
    $('#mat-mais').hidden = lista.length <= visiveis.length;
    $('#mat-mais').textContent = `Mostrar mais (${lista.length - visiveis.length})`;
    $('#mat-check-todos').checked = visiveis.length > 0 && visiveis.every((i) => estado.marcadosTabela.has(i.id));
    $('#mat-excluir-sel').hidden = estado.marcadosTabela.size === 0;
    atualizarBotaoWeb();
    $('#mat-excluir-sel').textContent = `Excluir selecionados (${estado.marcadosTabela.size})`;

    const codigos = new Set(estado.itens.map((i) => i.codigo.toUpperCase()));
    const semFoto = [...codigos].filter((c) => !estado.fotosPorCodigo.has(c)).length;
    const daInternet = [...codigos].filter((c) => estado.fotosPorCodigo.get(c)?.origem === 'internet').length;
    $('#mat-estat').innerHTML = estado.itens.length
      ? `<span><strong>${estado.itens.length}</strong> etiquetas cadastradas</span><span><strong>${codigos.size}</strong> códigos diferentes</span><span><strong>${codigos.size - semFoto - daInternet}</strong> com foto do local · <strong>${daInternet}</strong> com foto da internet · <strong>${semFoto}</strong> sem foto</span>${lista.length !== estado.itens.length ? `<span>${lista.length} no filtro</span>` : ''}`
      : '';
  }

  let atrasoTabela;
  $('#mat-busca').addEventListener('input', () => {
    clearTimeout(atrasoTabela);
    atrasoTabela = setTimeout(() => {
      estado.limiteTabela = POR_PAGINA;
      renderTabela();
    }, 120);
  });
  $('#mat-sem-foto').addEventListener('change', () => {
    estado.limiteTabela = POR_PAGINA;
    renderTabela();
  });
  $('#mat-mais').addEventListener('click', () => {
    estado.limiteTabela += POR_PAGINA;
    renderTabela();
  });
  $('#mat-check-todos').addEventListener('change', (e) => {
    for (const i of itensDaTabela().slice(0, estado.limiteTabela)) {
      if (e.target.checked) estado.marcadosTabela.add(i.id);
      else estado.marcadosTabela.delete(i.id);
    }
    renderTabela();
  });

  // Foto rápida: clicar na miniatura já abre o seletor de arquivo.
  const fotoRapida = document.createElement('input');
  fotoRapida.type = 'file';
  fotoRapida.accept = 'image/*';
  fotoRapida.hidden = true;
  document.body.appendChild(fotoRapida);
  let codigoFotoRapida = '';
  fotoRapida.addEventListener('change', async () => {
    const arquivo = fotoRapida.files[0];
    fotoRapida.value = '';
    if (!arquivo) return;
    try {
      await enviarFoto(codigoFotoRapida, arquivo);
      aviso(`Foto de ${codigoFotoRapida} salva.`, 'ok');
      await carregar();
    } catch (err) {
      aviso(err.message, 'erro');
    }
  });

  $('#mat-corpo').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const item = estado.itens.find((i) => i.id === tr.dataset.id);
    const acao = e.target.closest('[data-acao]')?.dataset.acao;
    if (acao === 'local') return abrirLocal(estado.catalogo.todos.get(item.id));
    if (acao === 'foto') {
      codigoFotoRapida = item.codigo;
      fotoRapida.click();
    } else if (acao === 'editar') abrirMaterial(item);
  });
  $('#mat-corpo').addEventListener('change', (e) => {
    if (!e.target.matches('.mat-check')) return;
    const id = e.target.closest('tr').dataset.id;
    if (e.target.checked) estado.marcadosTabela.add(id);
    else estado.marcadosTabela.delete(id);
    renderTabela();
  });
  $('#mat-excluir-sel').addEventListener('click', async () => {
    const n = estado.marcadosTabela.size;
    if (!confirm(`Excluir ${n} material${n > 1 ? 'is' : ''} do cadastro? As fotos continuam guardadas.`)) return;
    try {
      await api('POST', '/api/itens/excluir', { ids: [...estado.marcadosTabela] });
      estado.marcadosTabela.clear();
      aviso(`${n} excluído${n > 1 ? 's' : ''}.`, 'ok');
      await carregar();
    } catch (err) {
      aviso(err.message, 'erro');
    }
  });

  function baixarCsv() {
    const blob = Importar.gerarCsv(ordenar(estado.itens, 'codigo'));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `materiais-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('#mat-exportar').addEventListener('click', baixarCsv);
  $('#cfg-exportar').addEventListener('click', baixarCsv);

  async function enviarFoto(codigo, arquivo) {
    const blob = await reduzirImagem(arquivo);
    return api('PUT', `/api/fotos/${encodeURIComponent(codigo)}`, blob);
  }

  function buscarImagens(termo) {
    return api('GET', `/api/imagens/buscar?q=${encodeURIComponent(termo)}`);
  }

  // Baixa a imagem (pelo servidor) e tira o fundo. Se o site original bloquear,
  // tenta a miniatura do Google.
  async function prepararFotoInternet(resultado) {
    let ultimoErro;
    for (const endereco of [resultado.url, resultado.reserva].filter(Boolean)) {
      try {
        const resp = await api('GET', `/api/imagens/baixar?url=${encodeURIComponent(endereco)}`, undefined, { bruto: true });
        const { blob } = await removerFundo(await resp.blob());
        return { blob, credito: resultado.credito || '' };
      } catch (err) {
        if (err.status === 401) throw err;
        ultimoErro = err;
      }
    }
    throw ultimoErro || new Error('Não foi possível baixar esta imagem.');
  }

  function salvarFotoInternet(codigo, preparada, { substituir = false, somenteSemFoto = false } = {}) {
    const extras = { 'X-Origem': 'internet', 'X-Credito': encodeURIComponent(preparada.credito) };
    if (substituir) extras['X-Substituir'] = '1';
    if (somenteSemFoto) extras['X-Somente-Sem-Foto'] = '1';
    return api('PUT', `/api/fotos/${encodeURIComponent(codigo)}`, preparada.blob, { extras });
  }

  // ---- Fotos da internet em lote ------------------------------------------------

  // Um código SAP por peça; endereços repetidos compartilham a mesma foto.
  function codigosSemFoto() {
    const porCodigo = new Map();
    for (const i of estado.itens) {
      const chave = i.codigo.toUpperCase();
      if (fotoDe(i.codigo)) continue;
      const item = porCodigo.get(chave) || { codigo: i.codigo, descricao: '', refs: new Set() };
      if (i.descricao && !item.descricao) item.descricao = i.descricao;
      const ref = String(i.referencia || '').trim().toUpperCase();
      if (ref && !['-', 'N/A', 'NA', 'SEM REFERÊNCIA', 'SEM REFERENCIA'].includes(ref)) item.refs.add(ref);
      porCodigo.set(chave, item);
    }
    return [...porCodigo.values()].map(({ refs, ...i }) => ({ ...i, referencia: refs.size === 1 ? [...refs][0] : '' }));
  }

  function referenciaValida(ref) {
    return typeof ref === 'string' && ref.length >= 5 && ref.length <= 100 && /\d/.test(ref)
      && /^[A-Z0-9._\/-]+$/i.test(ref);
  }

  // Não aceitar prefixos, outras variantes ou imagens apenas parecidas.
  function correspondeReferencia(resultado, ref) {
    if (!referenciaValida(ref)) return false;
    const alvo = ref.toUpperCase();
    const titulo = String(resultado.titulo || '').toUpperCase();
    let pos = titulo.indexOf(alvo);
    while (pos >= 0) {
      const antes = titulo[pos - 1] || '', depois = titulo[pos + alvo.length] || '';
      if (!/[A-Z0-9._\/-]/.test(antes) && !/[A-Z0-9._\/-]/.test(depois)) return true;
      pos = titulo.indexOf(alvo, pos + 1);
    }
    try {
      return new URL(resultado.pagina).pathname.split('/').some(segmento =>
        decodeURIComponent(segmento).toUpperCase() === alvo);
    } catch { return false; }
  }

  async function buscarPorReferencia(referencia, descricao) {
    const termos = ['"' + referencia + '"' + (descricao ? ' ' + descricao : ''), '"' + referencia + '"'];
    for (const termo of new Set(termos)) {
      const { resultados } = await buscarImagens(termo);
      const exatos = resultados.filter(r => correspondeReferencia(r, referencia));
      if (exatos.length) return exatos;
    }
    return [];
  }

  const lote = { rodando: false, parar: false, feitos: 0, total: 0 };
  function atualizarBotaoWeb() {
    const botao = $('#mat-buscar-web');
    if (lote.rodando) {
      botao.hidden = false;
      botao.textContent = lote.parar ? 'Parando…' : `Buscando ${lote.feitos + 1} de ${lote.total}… (parar)`;
      return;
    }
    const n = codigosSemFoto().length;
    botao.hidden = n === 0;
    botao.textContent = `Buscar fotos por Part Number (${n} sem foto)`;
  }

  $('#mat-buscar-web').addEventListener('click', async () => {
    if (lote.rodando) {
      lote.parar = true;
      return atualizarBotaoWeb();
    }
    const codigos = codigosSemFoto();
    if (!confirm(`Buscar fotos para ${codigos.length} códigos sem foto pelo Part Number de engenharia e descrição?\n\n` +
      'Só serão cadastradas imagens com referência exata identificada no título ou na página de origem. Sem correspondência, o material ficará sem foto para revisão manual. Fotos existentes não serão alteradas. Imagens da internet são referências, não evidência da peça física.')) return;
    Object.assign(lote, { rodando: true, parar: false, feitos: 0, total: codigos.length });
    let naoAchou = 0, semReferencia = 0, jaTinhaFoto = 0, erros = 0;
    try {
      for (const { codigo, descricao, referencia } of codigos) {
        if (lote.parar) break;
        atualizarBotaoWeb();
        try {
          if (fotoDe(codigo)) jaTinhaFoto += 1;
          else if (!referenciaValida(referencia)) semReferencia += 1;
          else {
            const resultados = await buscarPorReferencia(referencia, descricao);
            if (lote.parar) break;
            let foto = null;
            for (const resultado of resultados.slice(0, 3)) {
              if (lote.parar) break;
              try {
                const preparada = await prepararFotoInternet(resultado);
                if (lote.parar) break;
                preparada.credito = [preparada.credito, resultado.pagina].filter(Boolean).join(' · ');
                foto = await salvarFotoInternet(codigo, preparada, { somenteSemFoto: true });
                break;
              } catch (err) {
                if (err.status === 401 || err.status === 409 || err.status === 429) throw err;
              }
            }
            if (lote.parar && !foto) break;
            if (foto) estado.fotosPorCodigo.set(codigo.toUpperCase(), foto);
            else naoAchou += 1;
          }
        } catch (err) {
          if (err.status === 401 || err.status === 429 || err.status === 502) throw err;
          if (err.status === 409) jaTinhaFoto += 1;
          else erros += 1;
        }
        lote.feitos += 1;
        if (lote.feitos % 5 === 0) renderTabela();
      }
      const achou = lote.feitos - naoAchou - semReferencia - jaTinhaFoto - erros;
      aviso(`${achou} foto(s) adicionada(s) · ${naoAchou} sem correspondência · ${semReferencia} sem referência válida ou conflitante · ${jaTinhaFoto} já com foto · ${erros} com erro.`, achou ? 'ok' : 'info');
    } catch (err) {
      aviso(err.message, 'erro');
    } finally {
      lote.rodando = false;
      await carregar();
    }
  });

  // ---- Escolher foto da internet -----------------------------------------------

  const dlgBusca = $('#dlg-busca');
  let resolverBusca = null;
  let resultadosBusca = [];

  async function buscarNaInternet() {
    const termo = $('#busca-termo').value.trim();
    if (!termo) return;
    const grade = $('#busca-resultados');
    $('#busca-status').textContent = 'Buscando…';
    grade.innerHTML = '';
    try {
      const r = await buscarImagens(termo);
      resultadosBusca = r.resultados;
      $('#busca-status').textContent = resultadosBusca.length
        ? `Clique na foto que mais se parece com o material. O fundo é removido automaticamente. (${r.fonte === 'google' ? 'Google Imagens' : `Fotos livres — buscado como “${r.termo}”`})`
        : `Nada encontrado para “${r.termo}”. Tente palavras mais simples, por exemplo só o tipo da peça.`;
      grade.innerHTML = resultadosBusca
        .map(
          (f, i) => `<button type="button" class="resultado" data-i="${i}" title="${esc(f.titulo)}">
            <img src="${esc(f.miniatura || f.url)}" alt="${esc(f.titulo)}" loading="lazy" referrerpolicy="no-referrer"><span>${esc(f.credito)}</span></button>`,
        )
        .join('');
    } catch (err) {
      $('#busca-status').textContent = err.message;
    }
  }

  function escolherFotoInternet(termo) {
    $('#busca-termo').value = termo;
    dlgBusca.showModal();
    buscarNaInternet();
    return new Promise((resolve) => (resolverBusca = resolve));
  }

  $('#form-busca').addEventListener('submit', (e) => {
    e.preventDefault();
    buscarNaInternet();
  });
  $('#busca-resultados').addEventListener('click', async (e) => {
    const botao = e.target.closest('.resultado');
    if (!botao || $('#busca-resultados').classList.contains('carregando')) return;
    $('#busca-resultados').classList.add('carregando');
    $('#busca-status').textContent = 'Baixando a foto e removendo o fundo…';
    try {
      const preparada = await prepararFotoInternet(resultadosBusca[Number(botao.dataset.i)]);
      resolverBusca?.(preparada);
      resolverBusca = null;
      dlgBusca.close();
    } catch (err) {
      $('#busca-status').textContent = `${err.message} Escolha outra foto.`;
      botao.disabled = true;
    } finally {
      $('#busca-resultados').classList.remove('carregando');
    }
  });
  dlgBusca.addEventListener('close', () => {
    resolverBusca?.(null);
    resolverBusca = null;
  });

  // ---- Diálogo de material ----------------------------------------------------

  const dlgMaterial = $('#dlg-material');
  const formMaterial = $('#form-material');
  const material = { item: null, fotoNova: null, removerFoto: false, urlPrevia: '', fotoWeb: null };

  function mostrarFotoDialogo() {
    const area = $('#dlg-foto-area');
    if (material.urlPrevia) URL.revokeObjectURL(material.urlPrevia);
    material.urlPrevia = '';
    let url = '';
    let credito = '';
    if (material.fotoNova) url = material.urlPrevia = URL.createObjectURL(material.fotoNova);
    else if (material.fotoWeb) {
      url = material.urlPrevia = URL.createObjectURL(material.fotoWeb.blob);
      credito = material.fotoWeb.credito;
    } else if (!material.removerFoto && material.item) {
      const foto = fotoDe(material.item.codigo);
      url = urlFoto(foto);
      credito = foto?.credito || '';
    }
    area.classList.toggle('com-foto', Boolean(url));
    area.style.backgroundImage = url ? `url("${url}")` : '';
    area.innerHTML = url
      ? credito
        ? `<span class="credito-foto">${esc(credito)}</span>`
        : ''
      : 'Sem foto. Escolha uma imagem do computador, tire uma foto pelo celular ou busque na internet.';
    $('#dlg-foto-remover').hidden = !url;
  }

  function abrirMaterial(item) {
    material.item = item || null;
    material.fotoNova = null;
    material.removerFoto = false;
    material.fotoWeb = null;
    formMaterial.reset();
    for (const campo of Importar.CAMPOS) formMaterial.elements[campo.id].value = item ? item[campo.id] : '';
    $('#dlg-material-titulo').textContent = item ? `Editar ${item.codigo}` : 'Novo material';
    $('#dlg-excluir').hidden = !item;
    mostrarFotoDialogo();
    dlgMaterial.showModal();
  }

  for (const id of ['#dlg-foto-arquivo', '#dlg-foto-camera']) {
    $(id).addEventListener('change', (e) => {
      const arquivo = e.target.files[0];
      e.target.value = '';
      if (!arquivo) return;
      material.fotoNova = arquivo;
      material.removerFoto = false;
      material.fotoWeb = null;
      mostrarFotoDialogo();
    });
  }
  $('#dlg-foto-remover').addEventListener('click', () => {
    material.fotoNova = null;
    material.fotoWeb = null;
    material.removerFoto = true;
    mostrarFotoDialogo();
  });
  $('#mat-novo').addEventListener('click', () => abrirMaterial(null));

  $('#dlg-foto-web').addEventListener('click', async () => {
    const ref = formMaterial.elements.referencia.value.trim();
    const nome = formMaterial.elements.descricao.value.trim();
    const termo = (ref ? '"' + ref + '" ' + nome : nome || formMaterial.elements.codigo.value.trim()).trim();
    const escolhida = await escolherFotoInternet(termo);
    if (!escolhida) return;
    material.fotoWeb = escolhida;
    material.fotoNova = null;
    material.removerFoto = false;
    mostrarFotoDialogo();
  });

  formMaterial.addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'salvar') return;
    e.preventDefault();
    const dados = Object.fromEntries(Importar.CAMPOS.map((c) => [c.id, formMaterial.elements[c.id].value.trim()]));
    const botao = e.submitter;
    botao.disabled = true;
    try {
      const salvo = material.item ? await api('PUT', `/api/itens/${material.item.id}`, dados) : await api('POST', '/api/itens', dados);
      if (material.fotoNova) await enviarFoto(salvo.codigo, material.fotoNova);
      else if (material.fotoWeb) await salvarFotoInternet(salvo.codigo, material.fotoWeb, { substituir: true });
      else if (material.removerFoto) await api('DELETE', `/api/fotos/${encodeURIComponent(salvo.codigo)}`);
      dlgMaterial.close();
      aviso('Material salvo.', 'ok');
      await carregar();
    } catch (err) {
      aviso(err.message, 'erro');
    } finally {
      botao.disabled = false;
    }
  });
  $('#dlg-excluir').addEventListener('click', async () => {
    if (!material.item || !confirm(`Excluir ${material.item.codigo} (${material.item.endereco || 'sem endereço'}) do cadastro?`)) return;
    try {
      await api('DELETE', `/api/itens/${material.item.id}`);
      dlgMaterial.close();
      aviso('Material excluído.', 'ok');
      await carregar();
    } catch (err) {
      aviso(err.message, 'erro');
    }
  });
  dlgMaterial.addEventListener('close', () => {
    if (material.urlPrevia) URL.revokeObjectURL(material.urlPrevia);
    material.urlPrevia = '';
  });

  // ---- Diálogo de importação ----------------------------------------------------

  const dlgImportar = $('#dlg-importar');
  const imp = { linhas: [], xlsx: null, mapa: {}, cabecalho: true, passo: 1 };

  function passoImportacao(n) {
    imp.passo = n;
    $('#imp-passo1').hidden = n !== 1;
    $('#imp-passo2').hidden = n !== 2;
    $('#imp-voltar').hidden = n !== 2;
    atualizarBotaoImportar();
  }

  function linhasMapeadas() {
    const modelo = $('#imp-modelo-rotulo').hidden ? '' : $('#imp-modelo-arquivo').value.trim();
    const itens = Importar.aplicarMapeamento(imp.linhas, imp.mapa, imp.cabecalho);
    if (modelo) for (const item of itens) item.projeto ||= modelo;
    return itens;
  }
  $('#imp-modelo-arquivo').addEventListener('input', renderPreviaImportacao);

  function linhasValidas() {
    return linhasMapeadas().filter((i) => i.codigo);
  }

  function atualizarBotaoImportar() {
    const botao = $('#imp-confirmar');
    if (imp.passo === 1) {
      botao.textContent = 'Continuar';
      botao.disabled = imp.linhas.length === 0;
    } else {
      const n = linhasValidas().length;
      botao.textContent = `Importar ${n} linha${n === 1 ? '' : 's'}`;
      botao.disabled = n === 0;
    }
  }

  function definirLinhas(linhas) {
    imp.linhas = linhas;
    atualizarBotaoImportar();
  }

  $('#mat-importar').addEventListener('click', () => {
    imp.linhas = [];
    imp.arquivo = '';
    imp.xlsx = null;
    $('#imp-colar').value = '';
    $('#imp-planilha-rotulo').hidden = true;
    $('#form-importar').elements.modo.value = 'adicionar';
    passoImportacao(1);
    dlgImportar.showModal();
  });

  let atrasoColar;
  $('#imp-colar').addEventListener('input', (e) => {
    clearTimeout(atrasoColar);
    atrasoColar = setTimeout(() => {
      imp.xlsx = null;
      imp.arquivo = '';
      $('#imp-planilha-rotulo').hidden = true;
      definirLinhas(Importar.lerTexto(e.target.value));
    }, 150);
  });

  $('#imp-arquivo').addEventListener('change', async (e) => {
    const arquivo = e.target.files[0];
    e.target.value = '';
    if (!arquivo) return;
    try {
      clearTimeout(atrasoColar);
      imp.arquivo = arquivo.name;
      $('#imp-colar').value = '';
      if (/\.xlsx$/i.test(arquivo.name)) {
        imp.xlsx = await Importar.lerXlsx(await arquivo.arrayBuffer());
        const select = $('#imp-planilha');
        select.innerHTML = imp.xlsx.planilhas.map((p, i) => `<option value="${i}">${esc(p.nome)}</option>`).join('');
        const entrada = imp.xlsx.planilhas.findIndex((p) => /entrada|dados|cadastro|lista/i.test(p.nome));
        select.value = String(Math.max(0, entrada));
        $('#imp-planilha-rotulo').hidden = imp.xlsx.planilhas.length < 2;
        await carregarPlanilha();
      } else {
        const bytes = await arquivo.arrayBuffer();
        let texto = new TextDecoder('utf-8').decode(bytes);
        // CSV salvo pelo Excel em português costuma vir em Windows-1252.
        if (texto.includes('�')) texto = new TextDecoder('windows-1252').decode(bytes);
        definirLinhas(Importar.lerTexto(texto.replace(/^﻿/, '')));
      }
      if (imp.linhas.length) $('#imp-confirmar').click();
      else aviso('Não encontrei dados nesse arquivo.', 'erro');
    } catch (err) {
      aviso(err.message, 'erro');
    }
  });

  async function carregarPlanilha() {
    const planilha = imp.xlsx.planilhas[Number($('#imp-planilha').value)];
    definirLinhas(planilha ? await imp.xlsx.linhasDa(planilha) : []);
  }
  $('#imp-planilha').addEventListener('change', async () => {
    await carregarPlanilha();
    if (imp.passo === 2) prepararMapeamento();
  });

  function prepararMapeamento() {
    imp.cabecalho = Importar.pareceCabecalho(imp.linhas[0]);
    $('#imp-cabecalho').checked = imp.cabecalho;
    imp.mapa = Importar.sugerirMapeamento(imp.linhas, imp.cabecalho);
    const temPosto = imp.cabecalho && imp.linhas[0].some(t => /^posto$/i.test(t.trim()));
    $('#imp-modelo-rotulo').hidden = !temPosto || imp.mapa.projeto >= 0;
    $('#imp-modelo-arquivo').value = temPosto ? PostoAPosto.detectarProjeto([], imp.arquivo) : '';
    renderMapeamento();
  }

  function renderMapeamento() {
    const largura = imp.linhas[0]?.length || 0;
    const opcoes = Array.from({ length: largura }, (_, i) => {
      const exemplo = imp.cabecalho ? imp.linhas[0][i] : imp.linhas.find((l) => l[i])?.[i];
      const rotulo = `Coluna ${Importar.nomeColuna(i)}${exemplo ? ` — ${exemplo.slice(0, 30)}` : ''}`;
      return `<option value="${i}">${esc(rotulo)}</option>`;
    }).join('');
    $('#imp-mapa').innerHTML = Importar.CAMPOS.map(
      (c) => `<label>${esc(c.nome)}${c.obrigatorio ? ' *' : ''}<select data-campo="${c.id}"><option value="-1">— não importar —</option>${opcoes}</select></label>`,
    ).join('');
    for (const select of $$('#imp-mapa select')) select.value = String(imp.mapa[select.dataset.campo] ?? -1);
    renderPreviaImportacao();
  }

  function renderPreviaImportacao() {
    const itens = linhasMapeadas().slice(0, 8);
    $('#imp-previa').innerHTML =
      `<thead><tr>${Importar.CAMPOS.map((c) => `<th>${esc(c.nome)}</th>`).join('')}</tr></thead>` +
      `<tbody>${itens.map((i) => `<tr>${Importar.CAMPOS.map((c) => (i[c.id] ? `<td>${esc(i[c.id])}</td>` : '<td class="faltando">—</td>')).join('')}</tr>`).join('')}</tbody>`;
    atualizarBotaoImportar();
  }

  $('#imp-mapa').addEventListener('change', (e) => {
    imp.mapa[e.target.dataset.campo] = Number(e.target.value);
    renderPreviaImportacao();
  });
  $('#imp-cabecalho').addEventListener('change', (e) => {
    imp.cabecalho = e.target.checked;
    renderMapeamento();
  });
  $('#imp-voltar').addEventListener('click', () => passoImportacao(1));

  $('#imp-confirmar').addEventListener('click', async (e) => {
    if (imp.passo === 1) {
      prepararMapeamento();
      return passoImportacao(2);
    }
    const itens = linhasValidas();
    const modo = $('#form-importar').elements.modo.value;
    if (modo === 'substituir' && !confirm(`Isto apaga os ${estado.itens.length} materiais atuais e deixa só os ${itens.length} da planilha. Continuar?`)) return;
    const botao = e.currentTarget;
    botao.disabled = true;
    try {
      const r = await api('POST', '/api/itens/importar', { modo, itens });
      dlgImportar.close();
      $('#mat-busca').value = '';
      $('#mat-sem-foto').checked = false;
      estado.limiteTabela = POR_PAGINA;
      aviso(`Importação concluída: ${r.novos} novos, ${r.atualizados} atualizados${r.ignorados ? `, ${r.ignorados} sem código ignorados` : ''}.`, 'ok');
      await carregar();
      limparFiltros('', '', true);
    } catch (err) {
      aviso(err.message, 'erro');
    } finally {
      botao.disabled = false;
    }
  });

  // ---------------------------------------------------------------------------
  // Aba Configurações
  // ---------------------------------------------------------------------------

  function renderConfig() {
    const c = estado.config;
    $('#cfg-google-status').innerHTML = c.buscaGoogle
      ? '<strong>Ativa.</strong> As fotos são buscadas no Google Imagens.'
      : '<strong>Sem chave do Google.</strong> Por enquanto as fotos vêm de bancos de fotos livres (Wikimedia Commons e Openverse), que têm menos peças. Para buscar no Google:';
    $('.passos').hidden = c.buscaGoogle;
    $('#cfg-logo-img').src = c.logo;
    $('#cfg-logo-padrao').hidden = !c.logoPersonalizado;

    $('#cfg-pin-status').textContent = c.temPin
      ? 'O cadastro está protegido. Qualquer pessoa pode ver e imprimir, mas só quem sabe o PIN altera materiais e fotos.'
      : 'Sem PIN: qualquer pessoa que acessar o site pode alterar o cadastro e as fotos. Recomendado definir um PIN.';
    $('#cfg-pin-remover').hidden = !c.temPin;
    $('#cfg-pin-form button.primario').textContent = c.temPin ? 'Trocar PIN' : 'Definir PIN';
  }

  $('#cfg-logo-arquivo').addEventListener('change', async (e) => {
    const arquivo = e.target.files[0];
    e.target.value = '';
    if (!arquivo) return;
    try {
      await api('PUT', '/api/logo', arquivo);
      aviso('Logo atualizado.', 'ok');
      await carregar();
    } catch (err) {
      aviso(err.message, 'erro');
    }
  });
  $('#cfg-logo-padrao').addEventListener('click', async () => {
    try {
      await api('DELETE', '/api/logo');
      await carregar();
    } catch (err) {
      aviso(err.message, 'erro');
    }
  });
  $('#cfg-pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const novo = $('#cfg-pin-novo').value.trim();
    if (novo.length < 4) return aviso('O PIN precisa ter pelo menos 4 caracteres.', 'erro');
    try {
      estado.config = await api('PUT', '/api/config/pin', { novo });
      gravarLocal('etiquetas.pin', novo);
      $('#cfg-pin-novo').value = '';
      aviso('PIN definido. Guarde-o em local seguro.', 'ok');
      renderConfig();
    } catch (err) {
      aviso(err.message, 'erro');
    }
  });
  $('#cfg-pin-remover').addEventListener('click', async () => {
    if (!confirm('Remover o PIN? Qualquer pessoa poderá alterar o cadastro.')) return;
    try {
      estado.config = await api('PUT', '/api/config/pin', { novo: '' });
      gravarLocal('etiquetas.pin', null);
      aviso('PIN removido.', 'ok');
      renderConfig();
    } catch (err) {
      aviso(err.message, 'erro');
    }
  });

  // Botões "Cancelar" dos diálogos
  document.addEventListener('click', (e) => {
    const botao = e.target.closest('dialog [data-fechar]');
    if (botao) botao.closest('dialog').close('cancelar');
  });

  // ---------------------------------------------------------------------------
  // Seleção compartilhada: o que é marcado num aparelho (ex.: celular na linha)
  // aparece marcado nos outros (ex.: PC da impressora), com as quantidades.
  // ---------------------------------------------------------------------------
  const Sincronia = (() => {
    const CHAVE_APARELHO = 'etiquetas:aparelho';
    let aparelho = lerLocal(CHAVE_APARELHO, '');
    if (!aparelho) {
      aparelho = Math.random().toString(36).slice(2, 12);
      gravarLocal(CHAVE_APARELHO, aparelho);
    }
    let versao = 0;
    let pronto = false;
    let pendente = false;
    let enviando = false;
    let timer = null;
    const hora = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const status = (texto, erro = false) => {
      const el = $('#imp-sync');
      if (!el) return;
      el.textContent = texto;
      el.classList.toggle('erro', erro);
    };

    function mudou() {
      if (!pronto) return;
      pendente = true;
      clearTimeout(timer);
      timer = setTimeout(enviar, 500);
      status('Salvando seleção…');
    }

    async function enviar() {
      if (enviando) {
        timer = setTimeout(enviar, 300);
        return;
      }
      enviando = true;
      pendente = false;
      try {
        const r = await api('PUT', '/api/selecao', { itens: [...estado.selecao], aparelho });
        versao = r.versao;
        status(`Seleção salva às ${hora()} · aparece nos outros aparelhos`);
      } catch {
        pendente = true;
        status('Sem conexão: a seleção ainda não foi para os outros aparelhos', true);
        clearTimeout(timer);
        timer = setTimeout(enviar, 5000);
      } finally {
        enviando = false;
      }
    }

    function aplicar(r) {
      const ul = $('#imp-lista');
      const rolagem = ul.scrollTop;
      estado.selecao = new Map(r.itens.filter(([id]) => estado.catalogo.todos.has(id)));
      renderLista();
      ul.scrollTop = rolagem;
      agendarFolhas();
      if (r.aparelho && r.aparelho !== aparelho) status(`Seleção atualizada por outro aparelho às ${hora()}`);
    }

    async function buscar() {
      if (!pronto || pendente || enviando || document.hidden) return;
      try {
        const r = await api('GET', '/api/selecao');
        if (r.versao > versao && !pendente && !enviando) {
          versao = r.versao;
          aplicar(r);
        }
      } catch {
        /* sem rede: tenta de novo no próximo ciclo */
      }
    }

    async function iniciar() {
      try {
        const r = await api('GET', '/api/selecao');
        versao = r.versao || 0;
        if (r.itens.length && !estado.selecao.size) aplicar(r);
        status(r.itens.length ? 'Seleção compartilhada entre aparelhos' : '');
      } catch {
        status('Seleção só neste aparelho (sem conexão)', true);
      }
      pronto = true;
      setInterval(buscar, 4000);
      document.addEventListener('visibilitychange', buscar);
      window.addEventListener('focus', buscar);
    }

    return { mudou, iniciar };
  })();

  // ---------------------------------------------------------------------------
  // Início
  // ---------------------------------------------------------------------------

  // Atualiza a impressão assim que as listas de postos mudam.
  Postos.iniciar({
    editarLocal: (modelo, ordem) => abrirLocal(estado.catalogo.porModelo.get(modelo)?.[ordem]),
    itensCadastro: () => estado.itens,
    listasMudaram: (listas) => {
      estado.postosListas = listas;
      atualizarCatalogo();
      atualizarProjetos();
      atualizarPostos();
      renderLista();
      renderTabela();
      agendarFolhas();
    },
    aoImportar: (modelo) => {
      limparFiltros(modelo);
    },
  });
  preencherLayout();
  mostrarAba(location.hash.slice(1));
  carregar()
    .then(() => Sincronia.iniciar())
    .catch((err) => aviso(`Não foi possível carregar os dados: ${err.message}`, 'erro'));
})();
