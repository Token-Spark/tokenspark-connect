const fs = require('node:fs');
const path = require('node:path');
const source = path.join(__dirname, '..', 'src', 'renderer');
const target = path.join(__dirname, '..', 'dist', 'renderer');
fs.cpSync(source, target, { recursive: true, force: true });
console.log(`Renderer assets copied to ${path.relative(process.cwd(), target)}`);
