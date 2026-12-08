// Regenerates the PNG app icons from the vector mark. Run: node scripts/make-icons.mjs
import sharp from "sharp";

const mark = (scale) => {
  const t = (512 - 512 * scale) / 2;
  return `<g transform="translate(${t} ${t}) scale(${scale})">
    <path d="M 348 177 A 124 124 0 1 0 348 335" fill="none" stroke="#FAFAFA" stroke-width="42" stroke-linecap="round"/>
    <circle cx="398" cy="366" r="27" fill="#A3E635"/>
  </g>`;
};
const svg = (body, rx = 0) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="${rx}" fill="#09090B"/>${body}</svg>`);

const out = [
  ["icon-192.png", svg(mark(1), 112), 192],
  ["icon-512.png", svg(mark(1), 112), 512],
  // Maskable: full-bleed background, mark inside the 80% safe zone.
  ["maskable-512.png", svg(mark(0.7)), 512],
  ["apple-touch-icon.png", svg(mark(0.84)), 180],
];
for (const [name, buf, size] of out) {
  await sharp(buf, { density: 300 }).resize(size, size).png().toFile(`public/icons/${name}`);
  console.log(name);
}
