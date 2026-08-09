const sharp = require('sharp');
const fs = require('fs');
if (!fs.existsSync('public/icons')) {
  fs.mkdirSync('public/icons');
}
const svgBuffer = Buffer.from(`
<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
  <rect width="512" height="512" fill="#140F0C" />
  <text x="256" y="320" font-family="Arial, sans-serif" font-size="280" font-weight="bold" fill="#E5C158" text-anchor="middle">11</text>
  <text x="256" y="420" font-family="Arial, sans-serif" font-size="60" font-weight="bold" fill="#E5C158" text-anchor="middle">ELEVEN</text>
</svg>
`);
sharp(svgBuffer).resize(192, 192).toFile('public/icons/icon-192.png');
sharp(svgBuffer).resize(512, 512).toFile('public/icons/icon-512.png');
console.log('Icons generated successfully!');
