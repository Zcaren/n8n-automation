import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const wf3Id = process.argv[2] || process.env.WF3_ID || '';
const libFiles = [
  'sources-core.js',
  'reminders-core.js',
  'digest-core.js',
  'deadlines-core.js',
  'notices-core.js',
];
const libCode = libFiles
  .map((f) => fs.readFileSync(path.join(root, 'lib', f), 'utf8'))
  .join('\n\n');

const srcDir = path.join(root, 'workflows', 'src');
const codeDir = path.join(root, 'workflows', 'code');
const outDir = path.join(root, 'workflows');

for (const file of fs.readdirSync(srcDir).filter((f) => f.endsWith('.json'))) {
  const wf = JSON.parse(fs.readFileSync(path.join(srcDir, file), 'utf8'));
  for (const node of wf.nodes || []) {
    const token = node.parameters && node.parameters.jsCode;
    if (typeof token === 'string' && token.startsWith('__CODE:')) {
      const name = token.slice('__CODE:'.length, -2);
      const glueFile = name.toLowerCase().replace(/_/g, '-') + '.js';
      const glue = fs.readFileSync(path.join(codeDir, glueFile), 'utf8');
      node.parameters.jsCode = libCode + '\n\n' + glue;
    }
  }
  let out = JSON.stringify(wf, null, 2);
  if (wf3Id) out = out.replaceAll('__WF3_ID__', wf3Id);
  const target = path.join(outDir, file.replace('.json', '.final.json'));
  fs.writeFileSync(target, out + '\n', 'utf8');
  console.log('built', path.relative(root, target));
}
