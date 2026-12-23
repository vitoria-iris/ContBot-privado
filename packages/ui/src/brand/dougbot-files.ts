/** Paths and eyes exported from the two reusable ContoBot symbols in design/contobot.pen. */
const symbol = `
  <path fill="#f4806e" d="M4 80l0-22a46 46 0 0 1 92 0l0 22-9 0 0-22a37 37 0 0 0-74 0l0 22z"/>
  <path fill="#f5c047" d="M15 80l0-22a35 35 0 0 1 70 0l0 22-9 0 0-22a26 26 0 0 0-52 0l0 22z"/>
  <path fill="#4fbfa8" d="M26 80l0-22a24 24 0 0 1 48 0l0 22-7 0 0-22a17 17 0 0 0-34 0l0 22z"/>
  <path fill="#8e8fe0" d="M35 80l0-22a15 15 0 0 1 30 0l0 22z"/>
  <ellipse fill="#0b2426" cx="44.8" cy="63" rx="2.8" ry="3.5"/>
  <ellipse fill="#0b2426" cx="55.2" cy="63" rx="2.8" ry="3.5"/>`;
const small = `
  <path fill="#f4806e" d="M2 80l0-22a48 48 0 0 1 96 0l0 22-12 0 0-22a36 36 0 0 0-72 0l0 22z"/>
  <path fill="#4fbfa8" d="M18 80l0-22a32 32 0 0 1 64 0l0 22-9 0 0-22a23 23 0 0 0-46 0l0 22z"/>
  <path fill="#8e8fe0" d="M31 80l0-22a19 19 0 0 1 38 0l0 22z"/>
  <ellipse fill="#0b2426" cx="41.5" cy="62" rx="3.5" ry="6"/>
  <ellipse fill="#0b2426" cx="58.5" cy="62" rx="3.5" ry="6"/>`;

export const contobotSymbol =
  () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 84" role="img" aria-label="ContoBot"><title>ContoBot</title>${symbol}
</svg>\n`;

export const dougFavicon =
  () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -8 100 100" role="img" aria-label="ContoBot"><title>ContoBot</title>${small}
</svg>\n`;

export const dougBoot = () =>
  '<img class="boot__logo" src="/contobot.svg" alt="" width="100" height="84"><b class="boot__name">ContoBot</b>';

/** Self-contained pages cannot rely on external assets. */
export const dougMark = () => contobotSymbol().trim().replace("<svg ", '<svg aria-hidden="true" ');

export const dougOutageIcon = () =>
  `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(dougFavicon().trim())}">`;
export const dougOutageMark = () => dougMark().replace("<svg ", '<svg class="doug" ');
