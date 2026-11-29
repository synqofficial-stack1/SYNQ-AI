import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Copies the static site into public/ so Vercel has an explicit output
// directory. When the project is built on Vercel, absolute Open Graph and
// canonical URLs are filled in from the deployment host. Locally those stay
// root-relative, which is enough for a preview.

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, 'public');
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '';
const origin = host ? `https://${host}` : '';

const files = ['index.html', '404.html', 'styles.css', 'main.js', 'mark.png', 'icon.png', 'og.png', 'robots.txt'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const file of files) {
  const source = join(root, file);
  if (file.endsWith('.html') || file === 'robots.txt') {
    let text = readFileSync(source, 'utf8');
    if (origin) {
      text = text
        .replace('<link rel="canonical" href="/">', `<link rel="canonical" href="${origin}/">`)
        .replace('<meta property="og:url" content="/">', `<meta property="og:url" content="${origin}/">`)
        .replaceAll('content="og.png"', `content="${origin}/og.png"`);
      if (file === 'robots.txt') {
        text = `${text.trimEnd()}\nSitemap: ${origin}/sitemap.xml\n`;
      }
    }
    writeFileSync(join(out, file), text);
  } else {
    cpSync(source, join(out, file));
  }
}

cpSync(join(root, 'fonts'), join(out, 'fonts'), { recursive: true });

if (origin) {
  writeFileSync(
    join(out, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${origin}/</loc>
  </url>
</urlset>
`,
  );
}

console.log(origin ? `Built landing site for ${origin}` : 'Built landing site with root-relative URLs');
