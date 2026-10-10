const fs = require('fs');
let code = fs.readFileSync('src/app/page.tsx', 'utf8');
code = code.replace(/<div className="wave-container">[\s\S]*?<\/svg>\s*<\/div>/, '');
fs.writeFileSync('src/app/page.tsx', code, 'utf8');
console.log('Wave removed');
