const fs = require('fs');
const path = require('path');

const root = __dirname;
const indexPath = path.join(root, 'index.html');
const agent = fs.readFileSync(path.join(root, 'agent.js'), 'utf8').trim();
const crm = fs.readFileSync(path.join(root, 'crm.js'), 'utf8').trim();
const index = fs.readFileSync(indexPath, 'utf8');

const start = '<!-- ENGINE (generated from agent.js + crm.js; run: node inline.js) -->';
const end = '<!-- /ENGINE -->';
const currentStart = index.indexOf('<!-- ENGINE ');
const currentEnd = index.indexOf(end);

if (currentStart < 0 || currentEnd < 0 || currentEnd <= currentStart) {
  throw new Error('Could not find the ENGINE markers in index.html');
}

const generated = `${start}
<script>
${agent}

${crm}
</script>
${end}`;

const next = index.slice(0, currentStart) + generated + index.slice(currentEnd + end.length);
fs.writeFileSync(indexPath, next);
console.log('Updated index.html from agent.js and crm.js');
