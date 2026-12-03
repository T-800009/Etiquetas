// Reúne as etiquetas para consulta e impressão sem gravar posições no cadastro.
'use strict';

const Catalogo = (() => {
  const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const chave = (s) => normalizar(s).replace(/[^a-z0-9]/g, '');

  function indexar(item) {
    const { codigo, referencia, descricao, endereco, projeto, bom, posto } = item;
    const aliases = posto === '½' ? 'p0/meio p½ meio 0,5 posto ½' : posto ? `p${posto} posto ${posto}` : '';
    const texto = normalizar([codigo, referencia, descricao, endereco, projeto, bom, aliases].join(' '));
    return { ...item, texto, sap: chave(codigo), pn: chave(referencia) };
  }

  function buscar(itens, busca) {
    const termos = normalizar(busca).split(/\s+/).filter(Boolean).map(t => [t, chave(t)]);
    if (!termos.length) return itens;
    const posto = /^p(?:osto\s*)?(0\s*\/\s*meio|½|\d{1,2})$/.exec(normalizar(busca));
    if (posto) {
      const numero = /^\d+$/.test(posto[1]) ? String(Number(posto[1])) : '½';
      return itens.filter(i => i.posto === numero || normalizar(i.endereco) === normalizar(busca));
    }
    return itens.filter(i => termos.every(([t, k]) =>
      i.texto.includes(t) || (k && (i.sap.includes(k) || i.pn.includes(k)))));
  }

  function criar(itens, listas) {
    const cadastro = itens.map(indexar);
    const porModelo = new Map();
    const repetidos = new Set();
    const modelosPorMaterial = new Map();
    const todos = new Map(cadastro.map(i => [i.id, i]));
    const posicao = i => JSON.stringify([normalizar(i.projeto), i.sap, normalizar(i.endereco)]);
    const existentes = new Map(cadastro.map(i => [posicao(i), i]));
    for (const lista of listas) {
      const projeto = lista.projeto;
      const posicoes = [];
      porModelo.set(projeto, posicoes);
      for (const [ordem, e] of lista.itens.entries()) {
        const codigo = e.codigo || e.partNumber;
        if (!codigo) continue;
        const posto = e.posto ?? '';
        const rotulo = posto === '½' ? 'P0/meio' : posto !== '' ? 'P' + posto : '';
        const endereco = e.endereco || rotulo;
        const referencia = e.partNumber && e.partNumber !== codigo ? e.partNumber : '';
        const id = 'pp:' + JSON.stringify([projeto, posto, codigo, ordem]);
        const i = indexar({ id, projeto, codigo, referencia, descricao: e.descricao || '', posto, endereco, ordem, localReal: e.endereco || '', codigoOriginal: e.codigo || '', pnOriginal: e.partNumber || '', bom: '', planilha: true });
        for (const k of [i.sap, i.pn]) {
          if (!k) continue;
          if (!modelosPorMaterial.has(k)) modelosPorMaterial.set(k, new Set());
          modelosPorMaterial.get(k).add(projeto);
        }
        // Só reutiliza uma etiqueta no mesmo projeto, código e local.
        const atual = existentes.get(posicao(i));
        if (atual) {
          repetidos.add(atual.id);
          i.bom = atual.bom;
          i.referencia ||= atual.referencia;
          i.descricao ||= atual.descricao;
          Object.assign(i, indexar(i));
        }
        posicoes.push(i);
        todos.set(i.id, i);
      }
    }
    const geral = [...todos.values()].filter(i => !repetidos.has(i.id));
    const pertence = (i, modelo) => [i.sap, i.pn].some(k => modelosPorMaterial.get(k)?.has(modelo));
    function listar(modelo, soCadastro = false) {
      if (!modelo) return soCadastro ? cadastro : geral;
      if (soCadastro) return cadastro.filter(i => pertence(i, modelo) || normalizar(i.projeto) === normalizar(modelo));
      return porModelo.get(modelo) || cadastro.filter(i => normalizar(i.projeto) === normalizar(modelo));
    }
    return { cadastro, todos, porModelo, listar, pertence };
  }
  return { criar, buscar };
})();

if (typeof module !== 'undefined') module.exports = Catalogo;
