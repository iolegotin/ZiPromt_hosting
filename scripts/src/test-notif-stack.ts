import { chromium } from 'playwright';
import * as path from 'path';
import * as url from 'url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const HTML_PATH = path.resolve(__dirname, '../../artifacts/extension/test-notif-stack.html');
const FILE_URL = url.pathToFileURL(HTML_PATH).href;

async function main() {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage();

  page.on('console', msg => {
    if (msg.type() === 'error') process.stderr.write('[browser] ' + msg.text() + '\n');
  });

  await page.goto(FILE_URL);

  const summaryText = await page.waitForFunction(
    () => {
      const results = document.getElementById('results');
      if (!results) return null;
      for (const child of Array.from(results.children)) {
        const text = (child as HTMLElement).textContent ?? '';
        if (/\d+ passed, \d+ failed/.test(text)) return text;
      }
      return null;
    },
    { timeout: 15000, polling: 100 },
  ).then(h => h.jsonValue() as Promise<string>);

  console.log('Result:', summaryText);

  const match = summaryText.match(/(\d+)\s+passed,\s*(\d+)\s+failed/);
  const failed = match ? parseInt(match[2], 10) : -1;

  await browser.close();

  if (failed !== 0) {
    console.error(failed === -1
      ? 'Could not parse test summary — treating as failure'
      : `${failed} test(s) failed`);
    process.exit(1);
  }

  console.log('All tests passed.');
}

main().catch(err => {
  console.error('Unexpected error:', err);
  process.exit(1);
});
