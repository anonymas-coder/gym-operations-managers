import fs from 'fs';

const svg192 = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 192 192' width='192' height='192'>
  <rect width='192' height='192' rx='32' fill='#0f172a'/>
  <circle cx='96' cy='96' r='64' fill='#10b981'/>
  <text x='96' y='110' font-size='64' font-family='sans-serif' font-weight='bold' fill='#ffffff' text-anchor='middle'>AG</text>
</svg>`;

const svg512 = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512' width='512' height='512'>
  <rect width='512' height='512' rx='80' fill='#0f172a'/>
  <circle cx='256' cy='256' r='160' fill='#10b981'/>
  <text x='256' y='294' font-size='160' font-family='sans-serif' font-weight='bold' fill='#ffffff' text-anchor='middle'>AG</text>
</svg>`;

fs.mkdirSync('public/icons', { recursive: true });
fs.writeFileSync('public/icons/icon-192.png', svg192);
fs.writeFileSync('public/icons/icon-512.png', svg512);
console.log('PWA icon assets created.');
