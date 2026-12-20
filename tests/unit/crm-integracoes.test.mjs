import assert from 'node:assert/strict';
import test from 'node:test';
import {origemSimulada} from '../../packages/integrations/leads.ts';

test('F5 · entrada simulada preserva a origem, ignora extras e reconhece retorno refletido',()=>{
  const evento={id:'teste-01',nome:'Teste',email:'qa@example.invalid',veiculo:'Lume',extras:'privado',revenda:2};
  const dados=origemSimulada.ler('RD Station',JSON.stringify(evento));
  assert.deepEqual(dados,{chave:evento.id,nome:evento.nome,origem:'RD Station',email:evento.email,
    telefone:'',mensagem:'',veiculo:'Lume'});
  assert.throws(()=>origemSimulada.ler('RD Station',JSON.stringify({...evento,emissor:'rp-motors'})),/retorno/i);
  assert.throws(()=>origemSimulada.ler('Canal não mapeado',JSON.stringify(evento)),/origem/i);
  assert.throws(()=>origemSimulada.ler('TikTok Lead Ads','{}'),/identificador/i);
  const email='Identificador: 1\nNome: Teste\nE-mail: exemplo@example.invalid\nMensagem: Aceita troca?';
  assert.equal(origemSimulada.ler('E-mail',email).mensagem,'Aceita troca?');
  assert.throws(()=>origemSimulada.ler('E-mail',email+'\nNome: Outro'),/repetido/i);
  for(const canal of origemSimulada.canais)assert.equal(origemSimulada.ler(canal,origemSimulada.exemplo(canal)).origem,canal);
});
