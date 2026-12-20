import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
function scan(root) {
  for(const file of readdirSync(root)){
    if(['.next','node_modules'].includes(file)) continue;
    const where=join(root,file);
    if(statSync(where).isDirectory()){scan(where);continue}
    if(!/\.(css|mjs|tsx?|sql)$/.test(file))continue;
    const src=readFileSync(where,'utf8');
    if(/\b(?:sb_secret_[A-Za-z0-9_-]+|NEXT_PUBLIC_\w*(?:SECRET|SERVICE_ROLE)|dangerouslySetInnerHTML)\b/.test(src))
      throw Error('Configuração de cliente proibida em '+where);
    if(file.endsWith('.css') && file!=='tokens.css') assert.doesNotMatch(src,/#[a-f\d]{3,8}\b/i,where);
  }
}
for(const dir of ['apps','packages','tests','supabase']) scan(dir);
console.log('Regras de identidade visual e configuração do cliente conferidas.');
