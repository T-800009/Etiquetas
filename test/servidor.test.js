'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

let processo;
let base;
let dadosDir;

// Menor JPEG válido o bastante para passar na checagem de tipo.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

async function chamar(metodo, rota, { json, corpo, tipo, pin } = {}) {
  const headers = {};
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  if (tipo) headers['Content-Type'] = tipo;
  if (pin) headers['X-Pin'] = pin;
  const resp = await fetch(base + rota, { method: metodo, headers, body: json !== undefined ? JSON.stringify(json) : corpo });
  const texto = await resp.text();
  let dados = texto;
  try {
    dados = JSON.parse(texto);
  } catch {
    /* resposta não é JSON */
  }
  return { status: resp.status, dados, headers: resp.headers };
}

// Cria configurações de teste: a mesma do site, mas com a IA e a internet trocadas por test/internet-falsa.js.
async function configuracoesDeTeste() {
  const raiz = path.join(__dirname, '..');
  const texto = await fs.readFile(path.join(raiz, 'wrangler.jsonc'), 'utf8');
  const config = JSON.parse(texto.replace(/^\s*\/\/.*$/gm, ''));
  delete config.ai;
  delete config.$schema;
  config.main = path.join(raiz, config.main);
  config.assets.directory = path.join(raiz, config.assets.directory);
  config.vars = { ...config.vars, SERPER_API_KEY: 'chave-teste' };
  config.services = [
    { binding: 'AI', service: 'internet-falsa', entrypoint: 'IaFalsa' },
    { binding: 'INTERNET', service: 'internet-falsa' },
  ];
  const principal = path.join(dadosDir, 'wrangler.json');
  const ia = path.join(dadosDir, 'internet-falsa.json');
  await fs.writeFile(principal, JSON.stringify(config));
  await fs.writeFile(ia, JSON.stringify({ name: 'internet-falsa', main: path.join(__dirname, 'internet-falsa.js'), compatibility_date: config.compatibility_date }));
  return ['-c', principal, '-c', ia];
}

// Sobe o Worker localmente (wrangler dev) com um banco D1 temporário.
async function iniciarWorker() {
  const porta = 8800 + Math.floor(Math.random() * 1000);
  const configs = await configuracoesDeTeste();
  processo = spawn(
    process.execPath,
    [path.join(__dirname, '..', 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'dev', ...configs, '--port', String(porta), '--ip', '127.0.0.1', '--persist-to', path.join(dadosDir, 'd1'), '--show-interactive-dev-session=false'],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  base = `http://127.0.0.1:${porta}`;
  return new Promise((ok, falha) => {
    let saida = '';
    const tempo = setTimeout(() => falha(new Error('wrangler dev não iniciou:\n' + saida)), 60000);
    const ler = (b) => {
      saida += b;
      if (/Ready on/.test(saida)) {
        clearTimeout(tempo);
        ok();
      }
    };
    processo.stdout.on('data', ler);
    processo.stderr.on('data', ler);
    processo.on('exit', (c) => falha(new Error(`wrangler saiu (${c}):\n${saida}`)));
  });
}

before(async () => {
  dadosDir = await fs.mkdtemp(path.join(os.tmpdir(), 'etiquetas-teste-'));
  await iniciarWorker();
});

after(async () => {
  processo.removeAllListeners('exit');
  processo.kill();
  await new Promise((ok) => processo.once('exit', ok));
  await fs.rm(dadosDir, { recursive: true, force: true });
});

test('cadastra, edita e lista materiais', async () => {
  const criado = await chamar('POST', '/api/itens', {
    json: { codigo: ' 13020085-00 ', descricao: 'Porca hexagonal de metal com trava', endereco: '01.A.C2', projeto: 'BC22LE', extra: 'ignorado' },
  });
  assert.equal(criado.status, 201);
  assert.equal(criado.dados.codigo, '13020085-00');
  assert.equal(criado.dados.extra, undefined);

  const editado = await chamar('PUT', `/api/itens/${criado.dados.id}`, { json: { ...criado.dados, bom: 'BOM-1339 e BOM-1268' } });
  assert.equal(editado.status, 200);
  assert.equal(editado.dados.bom, 'BOM-1339 e BOM-1268');

  const lista = await chamar('GET', '/api/itens');
  assert.equal(lista.dados.itens.length, 1);

  const semCodigo = await chamar('POST', '/api/itens', { json: { descricao: 'sem código' } });
  assert.equal(semCodigo.status, 400);
});

test('importação adiciona, atualiza pela chave código+endereço+projeto e ignora linhas sem código', async () => {
  const r = await chamar('POST', '/api/itens/importar', {
    json: {
      modo: 'adicionar',
      itens: [
        { codigo: '13020085-00', descricao: 'Porca atualizada', endereco: '01.A.C2', projeto: 'BC22LE' },
        { codigo: '11701773-00', descricao: 'Suporte de aterramento', endereco: '05.A.C4', projeto: 'BC22LE' },
        { codigo: '11701773-00', descricao: 'Suporte de aterramento', endereco: '07.B.A1', projeto: 'BC22LE' },
        { codigo: '', descricao: 'linha vazia' },
      ],
    },
  });
  assert.equal(r.status, 200);
  assert.deepEqual({ novos: r.dados.novos, atualizados: r.dados.atualizados, ignorados: r.dados.ignorados }, { novos: 2, atualizados: 1, ignorados: 1 });

  const material = await chamar('GET', '/api/material/11701773-00');
  assert.equal(material.status, 200);
  assert.equal(material.dados.itens.length, 2, 'mesmo material em dois endereços');
});

test('foto é ligada ao código e aparece na página do material', async () => {
  const invalida = await chamar('PUT', '/api/fotos/13020085-00', { corpo: Buffer.from('<svg></svg>'), tipo: 'image/svg+xml' });
  assert.equal(invalida.status, 415);

  const enviada = await chamar('PUT', '/api/fotos/13020085-00', { corpo: JPEG, tipo: 'image/jpeg' });
  assert.equal(enviada.status, 200);
  assert.match(enviada.dados.arquivo, /^13020085-00-[0-9a-f]{8}-\w+\.jpg$/);

  const material = await chamar('GET', '/api/material/13020085-00');
  assert.equal(material.dados.foto.arquivo, enviada.dados.arquivo);

  const arquivo = await fetch(`${base}/fotos/${enviada.dados.arquivo}`);
  assert.equal(arquivo.status, 200);
  assert.equal(arquivo.headers.get('content-type'), 'image/jpeg');

  // Trocar a foto substitui a antiga.
  const nova = await chamar('PUT', '/api/fotos/13020085-00', { corpo: JPEG, tipo: 'image/jpeg' });
  assert.notEqual(nova.dados.arquivo, enviada.dados.arquivo);
  assert.equal((await fetch(`${base}/fotos/${enviada.dados.arquivo}`)).status, 404);
  assert.equal((await fetch(`${base}/fotos/${nova.dados.arquivo}`)).status, 200);
});

test('página do QR code é servida para qualquer código', async () => {
  const pagina = await fetch(`${base}/m/13020085-00`);
  assert.equal(pagina.status, 200);
  assert.match(await pagina.text(), /material\.js/);

  const inexistente = await chamar('GET', '/api/material/NAO-EXISTE');
  assert.equal(inexistente.status, 404);
});

test('PIN protege alterações mas não a consulta', async () => {
  const definido = await chamar('PUT', '/api/config/pin', { json: { novo: '4321' } });
  assert.equal(definido.status, 200);
  assert.equal(definido.dados.temPin, true);

  assert.equal((await chamar('POST', '/api/itens', { json: { codigo: 'X1' } })).status, 401);
  assert.equal((await chamar('POST', '/api/itens', { json: { codigo: 'X1' }, pin: '0000' })).status, 401);
  assert.equal((await chamar('POST', '/api/itens', { json: { codigo: 'X1' }, pin: '4321' })).status, 201);
  assert.equal((await chamar('GET', '/api/itens')).status, 200);
  assert.equal((await chamar('GET', '/api/material/13020085-00')).status, 200);

  const removido = await chamar('PUT', '/api/config/pin', { json: { novo: '' }, pin: '4321' });
  assert.equal(removido.dados.temPin, false);
});

test('endereço do QR code é validado e salvo', async () => {
  assert.equal((await chamar('PUT', '/api/config', { json: { urlBase: 'javascript:alert(1)' } })).status, 400);
  const ok = await chamar('PUT', '/api/config', { json: { urlBase: 'http://192.168.0.10:3000/' } });
  assert.equal(ok.dados.urlBase, 'http://192.168.0.10:3000');
});

test('substituir cadastro mantém as fotos', async () => {
  const r = await chamar('POST', '/api/itens/importar', { json: { modo: 'substituir', itens: [{ codigo: '13020085-00', endereco: '09.Z.Z9' }] } });
  assert.equal(r.dados.total, 1);
  const material = await chamar('GET', '/api/material/13020085-00');
  assert.ok(material.dados.foto, 'foto continua ligada ao código');
  assert.equal(material.dados.itens[0].endereco, '09.Z.Z9');
});

test('importação grande vai em blocos numa transação só', async () => {
  const itens = Array.from({ length: 1500 }, (_, i) => ({ codigo: `${20000000 + i}-00`, descricao: 'Parafuso sextavado flangeado M8x20 '.repeat(3), endereco: `0${i % 9}.A.C${i % 6}` }));
  const r = await chamar('POST', '/api/itens/importar', { json: { modo: 'adicionar', itens } });
  assert.equal(r.status, 200);
  assert.equal(r.dados.total, 1501);
  const lista = await chamar('GET', '/api/itens');
  assert.equal(lista.dados.itens.length, 1501);
  assert.equal(lista.dados.itens[1].codigo, '20000000-00', 'mantém a ordem da planilha');
});

test('telas e página do QR code são servidas', async () => {
  const inicio = await fetch(`${base}/`);
  assert.equal(inicio.status, 200);
  assert.match(await inicio.text(), /app\.js/);
  const logo = await fetch(`${base}/logo`);
  assert.equal(logo.status, 200);
  assert.match(logo.headers.get('content-type'), /png/);
});

test('listas posto a posto: importa, substitui pelo nome do projeto e exclui', async () => {
  const r = await chamar('POST', '/api/postos/importar', {
    json: {
      projeto: ' bc22 ',
      arquivo: 'Posto a posto BC22.xlsx',
      origem: 'Aba “Master List” — colunas Posto 0 a Posto 10',
      itens: [
        { posto: '01', codigo: ' 10000001-00 ', partNumber: 'Q0000001', descricao: 'Parafuso', endereco: '08.RACK1.B1', qtde: '2', unidade: 'Pç' },
        { posto: '½', codigo: '', partNumber: 'XX22S01-0002', descricao: 'Suporte', qtde: 'Kit', unidade: 'Pç', extra: 'ignorado' },
        { posto: 'xx', codigo: '10000003-00' },
        { posto: '2', codigo: '', partNumber: '' },
      ],
    },
  });
  assert.equal(r.status, 200);
  assert.equal(r.dados.posicoes, 3, 'linha sem código nem part number é ignorada');

  let lista = await chamar('GET', '/api/postos');
  assert.equal(lista.dados.listas.length, 1);
  const [bc22] = lista.dados.listas;
  assert.equal(bc22.projeto, 'bc22');
  assert.equal(bc22.arquivo, 'Posto a posto BC22.xlsx');
  assert.deepEqual(bc22.itens[0], { posto: '1', codigo: '10000001-00', partNumber: 'Q0000001', descricao: 'Parafuso', endereco: '08.RACK1.B1', qtde: '2', unidade: 'Pç' });
  assert.deepEqual(
    bc22.itens.map((i) => i.posto),
    ['1', '½', ''],
    'posto inválido vira "sem posto"',
  );

  // Importar de novo o mesmo projeto (maiúsculas ou minúsculas) troca a lista inteira.
  const itens = Array.from({ length: 2500 }, (_, i) => ({ posto: String(i % 11), codigo: `${30000000 + i}-00`, descricao: 'Abraçadeira de nylon preta '.repeat(4) }));
  assert.equal((await chamar('POST', '/api/postos/importar', { json: { projeto: 'BC22', itens } })).status, 200);
  assert.equal((await chamar('POST', '/api/postos/importar', { json: { projeto: 'BC12', itens: itens.slice(0, 3) } })).status, 200);
  lista = await chamar('GET', '/api/postos');
  assert.deepEqual(
    lista.dados.listas.map((l) => [l.projeto, l.itens.length]),
    [
      ['BC12', 3],
      ['BC22', 2500],
    ],
  );
  assert.equal(lista.dados.listas[1].itens[2499].codigo, '30002499-00', 'mantém a ordem da planilha');

  assert.equal((await chamar('POST', '/api/postos/importar', { json: { projeto: '  ', itens } })).status, 400);
  assert.equal((await chamar('POST', '/api/postos/importar', { json: { projeto: 'BC10', itens: [{ descricao: 'sem código' }] } })).status, 400);

  // Com PIN, só quem sabe o PIN importa ou exclui; consultar continua livre.
  await chamar('PUT', '/api/config/pin', { json: { novo: '4321' } });
  assert.equal((await chamar('POST', '/api/postos/importar', { json: { projeto: 'BC12', itens } })).status, 401);
  assert.equal((await chamar('DELETE', '/api/postos/BC12')).status, 401);
  assert.equal((await chamar('GET', '/api/postos')).status, 200);
  assert.equal((await chamar('DELETE', '/api/postos/bc12', { pin: '4321' })).status, 200);
  assert.equal((await chamar('DELETE', '/api/postos/bc12', { pin: '4321' })).status, 404);
  await chamar('PUT', '/api/config/pin', { json: { novo: '' }, pin: '4321' });

  const backup = await chamar('GET', '/api/backup');
  assert.deepEqual(
    backup.dados.postos.map((l) => l.projeto),
    ['BC22'],
  );
});

test('busca no Google quando há chave e usa fontes livres quando o Google não acha', async () => {
  const google = await chamar('GET', `/api/imagens/buscar?q=${encodeURIComponent('Porca hexagonal M6')}`);
  assert.equal(google.status, 200);
  assert.equal(google.dados.fonte, 'google');
  assert.equal(google.dados.termo, 'Porca hexagonal M6', 'Google busca em português, sem tradução');
  assert.deepEqual(google.dados.resultados[0], {
    url: 'https://loja.exemplo.com/porca.jpg',
    reserva: 'https://encrypted-tbn0.gstatic.com/porca',
    miniatura: 'https://encrypted-tbn0.gstatic.com/porca',
    titulo: 'Porca sextavada',
    credito: 'loja.exemplo.com',
    pagina: '',
  });

  const livre = await chamar('GET', `/api/imagens/buscar?q=${encodeURIComponent('Arruela lisa M6')}`);
  assert.equal(livre.dados.fonte, 'livre');
  assert.equal(livre.dados.termo, 'Flat washer M6');
  const urls = livre.dados.resultados.map((r) => r.url);
  assert.deepEqual(urls, ['https://upload.wikimedia.org/thumb/washer-a.jpg', 'https://upload.wikimedia.org/thumb/washer-b.jpg', 'https://api.openverse.org/v1/images/abc/thumb/']);
  assert.equal(livre.dados.resultados[0].credito, 'Fulano · Wikimedia Commons · CC BY-SA 4.0');
  assert.equal((await chamar('GET', '/api/config')).dados.buscaGoogle, true);
});

test('baixa a imagem escolhida e salva como foto da internet sem apagar foto tirada no local', async () => {
  const baixada = await fetch(`${base}/api/imagens/baixar?url=${encodeURIComponent('https://loja.exemplo.com/porca.jpg')}`);
  assert.equal(baixada.status, 200);
  assert.equal(baixada.headers.get('content-type'), 'image/jpeg');
  assert.equal((await chamar('GET', `/api/imagens/baixar?url=${encodeURIComponent('http://loja.exemplo.com/porca.jpg')}`)).status, 400);
  assert.equal((await chamar('GET', `/api/imagens/baixar?url=${encodeURIComponent('https://loja.exemplo.com/nao-existe')}`)).status, 502);

  await chamar('POST', '/api/itens', { json: { codigo: 'WEB-1', descricao: 'Porca hexagonal M6' } });
  const web = { 'X-Origem': 'internet', 'X-Credito': encodeURIComponent('loja.exemplo.com') };
  const salva = await fetch(`${base}/api/fotos/WEB-1`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', ...web }, body: JPEG });
  assert.equal(salva.status, 200);
  const material = await chamar('GET', '/api/material/WEB-1');
  assert.equal(material.dados.foto.origem, 'internet');
  assert.equal(material.dados.foto.credito, 'loja.exemplo.com');

  // Foto tirada no local fica protegida da busca automática.
  await chamar('PUT', '/api/fotos/WEB-1', { corpo: JPEG, tipo: 'image/jpeg' });
  const recusada = await fetch(`${base}/api/fotos/WEB-1`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', ...web }, body: JPEG });
  assert.equal(recusada.status, 409);
  const forcada = await fetch(`${base}/api/fotos/WEB-1`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', ...web, 'X-Substituir': '1' }, body: JPEG });
  assert.equal(forcada.status, 200);
});

test('edição de endereço fica restrita ao projeto e ao posto e resiste à reimportação', async () => {
  const projeto = 'MODELO-TESTE';
  const codigo = '10999123-00';
  const itens = ['0', '½'].map(posto => ({ posto, codigo, partNumber: 'EX-21', endereco: '' }));
  const importar = (nome, linhas) => chamar('POST', '/api/postos/importar', { json: { projeto: nome, itens: linhas } });
  await importar(projeto, itens);
  await importar('OUTRO-TESTE', itens);
  const json = { origem: 'planilha', projeto, ordem: 1, codigo, partNumber: 'EX-21', posto: '½', anterior: '', endereco: '00.A.23' };
  assert.equal((await chamar('PATCH', '/api/locacoes', { json })).status, 200);
  assert.equal((await chamar('PATCH', '/api/locacoes', { json })).status, 409);
  await importar(projeto, [...itens].reverse());
  const { listas } = (await chamar('GET', '/api/postos')).dados;
  assert.deepEqual(listas.find(l => l.projeto === projeto).itens.map(i => i.endereco), ['00.A.23', '']);
  assert.deepEqual(listas.find(l => l.projeto === 'OUTRO-TESTE').itens.map(i => i.endereco), ['', '']);
  await chamar('DELETE', '/api/postos/' + projeto);
  await chamar('DELETE', '/api/postos/OUTRO-TESTE');
});

test('seleção de impressão é compartilhada entre aparelhos', async () => {
  const vazia = await chamar('GET', '/api/selecao');
  assert.equal(vazia.status, 200);
  assert.ok(Array.isArray(vazia.dados.itens));
  const salva = await chamar('PUT', '/api/selecao', { json: { itens: [['a', 3], ['b', 1], ['a', 9]], aparelho: 'celular' } });
  assert.equal(salva.status, 200);
  assert.deepEqual(salva.dados.itens, [['a', 3], ['b', 1]]);
  const lida = await chamar('GET', '/api/selecao');
  assert.deepEqual(lida.dados.itens, [['a', 3], ['b', 1]]);
  assert.equal(lida.dados.aparelho, 'celular');
  assert.ok(lida.dados.versao >= salva.dados.versao);
  const outra = await chamar('PUT', '/api/selecao', { json: { itens: [], aparelho: 'pc' } });
  assert.ok(outra.dados.versao > salva.dados.versao);
  assert.equal((await chamar('PUT', '/api/selecao', { json: { itens: [['a', 0]] } })).status, 400);
  assert.equal((await chamar('PUT', '/api/selecao', { json: {} })).status, 400);
});
