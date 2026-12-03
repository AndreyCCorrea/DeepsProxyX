import fs from 'node:fs';
import path from 'node:path';

/**
 * Carrega variáveis do arquivo .env na raiz do projeto,
 * suportando valores multilinha entre aspas simples ou duplas (ex: ACCOUNTS='[...]').
 */
export function loadEnvFile(envPath = path.resolve(process.cwd(), '.env')): void {
  if (!fs.existsSync(envPath)) {
    return;
  }

  const content = fs.readFileSync(envPath, 'utf-8');
  let i = 0;
  const len = content.length;

  while (i < len) {
    // Pular espaços e quebras de linha
    while (i < len && (content[i] === ' ' || content[i] === '\t' || content[i] === '\r' || content[i] === '\n')) {
      i++;
    }
    if (i >= len) break;

    // Pular comentários
    if (content[i] === '#') {
      while (i < len && content[i] !== '\n') i++;
      continue;
    }

    // Ler chave até '='
    const eqIdx = content.indexOf('=', i);
    const nlIdx = content.indexOf('\n', i);
    if (eqIdx === -1 || (nlIdx !== -1 && nlIdx < eqIdx)) {
      i = nlIdx === -1 ? len : nlIdx + 1;
      continue;
    }

    const key = content.slice(i, eqIdx).trim();
    i = eqIdx + 1;

    // Pular espaços após '='
    while (i < len && (content[i] === ' ' || content[i] === '\t')) {
      i++;
    }

    let value = '';
    if (i < len && (content[i] === "'" || content[i] === '"')) {
      const quote = content[i];
      i++;
      const start = i;
      while (i < len && content[i] !== quote) {
        if (quote === '"' && content[i] === '\\' && i + 1 < len) {
          i += 2;
        } else {
          i++;
        }
      }
      value = content.slice(start, i);
      if (quote === '"') {
        value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\"/g, '"');
      }
      if (i < len && content[i] === quote) i++;
      // Pular até o fim da linha
      while (i < len && content[i] !== '\n') i++;
    } else {
      const endLine = content.indexOf('\n', i);
      const raw = endLine === -1 ? content.slice(i) : content.slice(i, endLine);
      value = raw.replace(/\r$/, '').trim();
      i = endLine === -1 ? len : endLine + 1;
    }

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

