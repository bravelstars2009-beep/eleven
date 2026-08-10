const fs = require('fs');
const paths = [
  'src/app/api/admin/barbers/route.ts', 
  'src/app/api/admin/bookings/route.ts', 
  'src/app/api/admin/services/route.ts', 
  'src/app/api/admin/settings/route.ts', 
  'src/app/api/admin/upload/route.ts'
];
paths.forEach(p => { 
  let content = fs.readFileSync(p, 'utf8'); 
  content = content.replace(/const ADMIN_EMAIL = "vp4886408@gmail\.com";/g, 'const ADMIN_EMAILS = ["vp4886408@gmail.com", "eleven.barberwork@gmail.com"];'); 
  content = content.replace(/session\.user\?\.email !== ADMIN_EMAIL/g, '!ADMIN_EMAILS.includes(session.user?.email || \'\')'); 
  fs.writeFileSync(p, content); 
});
console.log('Updated API routes');
