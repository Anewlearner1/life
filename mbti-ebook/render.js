// 用法：node render.js <input.html> <output.pdf> [cover]
const { chromium } = require('playwright');
const path = require('path');

(async () => {
  const [, , input, output, mode] = process.argv;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('file://' + path.resolve(input), { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const isCover = mode === 'cover';
  await page.pdf({
    path: output,
    format: 'A5',
    printBackground: true,
    margin: isCover ? { top: 0, bottom: 0, left: 0, right: 0 }
                    : { top: '17mm', bottom: '19mm', left: '17mm', right: '17mm' },
    displayHeaderFooter: !isCover,
    headerTemplate: '<div></div>',
    footerTemplate: isCover ? '<div></div>' :
      `<div style="width:100%;font-family:'Noto Sans CJK TC',sans-serif;font-size:7.5px;color:#a89aa3;
                   display:flex;justify-content:space-between;padding:0 17mm;">
         <span>愛的十六種模樣</span><span class="pageNumber"></span></div>`,
  });
  await browser.close();
})();
