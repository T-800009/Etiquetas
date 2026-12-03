'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Catalogo = require('../public/catalogo.js');
const Importar = require('../public/importar.js');
const P = require('../public/posto-a-posto.js');

const linhas = [
  ['Posto', 'Material SAP', 'Part number', 'Descrição'],
  ['P0', '10000001-00', 'PX-101', 'Conexão'],
  ['P0/meio', '10000002-00', 'XX-01.45', 'Abraçadeira'],
  ['P1', '10000001-00', 'PX-101', 'Conexão'],
  ['P10', '10000003-00', 'AX/104', 'Tubo'],
];
const [opcao] = P.analisar([{ nome: 'Posto a posto', linhas }]);
const lista = { projeto: 'BC10', itens: opcao.entradas };

test('imprime todas as posições mesmo com cadastro vazio e separa P0, P0/meio, P1 e P10', () => {
  const c = Catalogo.criar([], [lista]);
  assert.equal(opcao.materiais, 3);
  assert.deepEqual(opcao.postos, ['0', '½', '1', '10']);
  assert.equal(c.listar('').length, 4);
  assert.equal(c.listar('BC10', true).length, 0);
  for (const [posto, sap, pn] of linhas.slice(1)) {
    const [i] = Catalogo.buscar(c.listar('BC10'), posto);
    assert.equal(i.codigo, sap);
    assert.equal(i.endereco, posto);
    assert.equal(i.referencia, pn);
    assert.equal(c.todos.get(i.id), i);
  }
  assert.equal(Catalogo.buscar(c.listar('BC10'), 'P1').length, 1);
  assert.equal(Catalogo.buscar(c.listar('BC10'), 'P0').length, 1);
  assert.equal(Catalogo.buscar(c.listar('BC10'), '10000001').length, 2);
  assert.equal(new Set(c.listar('BC10').map(i => i.id)).size, 4);
});

test('acha SAP e PN sem pontuação, descrição sem acento e vários termos', () => {
  const c = Catalogo.criar([], [lista]);
  for (const busca of ['10000002-00', '10000002', '1000000200', 'xx0145', 'XX-01.45', 'abracadeira BC10', 'p0/meio']) {
    assert.deepEqual(Catalogo.buscar(c.listar('BC10'), busca).map(i => i.codigo), ['10000002-00']);
  }
  assert.equal(P.acharMaterial(P.comparar(lista.itens, []).materiais, '1000000200')[0].codigo, '10000002-00');
  assert.equal(Catalogo.buscar(c.listar(''), 'não existe').length, 0);
});

test('preserva cadastro e outros modelos, compara pelo PN e não herda endereço de outro ônibus', () => {
  const cadastro = [{ id: 'abc', codigo: '10000001-00', projeto: 'BC22', endereco: '06.A', descricao: 'Original' }];
  const outra = { projeto: 'BC12', itens: [{ posto: '4', codigo: '', partNumber: 'PX-101', endereco: '04.K' }] };
  const c = Catalogo.criar(cadastro, [lista, outra]);
  assert.equal(c.listar('BC10').length, 4);
  assert.equal(c.listar('BC10', true)[0].endereco, '06.A');
  assert.equal(c.listar('BC10')[0].endereco, 'P0');
  assert.equal(c.listar('BC12')[0].codigo, 'PX-101');
  assert.equal(c.listar('BC12')[0].endereco, '04.K');
  assert.ok(c.pertence(c.listar('BC10')[0], 'BC12'));
  assert.equal(c.pertence(c.listar('BC10')[1], 'BC12'), false);
  assert.equal(cadastro[0].descricao, 'Original');
  assert.equal(Catalogo.criar(cadastro, []).todos.has(c.listar('BC10')[0].id), false);
});

test('evita duplicar a mesma posição em Todos e mantém a etiqueta editada na opção de cadastro', () => {
  const i = { id: 'abc', codigo: '10000001-00', projeto: 'BC10', endereco: 'P0', descricao: 'Editada', bom: 'BOM 1' };
  const c = Catalogo.criar([i], [lista]);
  assert.equal(c.listar('').length, 4);
  assert.equal(c.listar('BC10')[0].bom, 'BOM 1');
  assert.equal(c.todos.get(c.listar('BC10', true)[0].id).descricao, 'Editada');
});

test('Materiais mapeia SAP, PN e endereço sem confundir o posto com o modelo', () => {
  for (const dados of [linhas, linhas.map(l => [...l].reverse())]) {
    const mapa = Importar.sugerirMapeamento(dados, Importar.pareceCabecalho(dados[0]));
    const itens = Importar.aplicarMapeamento(dados, mapa, true);
    assert.equal(itens[1].codigo, '10000002-00');
    assert.equal(itens[1].referencia, 'XX-01.45');
    assert.equal(itens[1].endereco, 'P0/meio');
    assert.equal(itens[1].projeto, '');
  }
});
