const fs = require('fs');
let css = fs.readFileSync('src/app/globals.css', 'utf8');
css = css.replace(/\.light-section\s*\{[\s\S]*?padding:\s*84px 0 120px;\s*\}/, '.light-section {\n  padding: 84px 0 120px;\n}');
fs.writeFileSync('src/app/globals.css', css, 'utf8');
console.log('globals.css updated safely');
